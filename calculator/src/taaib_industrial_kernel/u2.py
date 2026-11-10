"""CP04 U2: deterministic hybrid procedure/event + U1 calculation proposal.

ONE host-supplied virtual clock window. No timer, database, live PLC, physical I/O,
production writer or independent scheduler. The returned *single logical* candidate
contains substep evidence; no substep may be committed independently.

All input is an immutable, approved snapshot. No material produced in this scan
can feed a subsequent operation in the same scan (prevents zero-time recycle).
"""
from __future__ import annotations
import copy, heapq
from collections import defaultdict
from decimal import Decimal
from .contracts import (IndustrialError, require, number, ident, validate_pin,
                         validate_network, json_safe_number, KERNEL_VERSION)
from .u1 import calculate_u1, portable_digest

U2_SCHEMA='taaib.u2.v1'
U2_PROPOSAL='taaib.u2.proposal.v1'
PHASES={'READY','RESERVED','FILL','PROCESS','HOLD','TRANSFER','CLEAN','CHANGEOVER','RELEASE','FAULT'}
PRIORITY={'STOP':0,'FAULT':0,'RELEASE':1,'CLAIM':2,'PLC':3,'RECOVER':4,'START':5,'PHASE_COMPLETE':6}
MAX_EVENTS=4096
MAX_SLICES=512
EPS=Decimal('0.00000001')

def quantity(value,field,allow_zero=True):
    v=number(value,field,allow_zero)
    require(v<=Decimal('1e15'),'U2_QUANTITY_BOUNDS',f'{field} exceeds numeric safety bound')
    return v

def _ids(arr,key):
    require(isinstance(arr,list),'U2_SHAPE',f'{key} array required')
    m={}
    for row in arr:
        require(isinstance(row,dict),'U2_SHAPE',f'{key} item must be object')
        item=ident(row.get(key),key)
        require(item not in m,'U2_DUPLICATE',f'duplicate {key}')
        m[item]=row
    return m

