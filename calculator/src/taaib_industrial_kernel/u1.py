"""CP03 U1: deterministic advanced multi-stream production proposals ONLY.

This module deliberately has no persistence, scheduling, I/O or host clock APIs.
An authoritative host must validate a revision-pinned proposal and atomically
commit it through its single approved writer; this code cannot produce a commit.

One calculation window consumes only its *opening* approved inventory. Newly
produced material is not consumable until a later host-owned transition, which
prevents zero-time recirculation and production multiplication.
"""
from __future__ import annotations
from decimal import Decimal, ROUND_FLOOR
from collections import defaultdict
import json, hashlib, math
from .contracts import (
    IndustrialError, require, number, ident, base, unit_dim, validate_pin,
    validate_network, digest, json_safe_number, KERNEL_VERSION,
)

def portable_digest(payload):
    """Canonical SHA-256 matching CP01 JavaScript JSON numeric normalization.

    Restricted JSON-only typed quantities; no NaN/Infinity, prototypes, or
    implicit Decimal values. JS JSON.stringify renders integral floats as ints
    and formats tiny exponents without leading zeros (1e-8 vs Python 1e-08).
    """
    def emit(x):
        if x is None:return 'null'
        if x is True:return 'true'
        if x is False:return 'false'
        if isinstance(x,str):return json.dumps(x,ensure_ascii=False)
        if type(x) is int:return str(x)
        if type(x) is float:
            require(math.isfinite(x),'NONFINITE','Nonfinite canonical quantity')
            if x==0:return '0'
            if x.is_integer() and abs(x)<1e21:return str(int(x))
            raw=repr(x)
            if 'e' in raw or 'E' in raw:
                mantissa,exp=raw.lower().split('e');exponent=int(exp)
                if -6<=exponent<21:
                    return format(Decimal(raw),'f').rstrip('0').rstrip('.') if '.' in format(Decimal(raw),'f') else format(Decimal(raw),'f')
                return mantissa.rstrip('0').rstrip('.')+'e'+('+' if exponent>=0 else '-')+str(abs(exponent))
            return raw
        if isinstance(x,list):return '['+','.join(emit(v) for v in x)+']'
        if isinstance(x,dict):
            return '{'+','.join(emit(k)+':'+emit(x[k]) for k in sorted(x))+'}'
        raise IndustrialError('JSON_CANONICAL','Unsupported type for canonical digest')
    return hashlib.sha256(emit(payload).encode('utf-8')).hexdigest()

TOL = Decimal('0.00000001')
LIMIT = Decimal('1e15')

def _value(v, where):
    d=number(v,where)
    require(d <= LIMIT, 'QUANTITY_BOUNDS', f'{where} exceeds approved numeric safety bound')
    return d

def _unit_mass(q, port, stream):
    """A dimensionless quantity must never silently become conserved mass.
    Volume enters a mass balance only with an approved positive density.
    """
    dim=unit_dim(port['unit'])
    if dim=='mass':return ('mass',base(q,port['unit']))
    if dim=='volume' and 'densityKgPerL' in stream:
        density=_value(stream['densityKgPerL'],'densityKgPerL')
        require(density>0,'DENSITY_INVALID','Positive approved material density required')
        return ('mass',base(q,port['unit'])*density)
    return (dim,base(q,port['unit']))

def _ensure_approval(request,pin,model):
    u=request.get('u1')
    require(isinstance(u,dict) and u.get('schemaVersion')=='taaib.u1.v1', 'U1_SCHEMA', 'CP03 typed execution contract required')
    app=u.get('modelApproval')
    require(isinstance(app,dict) and app.get('approved') is True, 'MODEL_NOT_APPROVED','Approved operational model manifest required')
    for key in ('approvalId','approvedBy'):ident(app.get(key),key)
    for key in ('configurationHash','aasRevision','mode'):
        require(app.get(key)==pin[key],'MODEL_PIN_MISMATCH',f'Approved {key} must equal signed run pin')
    require(app.get('modelSha256')==portable_digest(model),'MODEL_HASH_MISMATCH','Model differs from reviewed approved manifest')
    require(u.get('allocationPolicy') in ('PRIORITY','FAIR_SHARE'),'ALLOC_POLICY','Explicit deterministic allocation policy required')
    return u

