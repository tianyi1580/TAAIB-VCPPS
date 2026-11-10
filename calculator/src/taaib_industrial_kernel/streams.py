"""Bounded deterministic typed multi-stream proposal calculator. NO production writes."""
from decimal import Decimal, ROUND_FLOOR
from .contracts import (IndustrialError, require, number, base, unit_dim, validate_pin,
                        validate_network, digest, json_safe_number)

def calculate(request: dict) -> dict:
    require(isinstance(request,dict),'REQUEST_SHAPE','Calculation request must be object')
    pin=validate_pin(request.get('pin'))
    model=request.get('model')
    idx=validate_network(model,pin)
    state=request.get('state')
    require(isinstance(state,dict),'STATE_REQUIRED','Immutable committed snapshot required')
    inv=state.get('inventory')
    require(isinstance(inv,dict),'INVENTORY_REQUIRED','Explicit stream inventory required')
    cap=state.get('outputCapacity',{})
    reserved=state.get('groupReserved',{})
    derated=state.get('groupDerate',{})
    require(isinstance(cap,dict) and isinstance(reserved,dict) and isinstance(derated,dict),'STATE_SHAPE','Invalid resource state')
    for k,v in inv.items(): require(k in idx['streams'],'INVENTORY_STREAM','Unknown inventory stream');number(v,'inventory')
    for k,v in cap.items(): require(k in idx['streams'],'CAPACITY_STREAM','Unknown output capacity stream');number(v,'outputCapacity')
    for k,v in reserved.items():require(k in idx['groups'],'GROUP_UNKNOWN','Unknown reserved group');number(v,'groupReserved')
    for k,v in derated.items():require(k in idx['groups'] and number(v,'groupDerate')<=1,'DERATE_INVALID','Invalid derate')
    w=number(request.get('windowMs'),'windowMs',False)
    require(w<=Decimal('86400000'),'WINDOW_TOO_LARGE','One calculator call must be bounded to <= 24 virtual hours')
    operations=request.get('operations')
    require(isinstance(operations,list) and 0<len(operations)<=1000,'OPERATIONS_REQUIRED','One to 1000 recipe operations required')
    ids=set()
    for op in operations:
        require(isinstance(op,dict) and isinstance(op.get('recipeId'),str) and op['recipeId'] in idx['recipes'],'RECIPE_UNKNOWN','Unknown recipe')
        require(op['recipeId'] not in ids,'OPERATION_DUPLICATE','Each recipe only once per transition'); ids.add(op['recipeId'])
        number(op.get('demandUnits'),'demandUnits')
        require(type(op.get('priority',0)) is int and 0<=op.get('priority',0)<=100,'PRIORITY_INVALID','Invalid operation priority')
    # Explicit deterministic priority (highest first) and stable tie break. Fair-share policy is CP03.
    operations=sorted(operations,key=lambda x:(-x.get('priority',0),x['recipeId']))
    remaining={k:number(v,f'inventory:{k}') for k,v in inv.items()}
    free={k:number(v,'outputCapacity') for k,v in cap.items()}
    group_used={k:number(v,'groupReserved') for k,v in reserved.items()}
    entries=[]; claims=[]; decisions=[]; consumed={}; produced={}
    def add(acc,key,amt):acc[key]=acc.get(key,Decimal(0))+amt
    for op in operations:
        recipe=idx['recipes'][op['recipeId']]; demand=number(op['demandUnits'],'demandUnits')
        n=demand; reason=None
        group_id=recipe.get('groupId')
        if group_id:
            g=idx['groups'][group_id]
            free_units=max(Decimal(0),number(g['capacity'],'capacity')*number(derated.get(group_id,1),'derate')-group_used.get(group_id,Decimal(0)))
            n=min(n,free_units)
        # Missing REQUIRED input is not supplied by any alternative source automatically.
        for p in recipe['outputs']:
            if number(p['ratio'],'ratio')>0:
                require(p['streamId'] in free,'OUTPUT_CAPACITY_UNVERIFIED','Every output requires a bounded sink capacity in CP02')
        for p in recipe['inputs']:
            if not p['required'] and not op.get('optionalEnabled',False): continue
            ratio=number(p['ratio'],'ratio')
            require(ratio>0,'REQUIRED_RATIO','Required feed cannot have a zero ratio')
            n=min(n,remaining.get(p['streamId'],Decimal(0))/ratio)
        for p in recipe['outputs']:
            ratio=number(p['ratio'],'ratio')
            if ratio>0 and p['streamId'] in free:
                n=min(n,free[p['streamId']]/ratio)
        if recipe['mode']=='discrete':n=n.to_integral_value(rounding=ROUND_FLOOR)
        require(n>=0,'NEGATIVE_PRODUCTION','Negative production attempt')
        if n==0:
            reason='BLOCKED_INSUFFICIENT_FEED_OR_CAPACITY'
            decisions.append({'recipeId':recipe['id'],'status':'BLOCKED','reason':reason,'units':0})
            continue
        # Production is strictly limited to same-dimension input/output accounting.
        balances={}
        for direction in ('inputs','outputs'):
            for p in recipe[direction]:
                # Optional input is included only with explicit optionalEnabled true; never inferred.
                if direction=='inputs' and not p['required'] and not op.get('optionalEnabled',False):continue
                q=n*number(p['ratio'],'ratio');dim=unit_dim(p['unit'])
                amount=base(q,p['unit'])
                balances[dim]=balances.get(dim,Decimal(0))+(amount if direction=='outputs' else -amount)
                if direction=='inputs':
                    require(q<=remaining.get(p['streamId'],Decimal(0)),'FEED_STARVATION','Input stream depleted')
                elif p['streamId'] in free:
                    require(q<=free[p['streamId']],'OUTPUT_BLOCKED','Output destination full')
        for dim,net in balances.items():
            require(abs(net)<=Decimal('0.00000001'),'MATERIAL_BALANCE',f'Recipe {recipe["id"]} violates {dim} conservation ({net})')
        # Book all side effects together as a proposal; only the Node-RED approved writer may commit.
        for direction in ('inputs','outputs'):
            for p in recipe[direction]:
                if direction=='inputs' and not p['required'] and not op.get('optionalEnabled',False):continue
                q=n*number(p['ratio'],'ratio');s=idx['streams'][p['streamId']]
                if q==0:continue
                k=('consume' if direction=='inputs' else ('scrap' if s['kind']=='scrap' else 'byproduct' if s['kind']=='recycle' else 'produce'))
                entries.append({'entryId':f'{recipe["id"]}:{p["portId"]}', 'recipeId':recipe['id'],'streamId':p['streamId'],'skuId':s['materialId'],'kind':k,'quantity':json_safe_number(q),'unit':p['unit']})
                if direction=='inputs':
                    remaining[p['streamId']]=remaining.get(p['streamId'],Decimal(0))-q;add(consumed,p['streamId'],q)
                else:
                    if p['streamId'] in free:free[p['streamId']]-=q
                    add(produced,p['streamId'],q)
        if group_id:
            g=idx['groups'][group_id];group_used[group_id]=group_used.get(group_id,Decimal(0))+n
            claims.append({'resourceId':group_id,'startMs':json_safe_number(number(pin['virtualTimeMs'],'time')),
                  'endMs':json_safe_number(number(pin['virtualTimeMs'],'time')+w), 'used':json_safe_number(n),
                  'available':json_safe_number(number(g['capacity'],'capacity')*number(derated.get(group_id,1),'derate'))})
        decisions.append({'recipeId':recipe['id'],'status':'READY_PROPOSAL_ONLY','units':json_safe_number(n),'reason':'BOUNDED_BY_MATERIAL_AND_SHARED_RESOURCE'})
    # Group capacity claims overlap for the same virtual interval: CP01 rejects if aggregate > available.
    dims=set()
    for e in entries:dims.add(unit_dim(e['unit']))
    evidence={}
    for dim in sorted(dims):
        inc=sum((base(e['quantity'],e['unit']) for e in entries if unit_dim(e['unit'])==dim and e['kind']=='consume'),Decimal(0))
        out=sum((base(e['quantity'],e['unit']) for e in entries if unit_dim(e['unit'])==dim and e['kind']!='consume'),Decimal(0))
        require(abs(inc-out)<=Decimal('0.00000001'),'MATERIAL_BALANCE','Global material balance violated')
        evidence[dim]={'opening':0,'receipts':json_safe_number(inc),'generated':0,'consumed':0,
              'shipments':json_safe_number(out),'losses':0,'closing':0,'ledgerNet':json_safe_number(out-inc),'tolerance':1e-8}
    # AAS assets stay external; only quantity account proposals are returned.
    accounts=[]
    for sid,s in sorted(idx['streams'].items()):
        if sid not in inv and sid not in consumed and sid not in produced:continue
        opening=number(inv.get(sid,0),'opening')
        usage=consumed.get(sid,Decimal(0));creation=produced.get(sid,Decimal(0))
        closing=opening-usage+creation
        require(closing>=0,'INVENTORY_NEGATIVE',f'Negative inventory for {sid}')
        accounts.append({'accountId':sid,'unit':s['unit'],'opening':json_safe_number(opening), 'receipts':0,
                    'generated':json_safe_number(creation),'consumed':json_safe_number(usage),'shipped':0,'losses':0,
                    'closing':json_safe_number(closing)})
    proposal={'pin':pin,'ledger':{'entries':entries,'accounts':accounts},'capacity':{'claims':claims},
              'evidence':{'balances':evidence,'decisions':decisions,'modelHash':digest(model),
                 'calculationOnly':True,'hostCommitRequired':True,'physicalIOEnabled':False}}
    return {'status':'PROPOSED_NOT_COMMITTED','proposal':proposal,
        'decisionSummary':decisions,'proposalHash':digest(proposal),'productionWrites':0,'kernelVersion':pin['kernelVersion']}