def _validate(request):
    require(isinstance(request,dict),'U2_REQUEST','Object required')
    pin=validate_pin(request.get('pin'))
    require(pin['kernelVersion'] in ('0.4.0','0.5.0','0.6.0','0.7.0') and KERNEL_VERSION in ('0.4.0','0.5.0','0.6.0','0.7.0'),
            'U2_KERNEL_PIN','U2 requires pinned v0.4.0 kernel')
    model=request.get('model');idx=validate_network(model,pin)
    u=request.get('u2')
    require(isinstance(u,dict) and u.get('schemaVersion')==U2_SCHEMA,'U2_SCHEMA','Approved U2 schema required')
    start=quantity(pin['virtualTimeMs'],'virtual start')
    window=quantity(request.get('windowMs'),'windowMs',False)
    basis=quantity(u.get('capacityBasisMs'),'capacityBasisMs',False)
    require(window<=basis<=Decimal(86400000),'U2_WINDOW','Scan must fit approved 24-hour capacity basis')
    require(window<=Decimal(3600000),'U2_SCAN_LIMIT','CP04 bounded scan <=1h; longer windows split by Node-RED')
    end=start+window
    resources=_ids(u.get('resources'),'resourceId')
    procedures=_ids(u.get('procedures'),'procedureId')
    require(0<len(procedures)<=256 and len(resources)<=2048,'U2_LIMIT','Too many procedures/resources')
    for rid,r in resources.items():
        require(r.get('kind') in ('EXCLUSIVE','SHARED'),'U2_RESOURCE_KIND','Reviewed resource kind required')
        cap=quantity(r.get('capacity'),'resource capacity',False)
        require(cap<=1000000,'U2_RESOURCE_CAP','Unbounded resource capacity')
        binding=r.get('assetId') or r.get('groupId')
        require((r.get('assetId') in idx['assets'] and not r.get('groupId')) or
                (r.get('groupId') in idx['groups'] and not r.get('assetId')),
                'U2_RESOURCE_BINDING','Resource must bind exactly one inherited AAS asset or existing machine group')
        if r['kind']=='EXCLUSIVE':require(cap==1,'U2_EXCLUSIVE_CAP','Exclusive resource capacity must be one')
    specs={}
    for pid,p in procedures.items():
        recipe=ident(p.get('recipeId'),'recipeId')
        require(recipe in idx['recipes'],'U2_RECIPE','Unrecognized inherited recipe')
        phases=p.get('phases')
        require(isinstance(phases,list) and 1<=len(phases)<=32,'U2_PHASES','One to 32 approved phases required')
        canonical=[]
        for i,phase in enumerate(phases):
            require(isinstance(phase,dict) and phase.get('phase') in PHASES,'U2_PHASE','Invalid phase')
            duration=quantity(phase.get('durationMs'),'phase duration',False)
            require(duration<=Decimal(86400000),'U2_DURATION','Bounded phase duration required')
            require(phase.get('production') in ('NONE','RATE','BATCH_COMPLETE'),'U2_PRODUCTION_MODE','Reviewed production type required')
            claims=phase.get('claims',{})
            require(isinstance(claims,dict),'U2_CLAIMS','Resource claim map required')
            for k,v in claims.items():
                require(k in resources,'U2_CLAIM_BINDING','Unknown physical resource')
                require(quantity(v,'resource claim',False)<=quantity(resources[k]['capacity'],'resource cap'),
                        'U2_CLAIM_CAPACITY','Phase claim exceeds resource capacity')
            if phase['production']=='RATE':
                quantity(phase.get('unitsPerBasis'),'unitsPerBasis',False)
                require(idx['recipes'][recipe]['mode'] in ('continuous','hybrid'),
                        'U2_RATE_MODE','Rate production requires continuous/hybrid inherited recipe')
            if phase['production']=='BATCH_COMPLETE':
                qty=quantity(phase.get('batchUnits'),'batchUnits',False)
                require(idx['recipes'][recipe]['mode'] in ('discrete','hybrid') and qty==qty.to_integral_value(),
                        'U2_BATCH_MODE','Discrete/hybrid whole-unit batch required')
                policy=phase.get('partialLotPolicy','REQUIRE_FULL')
                require(policy in ('REQUIRE_FULL','RELEASE_PARTIAL'),'U2_PARTIAL_POLICY','Reviewed partial-lot policy required')
                if policy=='RELEASE_PARTIAL':
                    minimum=quantity(phase.get('minimumReleaseUnits'),'minimum partial-lot size',False)
                    require(minimum<=qty and minimum==minimum.to_integral_value(),
                            'U2_PARTIAL_MINIMUM','Approved whole-unit partial lot minimum required')
            canonical.append(phase)
        specs[pid]=canonical
    approval=u.get('approval')
    require(isinstance(approval,dict) and approval.get('approved') is True,'U2_UNAPPROVED','Reviewed U2 model required')
    ident(approval.get('approvalId'),'approvalId');ident(approval.get('approvedBy'),'approvedBy')
    for key in ('configurationHash','aasRevision','mode'):
        require(approval.get(key)==pin[key],'U2_APPROVAL_STALE','Approved U2 config/AAS/mode differs from host pin')
    require(quantity(approval.get('capacityBasisMs'),'approved time basis')==basis,
            'U2_BASIS_UNAPPROVED','Time capacity basis not approved')
    require(approval.get('proceduresSha256')==portable_digest(u['procedures']) and
            approval.get('resourcesSha256')==portable_digest(u['resources']),
            'U2_APPROVAL_HASH','U2 procedure and resource catalog have changed')
    assert u['schemaVersion']==U2_SCHEMA
    snap=u.get('snapshot')
    require(isinstance(snap,dict) and snap.get('atMs')==pin['virtualTimeMs'],
            'U2_SNAPSHOT_TIME','Trusted procedure snapshot must be at host scan start')
    states=snap.get('procedureStates')
    require(isinstance(states,dict) and set(states)==set(procedures),'U2_SNAPSHOT_PROCEDURES','Complete procedure state required')
    res_snap=snap.get('reservations',{})
    require(isinstance(res_snap,dict) and set(res_snap)<=set(resources),'U2_RESERVATIONS','Known resource reservations required')
    allocations={r:{} for r in resources}
    for rid,owners in res_snap.items():
        require(isinstance(owners,dict),'U2_RESERVATIONS','Resource holders must be map')
        for pid,amount in owners.items():
            require(pid in procedures,'U2_RESERVATION_OWNER','Unrecognized reservation owner')
            allocations[rid][pid]=quantity(amount,'held capacity',False)
    for rid,owners in allocations.items():
        require(sum(owners.values())<=quantity(resources[rid]['capacity'],'capacity')+EPS,
                'U2_RESERVATION_CONFLICT','Opening resource double booked')
    for pid,s in states.items():
        require(isinstance(s,dict) and s.get('status') in ('IDLE','ACTIVE','BLOCKED','FAULTED','DONE','STOPPED'),
                'U2_STATE','Invalid procedure lifecycle state')
        at=s.get('phaseIndex')
        require(type(at) is int and -1<=at<len(specs[pid]),'U2_PHASE_INDEX','Invalid phase index')
        if s['status'] in ('ACTIVE','BLOCKED'):
            require(at>=0,'U2_ACTIVE_PHASE','Active/blocked procedures require an approved phase')
        if s['status']=='ACTIVE':
            phase=specs[pid][at];beg=quantity(s.get('phaseStartedAtMs'),'phaseStartedAtMs')
            require(beg<=start and beg+quantity(phase['durationMs'],'duration')>start,
                    'U2_PHASE_TIME','Active phase must cover scan start; expired phase requires prior host event')
            for rid,claim in phase.get('claims',{}).items():
                require(allocations[rid].get(pid)==quantity(claim,'held claim'),
                        'U2_ACTIVE_CLAIM','Active procedure must have committed opening resource claims')
        if s['status']=='BLOCKED':
            require(not any(pid in a for a in allocations.values()),'U2_BLOCKED_HOLDS','Blocked procedure cannot retain exclusive pending claims')
        if s['status'] in ('IDLE','DONE','STOPPED','FAULTED'):
            require(not any(pid in a for a in allocations.values()),'U2_TERMINAL_HOLDS','Inactive procedure retains resources')
    operations=request.get('operations')
    require(isinstance(operations,list) and 0<len(operations)<=1000,'U2_OPERATIONS','Approved operations required')
    op_map=_ids(operations,'recipeId')
    require(set(op_map)<=set(idx['recipes']),'U2_RECIPE','Operation not bound to inherited model')
    for pid,p in procedures.items():require(p['recipeId'] in op_map,'U2_OP_MISSING','Procedure requires reviewed U1 operation policy')
    state=request.get('state')
    require(isinstance(state,dict) and isinstance(state.get('inventory'),dict) and
            isinstance(state.get('outputCapacity'),dict) and isinstance(state.get('permissives'),dict),
            'U2_U1_STATE','Trusted U1 material/group/PLC snapshot required')
    u1=request.get('u1')
    require(isinstance(u1,dict) and u1.get('schemaVersion')=='taaib.u1.v1' and
            u1.get('modelApproval',{}).get('modelSha256')==portable_digest(model),
            'U2_U1_APPROVAL','CP03 approved material model required')
    # Validate all PLC permissives are trusted booleans before any event is applied.
    for rid in op_map:
        require(type(state['permissives'].get(rid)) is bool,'U2_PLC_UNTRUSTED','Explicit trusted PLC permissive required')
    events=request.get('events',[])
    require(isinstance(events,list) and len(events)<=MAX_EVENTS,'U2_EVENTS_SIZE','Bounded host event list required')
    seen=set();ordered=[]
    for event in events:
        require(isinstance(event,dict),'U2_EVENT','Event object required')
        eid=ident(event.get('eventId'),'eventId')
        require(eid not in seen,'U2_EVENT_DUPLICATE','Duplicate event ID');seen.add(eid)
        kind=event.get('kind')
        require(kind in PRIORITY and kind!='PHASE_COMPLETE','U2_EVENT_KIND','Unsupported host event kind')
        t=quantity(event.get('atMs'),'event time')
        require(start<=t<=end,'U2_EVENT_TIME','Event outside host window')
        target=ident(event.get('procedureId'),'procedureId') if event.get('procedureId') is not None else None
        if kind in ('START','RECOVER','STOP','FAULT'):require(target in procedures,'U2_EVENT_TARGET','Target procedure required')
        if kind in ('RELEASE','CLAIM'):
            require(target in procedures and event.get('resourceId') in resources,'U2_RESOURCE_EVENT','Known resource and owner required')
            quantity(event.get('units'),'claim units',False)
        if kind=='PLC':
            require(event.get('recipeId') in op_map and type(event.get('value')) is bool,
                    'U2_PLC_EVENT','Host-verified PLC change required')
        ordered.append(event)
    return pin,idx,u,start,end,basis,resources,procedures,specs,states,allocations,op_map,ordered