def _structural_validation(idx,ops,request):
    state=request.get('state')
    require(isinstance(state,dict),'STATE_REQUIRED','Immutable state snapshot required')
    inv=state.get('inventory');outcap=state.get('outputCapacity')
    require(isinstance(inv,dict) and isinstance(outcap,dict),'SNAPSHOT_REQUIRED','Explicit finite input inventory and output headroom required')
    for name,domain in [('inventory',idx['streams']),('outputCapacity',idx['streams'])]:
        for sid,q in state[name].items():require(sid in domain,'STREAM_UNKNOWN',f'Unknown {name} stream {sid}');_value(q,name)
    for sid,q in state.get('groupReserved',{}).items():require(sid in idx['groups'],'GROUP_UNKNOWN','Unknown group reservation');_value(q,'groupReserved')
    for sid,q in state.get('groupDerate',{}).items():require(sid in idx['groups'] and _value(q,'groupDerate')<=1,'DERATE_INVALID','Invalid group derate')
    for sid,q in state.get('assetCapacity',{}).items():require(sid in idx['assets'],'ASSET_UNKNOWN','Unknown asset capacity');_value(q,'assetCapacity')
    require(isinstance(state.get('permissives'),dict),'PERMISSIVES_REQUIRED','Trusted PLC/Group2 permissive snapshot required')
    require(isinstance(state.get('groupReserved',{}),dict) and isinstance(state.get('groupDerate',{}),dict) and isinstance(state.get('assetCapacity',{}),dict),'STATE_SHAPE','Invalid capacity maps')
    require(isinstance(ops,list) and 0<len(ops)<=1000,'OPERATIONS_REQUIRED','One to 1000 bounded operations required')
    used=set()
    for op in ops:
        require(isinstance(op,dict),'OPERATION_SHAPE','Operation must be object')
        rid=ident(op.get('recipeId'),'recipeId')
        require(rid in idx['recipes'] and rid not in used,'OPERATION_DUPLICATE_OR_UNKNOWN','Unique known recipe required')
        used.add(rid)
        _value(op.get('demandUnits'),'demandUnits')
        require(type(op.get('priority',0)) is int and 0<=op.get('priority',0)<=100,'PRIORITY_INVALID','Priority must be integer 0-100')
        require(state['permissives'].get(rid) in (True,False) and type(state['permissives'].get(rid)) is bool,'PERMISSIVE_UNVERIFIED','Each operation requires trusted permissive evaluation')
        r=idx['recipes'][rid]
        if r.get('groupId'):
            group=idx['groups'][r['groupId']]
            require(r['assetId'] in group['memberAssetIds'],'GROUP_MEMBERSHIP','Recipe asset not a member of declared group')
            require(group['policy']!='legacy-batch','GROUP_POLICY_UNAPPROVED','Existing legacy-batch gate must remain under the original Node-RED path')
        for port in r['outputs']:
            require(port['streamId'] in outcap,'OUTPUT_CAPACITY_UNVERIFIED','Finite sink headroom must be provided for every output')
        possible={p['portId'] for p in r['inputs'] if p.get('required') is False}
        selected=op.get('optionalPortIds',[])
        require(isinstance(selected,list) and len(selected)==len(set(selected)) and set(selected)<=possible,
                'OPTIONAL_PORT_POLICY','Optional ingredients must be selected by reviewed port ID; no implicit substitutions')
    return state

def _recipe_conservation(recipe,streams,selected_optional):
    """Checks approved one-unit recipe transformation, before allocating demand.
    Integer counts are nonadditive ONLY for a reviewed BOM assembly conversion;
    other dimensions must conserve (density bridges volume to mass explicitly).
    """
    dims=defaultdict(Decimal)
    for direction,sign in [('inputs',-1),('outputs',1)]:
        for p in recipe[direction]:
            if direction=='inputs' and not p['required'] and p['portId'] not in selected_optional:continue
            s=streams[p['streamId']];dim,q=_unit_mass(_value(p['ratio'],'recipe ratio'),p,s)
            dims[dim]+=sign*q
    trans=recipe.get('transformation',{'kind':'CONSERVE'})
    require(isinstance(trans,dict),'TRANSFORMATION_REQUIRED','Invalid transformation contract')
    kind=trans.get('kind')
    require(kind in ('CONSERVE','APPROVED_BOM_COUNT'),'TRANSFORMATION_UNAPPROVED','Only conservation or reviewed BOM count assembly is permitted')
    if kind=='APPROVED_BOM_COUNT':
        ident(trans.get('approvalId'),'BOM approval');ident(trans.get('approvedBy'),'BOM approver')
        require(trans.get('reviewed') is True and recipe['mode'] in ('discrete','hybrid'), 'BOM_UNREVIEWED','Reviewed discrete/hybrid BOM required')
        require('count' in dims and any(unit_dim(p['unit'])=='count' for p in recipe['inputs']) and any(unit_dim(p['unit'])=='count' for p in recipe['outputs']),
                'BOM_SHAPE','Nonadditive BOM must have counted inputs and outputs')
        del dims['count']
    for dim,residual in dims.items():
        require(abs(residual)<=TOL,'MATERIAL_BALANCE',f'Unbalanced approved {dim} transformation on recipe {recipe["id"]}: {residual}')
    return {'kind':kind,'bomApprovalId':trans.get('approvalId') if kind=='APPROVED_BOM_COUNT' else None}

