"""CP05 deterministic *virtual-only* distributed-PLC assurance.

Node-RED supplies the ONLY virtual time window and approved Group 2 command/signal
snapshot. No timer, IO Switch, network, scheduler, database, actuator or writer
is imported or used here. This is a bounded, replayable calculation of control
permissives and counterexample traces. Never safety certification.
"""
from __future__ import annotations
from collections import defaultdict
import hashlib,math
from .contracts import (IndustrialError, require, ident, number, positive_int,
                        validate_pin, validate_network, KERNEL_VERSION)
from .u1 import portable_digest

SCHEMA='taaib.u3.v1'
MAX_SIGNALS=8192; MAX_COMMANDS=4096; MAX_EVENTS=32768

def integer(value, field, minimum=0, maximum=2**53-1):
    return positive_int(value, field, minimum, maximum)

def index(rows, key, maximum):
    require(isinstance(rows,list) and len(rows)<=maximum,'U3_SIZE',f'Bounded {key} array required')
    result={}
    for row in rows:
        require(isinstance(row,dict),'U3_SHAPE',f'Invalid {key} entry')
        name=ident(row.get(key),key)
        require(name not in result,'U3_DUPLICATE',f'Duplicate {key}: {name}')
        result[name]=row
    return result

def approved_hash(approval, field, rows):
    require(approval.get(field)==portable_digest(rows),'U3_APPROVAL_HASH',f'Approved {field} differs from submitted control configuration')

def _hashdraw(seed, linkid, signalid, seq, suffix):
    h=hashlib.sha256(f'{seed}|{linkid}|{signalid}|{seq}|{suffix}'.encode()).hexdigest()
    return int(h[:8],16)%1000

def _value_type(value, data_type):
    return (type(value) is bool if data_type=='boolean' else
            type(value) in (int,float) and math.isfinite(value) if data_type=='number' else
            isinstance(value,str) and len(value)<=128)