def evaluate(request):
    (pin,idx,u,start,end,basis,resources,procedures,specs,states,allocation,ops,external)=_validate(request)
    # All mutable scratch is per request; never leaks across runs/tenants.
    states=copy.deepcopy(states)
    held=copy.deepcopy(allocation)
    plc=copy.deepcopy(request['state']['permissives'])
    beginning=copy.deepcopy(u['snapshot'])
    stocks={k:quantity(v,'input opening') for k,v in request['state']['inventory'].items()}
    sink={k:quantity(v,'sink headroom') for k,v in request['state']['outputCapacity'].items()}
    accrued_consumed=defaultdict(Decimal);accrued_produced=defaultdict(Decimal)
    group_used=defaultdict(Decimal);asset_used=defaultdict(Decimal)
    entry_totals=defaultdict(Decimal)
    subcalc=[];journal=[];intervals=[];events=[];event_ids=set()
    total_entries=0
    initial_stock=copy.deepcopy(stocks);initial_sink=copy.deepcopy(sink)
    counter=0
    def emit_event(when,kind,pid='',payload=None,generated=False):
        nonlocal counter
        counter+=1
        require(counter<=MAX_EVENTS,'U2_EVENT_CASCADE','Bounded event cascade / zero-time cycle limit reached')
        eid=('generated.'+pid+'.'+str(states[pid]['phaseIndex'])+'.'+str(int(when))) if generated else payload['eventId']
        require(eid not in event_ids,'U2_EVENT_DUPLICATE','Generated/host event identity collision')
        event_ids.add(eid)
        e=dict(payload or {});e.update(eventId=eid,kind=kind,atMs=json_safe_number(when))
        if generated:e['procedureId']=pid
        heapq.heappush(events,(when,PRIORITY[kind],eid,e))
    for ev in external:emit_event(quantity(ev['atMs'],'atMs'),ev['kind'],payload=ev)
    def schedule(pid):
        s=states[pid]
        if s['status']!='ACTIVE':return
        due=quantity(s['phaseStartedAtMs'],'phaseStartedAtMs')+quantity(specs[pid][s['phaseIndex']]['durationMs'],'duration')
        if due<=end:emit_event(due,'PHASE_COMPLETE',pid,generated=True)
    for pid in sorted(states):schedule(pid)
    def release(pid):
        released=[]
        for rid,owners in held.items():
            if pid in owners:
                released.append({'resourceId':rid,'units':json_safe_number(owners.pop(pid))})
        return released
    def acquire(pid,phase):
        claims=phase.get('claims',{})
        for rid,amt in claims.items():
            cap=quantity(resources[rid]['capacity'],'cap')
            if sum(held[rid].values())+quantity(amt,'claim')>cap+EPS:return False
        for rid,amt in claims.items():held[rid][pid]=quantity(amt,'claim')
        return True
    def activate(pid,when,index):
        s=states[pid]
        require(0<=index<len(specs[pid]),'U2_PHASE_INDEX','Phase outside approved plan')
        ph=specs[pid][index]
        if not acquire(pid,ph):
            s.update(status='BLOCKED',phaseIndex=index,phaseStartedAtMs=json_safe_number(when),blockedReason='RESOURCE_CONFLICT')
            return 'BLOCKED_RESOURCE'
        s.update(status='ACTIVE',phaseIndex=index,phaseStartedAtMs=json_safe_number(when))
        s.pop('blockedReason',None)
        schedule(pid)
        return 'ACTIVE'
    def retry_blocked(when):
        for pid in sorted(states):
            s=states[pid]
            if s['status']=='BLOCKED' and (s.get('blockedReason')=='RESOURCE_CONFLICT' or
                  (s.get('blockedReason')=='PLC_PERMISSIVE_FALSE' and plc[procedures[pid]['recipeId']] is True)):
                if acquire(pid,specs[pid][s['phaseIndex']]):
                    s.update(status='ACTIVE',phaseStartedAtMs=json_safe_number(when))
                    s.pop('blockedReason',None);schedule(pid)
                    journal.append({'eventId':'retry.'+pid+'.'+str(int(when)), 'atMs':json_safe_number(when),
                                    'kind':'AUTO_RESUME','procedureId':pid,'outcome':'ACTIVE'})
    def calculate(start_ms,end_ms,purpose,recipe_ids,amounts):
        nonlocal total_entries
        if not recipe_ids:return
        require(len(subcalc)<MAX_SLICES,'U2_SUBSTEP_LIMIT','Too many calculation substeps')
        span=max(Decimal('1'),end_ms-start_ms) if purpose=='BATCH' else end_ms-start_ms
        require(span>0,'U2_ZERO_SUBSTEP','Positive work interval required')
        childpin=copy.deepcopy(pin)
        childpin['virtualTimeMs']=json_safe_number(start_ms)
        childpin['idempotencyKey']=f"u2.{pin['step']}.{len(subcalc)}"
        childpin['correlationId']=pin['correlationId']
        # All production in this scan draws from *opening* inventory minus
        # consumed quantities; previous co-products cannot be recirculated here.
        state=copy.deepcopy(request['state']);state['inventory']={k:json_safe_number(v) for k,v in stocks.items()}
        state['outputCapacity']={k:json_safe_number(v) for k,v in sink.items()}
        state['permissives']=dict(plc)
        base_reserved=state.get('groupReserved',{})
        reserved={}
        for gid,g in idx['groups'].items():
            cap=quantity(g['capacity'],'capacity')
            derate=quantity(state.get('groupDerate',{}).get(gid,1),'derate')
            existing=quantity(base_reserved.get(gid,0),'existing group booking')
            free=max(Decimal(0),cap*derate-existing-group_used[gid])
            # Continuous rate interval gets proportional slice of the *approved*
            # capacity basis; discrete batch release draws from unspent capacity.
            allowance=min(free,cap*derate*span/basis) if purpose=='RATE' else free
            reserved[gid]=json_safe_number(cap*derate-allowance)
        state['groupReserved']=reserved
        if 'assetCapacity' in state:
            state['assetCapacity']={aid:json_safe_number(min(max(Decimal(0),quantity(c,'asset capacity')-asset_used[aid]),
              quantity(c,'asset capacity')*span/basis if purpose=='RATE' else quantity(c,'asset capacity')))
              for aid,c in state['assetCapacity'].items()}
        selected=[]
        for rid in sorted(recipe_ids):
            op=copy.deepcopy(ops[rid]);op['demandUnits']=json_safe_number(amounts[rid]);selected.append(op)
        child={'pin':childpin,'model':request['model'],'state':state,'operations':selected,
               'windowMs':json_safe_number(span),'u1':request['u1']}
        result=calculate_u1(child)
        require(result['productionWrites']==0 and result['status']=='PROPOSED_NOT_COMMITTED',
                'U2_CALC_AUTHORITY','U1 sub-calculation must be proposal only')
        batch_released={}
        if purpose=='BATCH':
            for d in result['decisionSummary']:
                released=quantity(d['units'],'discrete batch output')
                require(released==released.to_integral_value(), 'U2_PARTIAL_INTEGER','No fractional discrete batch release')
                procedure=next((p for p in procedures.values() if p['recipeId']==d['recipeId'] and
                                states[p['procedureId']]['status']=='ACTIVE' and
                                specs[p['procedureId']][states[p['procedureId']]['phaseIndex']]['production']=='BATCH_COMPLETE'),None)
                require(procedure is not None,'U2_BATCH_UNOWNED','Batch must bind to an active approved procedure')
                phase=specs[procedure['procedureId']][states[procedure['procedureId']]['phaseIndex']]
                if released<amounts[d['recipeId']]:
                    require(phase.get('partialLotPolicy')=='RELEASE_PARTIAL' and
                            released>=quantity(phase.get('minimumReleaseUnits'),'minimum partial release',False),
                            'U2_BATCH_INCOMPLETE','Partial lot not explicitly approved or below approved minimum')
                batch_released[d['recipeId']]=released
        total_entries+=len(result['proposal']['ledger']['entries'])
        require(total_entries<=50000,'U2_EVIDENCE_LIMIT','Bounded material evidence size exceeded; host must split its virtual window')
        for e in result['proposal']['ledger']['entries']:
            stream=e['streamId'];q=quantity(e['quantity'],'entry quantity')
            key=(e['kind'],e['recipeId'],e['portId'],stream,e['unit'],e['skuId'])
            entry_totals[key]+=q
            if e['kind']=='consume':
                stocks[stream]-=q;accrued_consumed[stream]+=q
                require(stocks[stream]>=-EPS,'U2_STOCK_OVERDRAW','Initial stock double consumed')
            else:
                sink[stream]-=q;accrued_produced[stream]+=q
                require(sink[stream]>=-EPS,'U2_SINK_OVERFLOW','Sink reservation overdraw')
        for claim in result['proposal']['capacity']['claims']:
            group_used[claim['resourceId']]+=quantity(claim['used'],'used capacity')
        for aid,v in result['proposal']['evidence'].get('assetUse',{}).items():asset_used[aid]+=quantity(v,'asset use')
        # Return compact per-substep evidence: shared approved model and U1
        # approval are referenced by the immutable parent request, not cloned
        # into every calculation result. Host reconstructs and checks them.
        child_evidence={k:child[k] for k in ('pin','state','operations','windowMs')}
        subcalc.append({'startMs':json_safe_number(start_ms),'endMs':json_safe_number(end_ms),
            'purpose':purpose,'request':child_evidence,'result':result})
        return batch_released
    def produce_rate(a,b):
        if a>=b:return
        active=defaultdict(Decimal)
        for pid in sorted(states):
            s=states[pid]
            if s['status']!='ACTIVE':continue
            ph=specs[pid][s['phaseIndex']]
            if ph['production']!='RATE':continue
            rid=procedures[pid]['recipeId']
            if plc[rid] is not True:continue
            active[rid]+=quantity(ph['unitsPerBasis'],'rate')*(b-a)/basis
        # One request per real interval. U1 resolves same-asset competition and
        # applies the approved group/PLC capacity policy without a second writer.
        if active:calculate(a,b,'RATE',set(active),active)
    now=start
    while True:
        next_t=events[0][0] if events else end
        require(next_t>=now,'U2_EVENT_TIME_TRAVEL','Unordered or stale virtual-time event')
        if next_t>now:
            produce_rate(now,next_t)
            intervals.append({'fromMs':json_safe_number(now),'toMs':json_safe_number(next_t),
                              'runningProcedures':[pid for pid,s in sorted(states.items()) if s['status']=='ACTIVE']})
            require(len(intervals)<=MAX_SLICES,'U2_SUBSTEP_LIMIT','Too many virtual time segments')
        now=next_t
        if not events:break
        _,_,_,ev=heapq.heappop(events)
        kind=ev['kind'];pid=ev.get('procedureId');outcome='NO_EFFECT'
        if kind=='STOP':
            s=states[pid];release(pid);s.update(status='STOPPED');outcome='STOPPED'
        elif kind=='FAULT':
            s=states[pid];release(pid);s.update(status='FAULTED');outcome='FAULTED'
        elif kind=='RECOVER':
            s=states[pid]
            require(s['status'] in ('FAULTED','STOPPED'),'U2_RECOVER_STATE','Recovery requires a stopped/faulted procedure')
            outcome=activate(pid,now,s['phaseIndex'] if s['phaseIndex']>=0 else 0)
        elif kind=='START':
            require(states[pid]['status']=='IDLE','U2_START_STATE','Only idle procedures may start')
            outcome=activate(pid,now,0)
        elif kind=='PLC':
            rid=ev['recipeId'];plc[rid]=ev['value'];outcome='PERMISSIVE_TRUE' if ev['value'] else 'PERMISSIVE_FALSE'
        elif kind=='CLAIM':
            rid=ev['resourceId'];amt=quantity(ev['units'],'claim')
            s=states[pid]
            require(s['status']=='ACTIVE' and rid in specs[pid][s['phaseIndex']].get('claims',{}),
                    'U2_UNAPPROVED_CLAIM','External claims only for active, reviewed resource bindings')
            require(amt==quantity(specs[pid][s['phaseIndex']]['claims'][rid],'approved claim'),
                    'U2_CLAIM_QUANTITY','Manual claim must match approved resource quantity')
            require(pid not in held[rid],'U2_CLAIM_DUPLICATE','Resource already claimed by actor')
            require(sum(held[rid].values())+amt<=quantity(resources[rid]['capacity'],'capacity')+EPS,
                    'U2_RESOURCE_CONFLICT','Host manual claim overlaps existing reservation')
            held[rid][pid]=amt;outcome='RESERVED'
        elif kind=='RELEASE':
            rid=ev['resourceId'];amt=quantity(ev['units'],'released units')
            require(pid in held[rid] and held[rid][pid]==amt,'U2_RELEASE_OWNER','Only exact owner may release held units')
            require(states[pid]['status']!='ACTIVE' or rid not in specs[pid][states[pid]['phaseIndex']].get('claims',{}),
                    'U2_REQUIRED_CLAIM_RELEASE','Cannot release a resource required by an active phase; use STOP/FAULT')
            del held[rid][pid];outcome='RELEASED'
        elif kind=='PHASE_COMPLETE':
            s=states[pid];current=s['phaseIndex']
            if s['status']!='ACTIVE':outcome='IGNORED_STALE_AFTER_STOP'
            else:
                ph=specs[pid][current]
                require(quantity(s['phaseStartedAtMs'],'started')+quantity(ph['durationMs'],'duration')==now,
                        'U2_PHASE_DUE','Generated phase completion no longer valid')
                if ph['production']=='BATCH_COMPLETE' and plc[procedures[pid]['recipeId']] is not True:
                    # Never release a finished lot, nor advance its procedure,
                    # when the actual PLC permissive is false at completion.
                    release(pid)
                    s.update(status='BLOCKED',phaseStartedAtMs=json_safe_number(now),
                             blockedReason='PLC_PERMISSIVE_FALSE')
                    outcome='PLC_BLOCKED_BATCH'
                else:
                    released=None
                    if ph['production']=='BATCH_COMPLETE':
                        rid=procedures[pid]['recipeId']
                        batch=calculate(now,now,'BATCH',{rid},{rid:quantity(ph['batchUnits'],'batch units')})
                        released=json_safe_number(batch[rid])
                    release(pid)
                    if current+1==len(specs[pid]):s.update(status='DONE');outcome='DONE'
                    else:outcome=activate(pid,now,current+1)
                    if released is not None and released<quantity(ph['batchUnits'],'requested batch units'):
                        outcome='PARTIAL_RELEASE'
                        s['lastPartialRelease']={'requestedUnits':ph['batchUnits'],'releasedUnits':released,
                                                 'eventAtMs':json_safe_number(now)}
        journal.append({'eventId':ev['eventId'],'atMs':json_safe_number(now),'kind':kind,
                        'procedureId':pid,'outcome':outcome})
        if kind in ('STOP','FAULT','RELEASE','PHASE_COMPLETE') or (kind=='PLC' and ev['value'] is True):
            retry_blocked(now)
        require(len(journal)<=MAX_EVENTS*2,'U2_EVENT_CASCADE','Unbounded event processing')
    # Reconcile one logical, host-authoritative candidate. Each child U1
    # computation is evidence, NOT independently eligible for a production commit.
    ledger=[]
    for i,((kind,rid,port,stream,unit,sku),q) in enumerate(sorted(entry_totals.items())):
        ledger.append({'entryId':f'u2:{rid}:{port}:{kind}','recipeId':rid,'portId':port,
                       'kind':kind,'streamId':stream,'unit':unit,'skuId':sku,'quantity':json_safe_number(q)})
    accounts=[]
    for sid,s in sorted(idx['streams'].items()):
        if sid not in initial_stock and sid not in accrued_consumed and sid not in accrued_produced:continue
        opening=initial_stock.get(sid,Decimal(0));debit=accrued_consumed[sid];credit=accrued_produced[sid]
        accounts.append({'accountId':sid,'unit':s['unit'],'opening':json_safe_number(opening),
                         'consumed':json_safe_number(debit),'generated':json_safe_number(credit),
                         'closing':json_safe_number(opening-debit+credit)})
    for gid,used in group_used.items():
        cap=quantity(idx['groups'][gid]['capacity'],'group capacity')
        derate=quantity(request['state'].get('groupDerate',{}).get(gid,1),'derate')
        res=quantity(request['state'].get('groupReserved',{}).get(gid,0),'reserved')
        require(used<=cap*derate-res+EPS,'U2_GROUP_OVERBOOK','Shared group capacity exceeded across segments')
    state_end={'atMs':json_safe_number(end),'procedureStates':states,
               'reservations':{rid:{pid:json_safe_number(amt) for pid,amt in sorted(owners.items())}
                               for rid,owners in sorted(held.items()) if owners},
               'permissives':plc}
    proposal={'schemaVersion':U2_PROPOSAL,'pin':pin,'mode':'ADVANCED_HYBRID',
              'eventJournal':journal,'intervals':intervals,'subCalculations':subcalc,
              'ledger':{'entries':ledger,'accounts':accounts},
              'resourceUse':{gid:json_safe_number(q) for gid,q in sorted(group_used.items())},
              'nextProcedureSnapshot':state_end,
              'evidence':{'openingProcedureHash':portable_digest(beginning),'procedureApprovalHash':u['approval']['proceduresSha256'],
                          'resourceApprovalHash':u['approval']['resourcesSha256'],'singleLogicalCommitRequired':True,
                          'calculationOnly':True,'nodeRedOwnsClock':True,'physicalIOEnabled':False,
                          'noSameStepReconsume':True,'hostWriterRequired':True}}
    return {'status':'PROPOSED_NOT_COMMITTED','schemaVersion':U2_PROPOSAL,'pin':pin,
            'proposal':proposal,'proposalHash':portable_digest(proposal),'productionWrites':0,
            'kernelVersion':KERNEL_VERSION,'subCalculationCount':len(subcalc)}