def _constr_key(prefix,key):return prefix+':'+key

def _allocations(op_specs,free,policy):
    """Progressive fair sharing with stable priority tiers; bounded, deterministic.
    Limits are quantities; recipes consume linear per-unit coefficients. No output
    produced during this allocation is reused as feed in this same transition.
    """
    allocations={r['id']:Decimal(0) for r in op_specs}
    tiers=sorted({r['priority'] for r in op_specs},reverse=True)
    for tier in tiers:
        tier_ops=sorted((r for r in op_specs if r['priority']==tier and r['eligible']),key=lambda x:x['id'])
        if policy=='PRIORITY':
            for o in tier_ops:
                remaining=o['demand']
                for k,v in o['coeff'].items():
                    if v>0:remaining=min(remaining,max(Decimal(0),free.get(k,Decimal(0)))/v)
                if o['discrete']:remaining=remaining.to_integral_value(rounding=ROUND_FLOOR)
                remaining=max(Decimal(0),remaining)
                allocations[o['id']]=remaining
                for k,v in o['coeff'].items():free[k]=max(Decimal(0),free[k]-v*remaining)
            continue
        # FAIR_SHARE: proportional progressive filling; separate demand-satisfied
        # and resource-blocked operations. Every iteration drops >=1 member.
        active={r['id']:r for r in tier_ops if r['demand']>0}
        for _ in range(len(active)+1):
            if not active:break
            sums=defaultdict(Decimal)
            for o in active.values():
                for k,v in o['coeff'].items():sums[k]+=v*(o['demand']-allocations[o['id']])
            alpha=Decimal(1)
            for k,rate in sums.items():
                if rate>0:alpha=min(alpha,max(Decimal(0),free.get(k,Decimal(0)))/rate)
            # All current contenders advance proportionally by the most constrained resource.
            for o in active.values():
                allocations[o['id']]+=alpha*(o['demand']-allocations[o['id']])
            for k,rate in sums.items():free[k]=max(Decimal(0),free.get(k,Decimal(0))-alpha*rate)
            if alpha>=1:break
            saturated={k for k,amount in free.items() if amount<=TOL}
            next_active={}
            for rid,o in active.items():
                if not any(o['coeff'].get(k,0)>0 for k in saturated) and allocations[rid]+TOL<o['demand']:
                    next_active[rid]=o
            if len(next_active)==len(active):break
            active=next_active
        # Discrete indivisible batches are rounded DOWN; the remaining headroom
        # is deliberately unspent, never awarded via hidden priority substitution.
        for o in tier_ops:
            if o['discrete']:allocations[o['id']]=allocations[o['id']].to_integral_value(rounding=ROUND_FLOOR)
    return allocations