def evaluate(request):
    require(isinstance(request,dict),'U3_REQUEST','Control assurance request must be an object')
    pin=validate_pin(request.get('pin'))
    require(pin['kernelVersion'] in ('0.5.0','0.6.0','0.7.0') and KERNEL_VERSION in ('0.5.0','0.6.0','0.7.0'),'U3_KERNEL_PIN','U3 requires pinned v0.5.0 kernel')
    model=request.get('model'); network=validate_network(model,pin)
    u=request.get('u3');require(isinstance(u,dict) and u.get('schemaVersion')==SCHEMA,'U3_SCHEMA','Reviewed U3 model required')
    start=integer(pin['virtualTimeMs'],'virtual start',0);span=integer(request.get('windowMs'),'windowMs',1,600000)
    end=start+span; seed=integer(u.get('seed'),'seed',0,2**53-1)
    controllers=index(u.get('controllers'),'controllerId',1024)
    links=index(u.get('links'),'linkId',8192)
    signals=index(u.get('signals'),'signalId',MAX_SIGNALS)
    actuators=index(u.get('actuators'),'actuatorId',8192)
    assertions=index(u.get('assertions'),'assertionId',8192)
    faults=index(u.get('faults'),'faultId',4096)
    bindings=u.get('permissiveBindings',[])
    require(isinstance(bindings,list) and len(bindings)<=1024,'U3_BINDING_SIZE','Bounded recipe permissive bindings required')
    for cid,c in controllers.items():
        require(c.get('assetId') in network['assets'],'U3_ASSET','PLC must bind a real inherited AAS asset')
        integer(c.get('scanPeriodMs'),'scanPeriodMs',1,600000)
        integer(c.get('phaseOffsetMs'),'phaseOffsetMs',0,c['scanPeriodMs']-1)
        if c.get('watchdogSignalId') is not None:
            ident(c['watchdogSignalId'],'watchdogSignalId')
            integer(c.get('watchdogMs'),'watchdogMs',1,600000)
    link_lookup={}
    for lid,link in links.items():
        src=link.get('sourceControllerId');dst=link.get('targetControllerId')
        require(src in controllers and dst in controllers and src!=dst,'U3_LINK','Link must join two different real controllers')
        require((src,dst) not in link_lookup,'U3_LINK_DUPLICATE','Only one reviewed link per controller pair')
        link_lookup[(src,dst)]=link
        for field,bound in [('latencyMs',600000),('jitterMs',60000),('dropPermille',1000),('duplicatePermille',1000)]:
            integer(link.get(field),field,0,bound)
        integer(link.get('ttlMs'),'ttlMs',1,600000)
    for sid,s in signals.items():
        require(s.get('sourceControllerId') in controllers,'U3_SOURCE','Signal source controller not approved')
        require(s.get('valueType') in ('boolean','number','string'),'U3_TYPE','Typed signal required')
        subscribers=s.get('subscriberControllerIds')
        require(isinstance(subscribers,list) and 0<len(subscribers)<=1024 and len(subscribers)==len(set(subscribers)),
                'U3_SUBSCRIBERS','Unique approved subscribers required')
        for dst in subscribers:
            require(dst in controllers,'U3_SUBSCRIBER','Unknown signal recipient')
            if dst!=s['sourceControllerId']:
                require((s['sourceControllerId'],dst) in link_lookup,'U3_LINK_MISSING','Signal subscriber needs declared connection')
    for aid,a in actuators.items():
        require(a.get('assetId') in network['assets'],'U3_ACTUATOR_BINDING','Actuator must bind actual AAS asset')
        owners=a.get('ownerControllerIds');require(isinstance(owners,list) and len(owners)>0 and len(owners)==len(set(owners)) and
             all(v in controllers for v in owners),'U3_ACTUATOR_OWNER','Explicit controller ownership required')
        require(type(a.get('safeValue')) is bool,'U3_ACTUATOR_SAFE','Boolean virtual-safe actuator state required')
    for iid,a in assertions.items():
        op=a.get('op')
        require(op in ('REQUIRE_SIGNAL','MUTEX_ACTUATORS','WATCHDOG_SAFE_WITHIN_SCANS'),'U3_ASSERTION_TYPE','Typed no-code assertion required')
        if op=='REQUIRE_SIGNAL':
            require(a.get('signalId') in signals and type(a.get('expected')) is bool,'U3_ASSERTION_SIGNAL','Boolean signal assertion required')
        elif op=='MUTEX_ACTUATORS':
            targets=a.get('actuatorIds');require(isinstance(targets,list) and len(targets)>=2 and len(targets)==len(set(targets)) and
               all(t in actuators for t in targets),'U3_ASSERTION_MUTEX','Existing exclusive actuators required')
        else:
            require(a.get('controllerId') in controllers and a.get('actuatorId') in actuators and
                    controllers[a['controllerId']].get('watchdogSignalId') in signals,'U3_WATCHDOG_ASSERTION','Watchdog-safe assertion must bind known controller/actuator')
            integer(a.get('withinScans'),'withinScans',1,20)
    for fid,f in faults.items():
        require(f.get('kind') in ('DROP_LINK','DELAY_LINK','DUPLICATE_LINK','STUCK_SIGNAL','CONTROLLER_OFFLINE'),
                'U3_FAULT_KIND','Only reviewed virtual fault classes accepted')
        integer(f.get('fromMs'),'fault start',start,end)
        integer(f.get('toMs'),'fault end',f['fromMs']+1,end+1)
        if f['kind'].endswith('_LINK'):
            require(f.get('linkId') in links,'U3_FAULT_LINK','Unknown fault link')
            if f['kind']=='DELAY_LINK':integer(f.get('extraDelayMs'),'fault delay',1,600000)
        elif f['kind']=='STUCK_SIGNAL':
            require(f.get('signalId') in signals and _value_type(f.get('forcedValue'),signals[f['signalId']]['valueType']),
                    'U3_STUCK_SIGNAL','Stuck signal must have approved typed value')
        else:require(f.get('controllerId') in controllers,'U3_FAULT_PLC','Offline fault must target known controller')
    bind_map={}
    for b in bindings:
        require(isinstance(b,dict) and b.get('recipeId') in network['recipes'] and b.get('actuatorId') in actuators
                and type(b.get('requiredValue')) is bool,'U3_RECIPE_BINDING','Approved recipe/actuator linkage required')
        rid=b['recipeId'];require(rid not in bind_map,'U3_DUPLICATE_BINDING','One reviewed binding per recipe')
        bind_map[rid]=b
    approval=u.get('approval')
    require(isinstance(approval,dict) and approval.get('approved') is True,'U3_UNAPPROVED','Reviewed control model approval required')
    ident(approval.get('approvalId'),'approvalId');ident(approval.get('approvedBy'),'approvedBy')
    require(all(approval.get(k)==pin[k] for k in ('aasRevision','configurationHash','mode')),
            'U3_APPROVAL_STALE','AAS/config/mode approval differs from run pin')
    require(approval.get('networkSha256')==portable_digest(model),'U3_NETWORK_APPROVAL','Approved AAS-bound network has changed')
    for name,field in [('controllers','controllersSha256'),('links','linksSha256'),('signals','signalsSha256'),
                       ('actuators','actuatorsSha256'),('assertions','assertionsSha256'),
                       ('faults','faultsSha256'),('permissiveBindings','permissiveBindingsSha256')]:
        approved_hash(approval,field,u.get(name,[]))
    snap=u.get('snapshot')
    require(isinstance(snap,dict) and snap.get('atMs')==start,'U3_SNAPSHOT_TIME','Verified opening snapshot must match supplied Node-RED clock')
    initial=snap.get('observedSignals',[])
    require(isinstance(initial,list) and len(initial)<=8192,'U3_OPENING_SIGNALS','Bounded opening messages required')
    observed={}
    for s in initial:
        require(isinstance(s,dict) and s.get('signalId') in signals and s.get('recipientControllerId') in controllers,
                'U3_OPENING_BINDING','Opening observed signal not bound')
        sid=s['signalId'];dst=s['recipientControllerId'];src=signals[sid]['sourceControllerId']
        require(dst in signals[sid]['subscriberControllerIds'],'U3_OPENING_SUBSCRIBER','Opening subscriber not approved')
        published=integer(s.get('publishedAtMs'),'publishedAtMs',0,start)
        delivered=integer(s.get('deliveredAtMs'),'deliveredAtMs',published,start)
        integer(s.get('sequence'),'sequence',0)
        require(_value_type(s.get('value'),signals[sid]['valueType']),'U3_OPENING_TYPE','Opening signal type mismatch')
        require((src==dst or (src,dst) in link_lookup),'U3_OPENING_LINK','Opening signal route not approved')
        ttl=controllers[dst]['watchdogMs'] if controllers[dst].get('watchdogSignalId')==sid else (
            links[link_lookup[(src,dst)]['linkId']]['ttlMs'] if src!=dst else controllers[dst]['scanPeriodMs']*2)
        key=(dst,sid)
        if key not in observed or (published,s['sequence'],delivered)>(observed[key]['publishedAtMs'],observed[key]['sequence'],observed[key]['deliveredAtMs']):
            observed[key]={**s,'ttlMs':ttl,'sourceControllerId':src}
    publications=request.get('publishedSignals',[])
    require(isinstance(publications,list) and len(publications)<=MAX_SIGNALS,'U3_PUBLICATION_SIZE','Bounded host publications required')
    deliveries=[]; trace=[]; seen_pub=set()
    def fault_active(kind,at,**target):
        return sorted((f for f in faults.values() if f['kind']==kind and f['fromMs']<=at<f['toMs'] and
                     all(f.get(k)==v for k,v in target.items())), key=lambda x:x['faultId'])
    def offline(cid,at):return bool(fault_active('CONTROLLER_OFFLINE',at,controllerId=cid))
    def scheduled(cid,at):
        c=controllers[cid];return at%c['scanPeriodMs']==c['phaseOffsetMs']
    for s in publications:
        require(isinstance(s,dict) and s.get('signalId') in signals,'U3_PUBLICATION','Unknown published signal')
        sid=s['signalId'];spec=signals[sid];src=spec['sourceControllerId']
        at=integer(s.get('publishedAtMs'),'publishedAtMs',start,end)
        seq=integer(s.get('sequence'),'sequence',0)
        require(scheduled(src,at),'U3_SCAN_PHASE','Signal published outside host-approved PLC scan')
        require(_value_type(s.get('value'),spec['valueType']),'U3_SIGNAL_TYPE','Published signal type mismatch')
        require((sid,at,seq) not in seen_pub,'U3_DUPLICATE_PUBLICATION','Published signal repeated within host scan')
        seen_pub.add((sid,at,seq))
        for dst in sorted(spec['subscriberControllerIds']):
            if src==dst:
                arrival=at;ttl=controllers[dst]['scanPeriodMs']*2
                dropped=offline(src,at)
                lid='LOCAL'
            else:
                link=link_lookup[(src,dst)];lid=link['linkId'];ttl=link['ttlMs']
                dropped=offline(src,at) or bool(fault_active('DROP_LINK',at,linkId=lid))
                dropped=dropped or _hashdraw(seed,lid,sid,seq,'drop')<link['dropPermille']
                arrival=at+link['latencyMs']+(_hashdraw(seed,lid,sid,seq,'jitter')*(link['jitterMs']+1)//1000)
                arrival+=sum(f['extraDelayMs'] for f in fault_active('DELAY_LINK',at,linkId=lid))
            entry={'signalId':sid,'sourceControllerId':src,'recipientControllerId':dst,
                   'publishedAtMs':at,'deliveredAtMs':arrival,'sequence':seq,
                   'value':s['value'],'ttlMs':ttl,'linkId':lid}
            if dropped:
                trace.append({'kind':'SIGNAL_DROPPED','atMs':at,'signalId':sid,'recipientControllerId':dst,'linkId':lid})
            else:
                deliveries.append(entry)
                if src!=dst and (fault_active('DUPLICATE_LINK',at,linkId=lid) or
                    _hashdraw(seed,lid,sid,seq,'duplicate')<link['duplicatePermille']):
                    deliveries.append({**entry,'duplicate':True})
    deliveries.sort(key=lambda x:(x['deliveredAtMs'],x['recipientControllerId'],x['signalId'],x['sequence'],x.get('duplicate',False)))
    commands=request.get('commands',[])
    require(isinstance(commands,list) and len(commands)<=MAX_COMMANDS,'U3_COMMANDS','Bounded host commands required')
    cmd_map=index(commands,'commandId',MAX_COMMANDS)
    order=[]
    for cid,c in cmd_map.items():
        src=c.get('controllerId');act=c.get('actuatorId')
        require(src in controllers and act in actuators and src in actuators[act]['ownerControllerIds'],
                'U3_COMMAND_BINDING','No trusted PLC/actuator ownership')
        at=integer(c.get('atMs'),'command atMs',start,end)
        integer(c.get('priority'),'priority',0,100)
        require(scheduled(src,at),'U3_COMMAND_SCAN','Command does not align with an approved controller scan')
        require(type(c.get('value')) is bool,'U3_COMMAND_TYPE','Boolean virtual actuator state required')
        rid=c.get('recipeId')
        require(rid in bind_map and bind_map[rid]['actuatorId']==act and bind_map[rid]['requiredValue']==c['value'],
                'U3_COMMAND_RECIPE','Command must match an approved recipe/actuator mapping')
        required=c.get('requiredSignalIds',[]);asserts=c.get('requiredAssertionIds',[])
        require(isinstance(required,list) and len(required)<=128 and len(set(required))==len(required) and
                all(s in signals and src in signals[s]['subscriberControllerIds'] for s in required),
                'U3_PERMISSIVE_IDS','Approved, nonduplicate PLC signal references required')
        require(isinstance(asserts,list) and len(asserts)<=128 and len(set(asserts))==len(asserts) and
                all(a in assertions for a in asserts),'U3_ASSERTION_IDS','Only reviewed assertion IDs allowed')
        order.append(c)
    order.sort(key=lambda c:(c['atMs'],-c['priority'],c['commandId']))
    cursor=0; output=[]; decisions={}; granted={}; assessments=[];seen_delivery=set()
    for c in order:
        at=c['atMs'];src=c['controllerId'];aid=c['actuatorId']
        while cursor<len(deliveries) and deliveries[cursor]['deliveredAtMs']<=at:
            d=deliveries[cursor];cursor+=1;key=(d['recipientControllerId'],d['signalId'],d['sequence'],d['publishedAtMs'])
            if key in seen_delivery:
                trace.append({'kind':'SIGNAL_DUPLICATE_IGNORED','atMs':d['deliveredAtMs'],'signalId':d['signalId'],'recipientControllerId':d['recipientControllerId']});continue
            seen_delivery.add(key)
            if d['deliveredAtMs']>end:continue
            if offline(d['recipientControllerId'],d['deliveredAtMs']):
                trace.append({'kind':'SIGNAL_RECIPIENT_OFFLINE','atMs':d['deliveredAtMs'],'signalId':d['signalId'],'recipientControllerId':d['recipientControllerId']});continue
            key=(d['recipientControllerId'],d['signalId'])
            prev=observed.get(key)
            if prev is None or (d['publishedAtMs'],d['sequence'],d['deliveredAtMs'])>(prev['publishedAtMs'],prev['sequence'],prev['deliveredAtMs']):
                observed[key]=d
            trace.append({'kind':'SIGNAL_DELIVERED','atMs':d['deliveredAtMs'],'signalId':d['signalId'],'recipientControllerId':d['recipientControllerId'],'linkId':d['linkId']})
        reasons=[];causal=[]
        if offline(src,at):reasons.append('CONTROLLER_OFFLINE')
        def available(sid):
            s=observed.get((src,sid))
            if not s:return None,'MISSING'
            if at-s['publishedAtMs']>s['ttlMs']:return None,'STALE'
            val=s['value']
            fs=fault_active('STUCK_SIGNAL',at,signalId=sid)
            if fs:val=fs[-1]['forcedValue']
            return val,None
        watchdog=controllers[src].get('watchdogSignalId')
        if watchdog:
            value,problem=available(watchdog)
            if problem or value is not True or at-observed.get((src,watchdog),{}).get('publishedAtMs',-1)>controllers[src]['watchdogMs']:
                reasons.append('WATCHDOG_TIMEOUT');causal.append({'signalId':watchdog,'status':problem or 'NOT_TRUE'})
        for sid in c.get('requiredSignalIds',[]):
            value,problem=available(sid)
            if problem or value is not True:
                reasons.append('STALE_OR_MISSING_PERMISSIVE' if problem else 'PERMISSIVE_FALSE')
                causal.append({'signalId':sid,'status':problem or 'FALSE'})
        all_assertions=list(c.get('requiredAssertionIds',[]))
        # Mandatory global safety constraints cannot be bypassed by omitting an
        # assertion ID from an otherwise reviewed controller command.
        for name,a in sorted(assertions.items()):
            if (a['op']=='MUTEX_ACTUATORS' and aid in a['actuatorIds']) or \
               (a['op']=='WATCHDOG_SAFE_WITHIN_SCANS' and aid==a['actuatorId']):
                if name not in all_assertions:all_assertions.append(name)
        for name in all_assertions:
            a=assertions[name];op=a['op'];ok=True
            if op=='REQUIRE_SIGNAL':
                value,problem=available(a['signalId']);ok=problem is None and value is a['expected']
                if not ok:causal.append({'assertionId':name,'status':problem or 'VALUE_MISMATCH'})
            elif op=='MUTEX_ACTUATORS':
                proposed={**granted,aid:c['value']}
                ok=sum(proposed.get(x) is True for x in a['actuatorIds'])<=1
                if not ok:causal.append({'assertionId':name,'status':'MUTEX_VIOLATION'})
            else:
                target=a['controllerId'];sig=controllers[target]['watchdogSignalId']
                previous=observed.get((target,sig))
                stale=previous is None or at-previous['publishedAtMs']>controllers[target]['watchdogMs'] or previous['value'] is not True
                if stale and aid==a['actuatorId']:
                    ok=c['value'] is actuators[aid]['safeValue']
                    if not ok:causal.append({'assertionId':name,'status':'WATCHDOG_SAFE_REQUIRED'})
            if not ok:reasons.append('ASSERTION_FAILED')
        previous=granted.get(aid)
        if previous is not None and previous!=c['value']:reasons.append('ACTUATOR_CONFLICT')
        # Do not confuse rejected commands with accepted virtual actuator states.
        permitted=not reasons
        if permitted:granted[aid]=c['value']
        entry={'commandId':c['commandId'],'controllerId':src,'actuatorId':aid,'recipeId':c['recipeId'],
               'atMs':at,'requestedValue':c['value'],'grantedVirtual':permitted,
               'reason':sorted(set(reasons)) if reasons else ['VIRTUAL_ONLY'], 'causal':causal}
        output.append(entry);decisions[c['commandId']]=permitted
        assessments.append({'kind':'COMMAND_ASSESSED','atMs':at,'commandId':c['commandId'],
                             'grantedVirtual':permitted,'reason':entry['reason']})
    trace.extend(assessments)
    trace.sort(key=lambda e:(e['atMs'],{'SIGNAL_DROPPED':0,'SIGNAL_RECIPIENT_OFFLINE':1,'SIGNAL_DELIVERED':2,
                            'SIGNAL_DUPLICATE_IGNORED':3,'COMMAND_ASSESSED':4}.get(e['kind'],8),e.get('signalId',''),e.get('commandId',''),e.get('recipientControllerId','')))
    require(len(trace)<=MAX_EVENTS,'U3_EVENT_LIMIT','Causal evidence exceeded bounds')
    # A recipe must have exactly one reviewed command that grants its needed virtual permissive.
    permit={}
    for rid,b in sorted(bind_map.items()):
        relevant=[x for x in output if x['recipeId']==rid and x['actuatorId']==b['actuatorId'] and x['requestedValue']==b['requiredValue']]
        permit[rid]=len(relevant)==1 and relevant[0]['grantedVirtual'] is True
    pending=[d for d in deliveries if d['deliveredAtMs']>end]
    proposal={'schemaVersion':'taaib.u3.proposal.v1','pin':pin,'windowMs':span,
              'commandDecisions':output,'recipePermissives':permit,'eventJournal':trace,
              'pendingDeliveries':[{'signalId':x['signalId'],'recipientControllerId':x['recipientControllerId'],
                   'publishedAtMs':x['publishedAtMs'],'deliveredAtMs':x['deliveredAtMs'],
                   'sequence':x['sequence'],'value':x['value'],'ttlMs':x['ttlMs']} for x in pending],
              'evidence':{'nodeRedOwnsClock':True,'virtualOnly':True,'physicalIOEnabled':False,
                          'productionWrites':0,'boundToApprovedAAS':pin['aasRevision'],
                          'approvedControlHash':portable_digest({k:u[k] for k in ('controllers','links','signals','actuators','assertions','faults','permissiveBindings')}),
                          'unverifiedFunctionalSafetyCertification':True}}
    return {'status':'PROPOSED_ASSURANCE_NOT_COMMITTED','productionWrites':0,'physicalIOEnabled':False,
            'proposal':proposal,'proposalHash':portable_digest(proposal)}
