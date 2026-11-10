"""U3 virtual-only assurance; never issues physical I/O commands."""
from .contracts import require, number, validate_pin, ident, digest

def evaluate(request):
    pin=validate_pin(request.get('pin'))
    now=number(pin['virtualTimeMs'],'virtualTimeMs')
    signals=request.get('signals',[]);cmds=request.get('commands',[])
    require(isinstance(signals,list) and len(signals)<=10000 and isinstance(cmds,list) and len(cmds)<=10000,'CONTROL_SIZE','Bounded signal/command arrays required')
    signal_map={}
    for s in signals:
        k=ident(s.get('signalId'),'signalId');require(k not in signal_map,'DUPLICATE_SIGNAL','Duplicate signal')
        stamp=number(s.get('deliveredAtMs'),'deliveredAtMs');ttl=number(s.get('ttlMs'),'ttlMs')
        require(stamp<=now,'SIGNAL_FUTURE','Cannot use a signal before delivery')
        signal_map[k]={'value':s.get('value'),'stale':now-stamp>ttl,'controllerId':ident(s.get('controllerId'),'controllerId')}
    commands=[];actuators={}
    for cmd in sorted(cmds,key=lambda x:(-int(x.get('priority',0)),str(x.get('commandId','')))):
        cid=ident(cmd.get('commandId'),'commandId');target=ident(cmd.get('actuatorId'),'actuatorId')
        require(type(cmd.get('priority',0)) is int and 0<=cmd.get('priority',0)<=100,'COMMAND_PRIORITY','Invalid priority')
        permissives=cmd.get('requiredSignals',[])
        require(isinstance(permissives,list) and len(permissives)<=1000,'PERMISSIVE_SIZE','Invalid permissives')
        failures=[s for s in permissives if s not in signal_map or signal_map[s]['stale'] or signal_map[s]['value'] is not True]
        conflict=target in actuators and actuators[target]!=cmd.get('value')
        granted=not failures and not conflict
        if granted: actuators[target]=cmd.get('value')
        commands.append({'commandId':cid,'actuatorId':target,'grantedVirtual':granted,'reason':
                   'STALE_OR_MISSING_PERMISSIVE' if failures else 'CONFLICTING_ACTUATOR' if conflict else 'VIRTUAL_ONLY',
                   'failedSignals':failures})
    return {'status':'VIRTUAL_ASSURANCE_ONLY','commands':commands,'staleSignalIds':[k for k,v in signal_map.items() if v['stale']],
            'traceHash':digest(commands),'physicalIOEnabled':False,'productionWrites':0}