def calculate_u1(request: dict) -> dict:
    require(isinstance(request,dict),'REQUEST_SHAPE','Calculation request must be object')
    pin=validate_pin(request.get('pin'))
    model=request.get('model')
    idx=validate_network(model,pin)
    u1=_ensure_approval(request,pin,model)
    state=_structural_validation(idx,request.get('operations'),request)
    window=_value(request.get('windowMs'),'windowMs')
    require(Decimal(0)<window<=Decimal(86400000),'WINDOW_INVALID','A positive bounded virtual-time window <=24h is required')
    ops=request['operations']
    free={_constr_key('IN',sid):_value(v,'inventory') for sid,v in state['inventory'].items()}
    free.update({_constr_key('OUT',sid):_value(v,'outputCapacity') for sid,v in state['outputCapacity'].items()})
    for gid,g in idx['groups'].items():
        derate=_value(state.get('groupDerate',{}).get(gid,1),'groupDerate')
        cap=_value(g['capacity'],'group capacity')*derate
        booked=_value(state.get('groupReserved',{}).get(gid,0),'groupReserved')
        require(booked<=cap,'RESERVATION_EXCEEDED','Existing group reservation exceeds available group capacity')
        free[_constr_key('GRP',gid)]=cap-booked
    for aid,v in state.get('assetCapacity',{}).items():free[_constr_key('AST',aid)]=_value(v,'assetCapacity')
    specs=[];checks={}
    for op in ops:
        recipe=idx['recipes'][op['recipeId']]
        selected=set(op.get('optionalPortIds',[]))
        checks[recipe['id']]=_recipe_conservation(recipe,idx['streams'],selected)
        coeff=defaultdict(Decimal)
        for p in recipe['inputs']:
            if p['required'] or p['portId'] in selected:coeff[_constr_key('IN',p['streamId'])]+=_value(p['ratio'],'ratio')
        for p in recipe['outputs']:coeff[_constr_key('OUT',p['streamId'])]+=_value(p['ratio'],'ratio')
        if recipe.get('groupId'):coeff[_constr_key('GRP',recipe['groupId'])]+=1
        if recipe['assetId'] in state.get('assetCapacity',{}):coeff[_constr_key('AST',recipe['assetId'])]+=1
        spec={'id':recipe['id'],'recipe':recipe,'coeff':dict(coeff),'priority':op.get('priority',0),'optionalPorts':selected,
              'eligible':state['permissives'][recipe['id']],'demand':_value(op['demandUnits'],'demandUnits'),
              'discrete':recipe['mode']=='discrete'}
        specs.append(spec)
    allocations=_allocations(specs,free,u1['allocationPolicy'])
    # Reconstruct real usage from conservative allocations: for a discrete FAIR_SHARE
    # rounding unused capacity is not an extra production operation.
    committed_use=defaultdict(Decimal);group_use=defaultdict(Decimal);asset_use=defaultdict(Decimal)
    all_entries=[];totals_in=defaultdict(Decimal);totals_out=defaultdict(Decimal)
    decisions=[];bom_exceptions=[]
    dims=defaultdict(Decimal)
    for o in sorted(specs,key=lambda x:(-x['priority'],x['id'])):
        rid=o['id'];r=o['recipe'];amount=allocations[rid]
        if not o['eligible']:
            decisions.append({'recipeId':rid,'status':'BLOCKED','reason':'PLC_PERMISSIVE_FALSE','units':0})
            continue
        if amount<=0:
            decisions.append({'recipeId':rid,'status':'BLOCKED','reason':'RESOURCE_OR_MATERIAL_LIMIT','units':0})
            continue
        for k,v in o['coeff'].items():committed_use[k]+=v*amount
        if r.get('groupId'):group_use[r['groupId']]+=amount
        asset_use[r['assetId']]+=amount
        for direction in ('inputs','outputs'):
            for p in r[direction]:
                if direction=='inputs' and not p['required'] and p['portId'] not in o['optionalPorts']:continue
                stream=idx['streams'][p['streamId']]
                qty=amount*_value(p['ratio'],'ratio')
                if qty==0:continue
                dim,quantity_base=_unit_mass(qty,p,stream)
                if checks[rid]['kind']=='APPROVED_BOM_COUNT' and dim=='count':
                    # An approved assembly counts components and products independently;
                    # their item totals cannot be added as though conserved matter.
                    bom_exceptions.append({'recipeId':rid,'streamId':p['streamId'],'direction':direction,
                        'quantity':json_safe_number(qty),'approvalId':checks[rid]['bomApprovalId']})
                else:dims[dim]+=quantity_base*(1 if direction=='outputs' else -1)
                kind='consume' if direction=='inputs' else {'scrap':'scrap','recycle':'recycle'}.get(stream['kind'],'byproduct' if stream.get('byproduct') else 'produce')
                all_entries.append({'entryId':f'{rid}:{p["portId"]}','recipeId':rid,'streamId':p['streamId'],
                    'skuId':stream['materialId'],'kind':kind,'quantity':json_safe_number(qty),'unit':p['unit'],
                    'portId':p['portId'],'assetId':r['assetId']})
                (totals_in if direction=='inputs' else totals_out)[p['streamId']]+=qty
        decisions.append({'recipeId':rid,'status':'READY_PROPOSAL_ONLY','units':json_safe_number(amount),
                          'reason':'DETERMINISTIC_'+u1['allocationPolicy']})
    for dim,res in dims.items():require(abs(res)<=TOL,'MATERIAL_BALANCE',f'Unbalanced transition {dim}: {res}')
    for k,n in committed_use.items():
        # Capacity is checked against the *opening* inventory/reservations, never against
        # the residual after allocation for noninteger rounding or intermediate outputs.
        if k.startswith('IN:'):start=_value(state['inventory'].get(k[3:],0),'opening input')
        elif k.startswith('OUT:'):start=_value(state['outputCapacity'].get(k[4:],0),'opening sink headroom')
        elif k.startswith('GRP:'):
            gid=k[4:];start=_value(idx['groups'][gid]['capacity'],'capacity')*_value(state.get('groupDerate',{}).get(gid,1),'derate')-_value(state.get('groupReserved',{}).get(gid,0),'reserved')
        else:start=_value(state['assetCapacity'][k[4:]],'asset capacity')
        require(n<=start+TOL,'ALLOCATION_EXCEEDED',f'Allocation exceeds bounded {k}')
    group_claims=[]
    for gid,amt in sorted(group_use.items()):
        g=idx['groups'][gid];available=_value(g['capacity'],'capacity')*_value(state.get('groupDerate',{}).get(gid,1),'derate')-_value(state.get('groupReserved',{}).get(gid,0),'reservation')
        group_claims.append({'resourceId':gid,'startMs':json_safe_number(_value(pin['virtualTimeMs'],'virtualTimeMs')),
            'endMs':json_safe_number(_value(pin['virtualTimeMs'],'virtualTimeMs')+window),
            'used':json_safe_number(amt),'available':json_safe_number(available)})
    accounts=[]
    for sid,s in sorted(idx['streams'].items()):
        if sid not in state['inventory'] and sid not in totals_in and sid not in totals_out:continue
        opening=_value(state['inventory'].get(sid,0),'opening')
        credit=totals_out.get(sid,Decimal(0));debit=totals_in.get(sid,Decimal(0))
        closing=opening+credit-debit
        require(closing>=-TOL,'INVENTORY_NEGATIVE','Negative projected inventory')
        accounts.append({'accountId':sid,'unit':s['unit'],'opening':json_safe_number(opening),
            'receipts':0,'generated':json_safe_number(credit),'consumed':json_safe_number(debit),
            'shipped':0,'losses':0,'closing':json_safe_number(max(Decimal(0),closing))})
    balances={}
    for dim in sorted({unit_dim(e['unit']) if 'densityKgPerL' not in idx['streams'][e['streamId']] else 'mass' for e in all_entries}):
        inc=Decimal(0);out=Decimal(0)
        for e in all_entries:
            d,q=_unit_mass(_value(e['quantity'],'quantity'),e,idx['streams'][e['streamId']])
            if d!=dim or (dim=='count' and any(b['recipeId']==e['recipeId'] for b in bom_exceptions)):continue
            if e['kind']=='consume':inc+=q
            else:out+=q
        balances[dim]={'opening':0,'receipts':json_safe_number(inc),'generated':0,
          'consumed':0,'shipments':json_safe_number(out),'losses':0,'closing':0,
          'ledgerNet':json_safe_number(abs(out-inc))*(1 if out>=inc else -1),'tolerance':1e-8}
    proposal={'pin':pin,'schemaVersion':'taaib.u1.proposal.v1',
       'ledger':{'entries':all_entries,'accounts':accounts},'capacity':{'claims':group_claims},
       'evidence':{'balances':balances,'decisions':decisions,'modelHash':portable_digest(model),
        'reviewedNonadditiveBom':bom_exceptions,'assetUse':{k:json_safe_number(v) for k,v in sorted(asset_use.items())},
        'calculationOnly':True,'hostCommitRequired':True,'physicalIOEnabled':False,
        'noSameStepReconsume':True,'allocationPolicy':u1['allocationPolicy']}}
    return {'status':'PROPOSED_NOT_COMMITTED','proposal':proposal,'decisionSummary':decisions,
        'proposalHash':portable_digest(proposal),'productionWrites':0,'kernelVersion':pin['kernelVersion']}
