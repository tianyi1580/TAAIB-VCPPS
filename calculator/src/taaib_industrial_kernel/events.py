"""U2 deterministic event planning under Node-RED's supplied virtual clock (no internal clock)."""
from .contracts import require, number, validate_pin, ident, IndustrialError, digest
# Higher urgency wins on same timestamp; a frozen precedence policy is required by CP04.
PRIORITY={'STOP':0,'FAULT':0,'RELEASE':1,'RESERVE':2,'PLC':3,'PHASE':4,'FLOW':5}
PHASES=set('READY RESERVED FILL PROCESS HOLD TRANSFER CLEAN CHANGEOVER RELEASE FAULT'.split())
def evaluate(request):
    pin=validate_pin(request.get('pin'))
    start=number(pin['virtualTimeMs'],'start');dt=number(request.get('windowMs'),'windowMs',False)
    require(dt<=86400000,'WINDOW_TOO_LARGE','Event planning window too large')
    events=request.get('events')
    require(isinstance(events,list) and len(events)<=20000,'EVENTS_SIZE','Bounded events list required')
    processed=[];seen=set();resources=set();intervals={}
    for e in events:
        require(isinstance(e,dict),'EVENT_SHAPE','Event object required')
        eid=ident(e.get('eventId'),'eventId');require(eid not in seen,'EVENT_DUPLICATE','Duplicate event ID');seen.add(eid)
        t=number(e.get('atMs'),'atMs')
        require(start<=t<=start+dt,'EVENT_OUTSIDE_SCAN','Event outside Node-RED supplied window')
        kind=e.get('kind');require(kind in PRIORITY,'EVENT_KIND','Unsupported event type')
        if kind=='PHASE':require(e.get('phase') in PHASES,'PHASE_INVALID','Unknown recipe phase')
        if kind in ('RESERVE','RELEASE'):
            r=ident(e.get('resourceId'),'resourceId');resources.add(r)
        processed.append(e)
    processed.sort(key=lambda x:(number(x['atMs'],'atMs'),PRIORITY[x['kind']],x['eventId']))
    # Same timestamp STOP outranks FLOW; resource cannot be double reserved.
    active={};ordered=[]
    for e in processed:
        r=e.get('resourceId')
        if e['kind']=='RESERVE':
            require(r not in active,'RESOURCE_CONFLICT',f'{r} already reserved');active[r]=e['eventId']
        elif e['kind']=='RELEASE':
            require(r in active,'RESOURCE_RELEASE_UNOWNED',f'{r} has no reservation');del active[r]
        ordered.append({'eventId':e['eventId'],'atMs':e['atMs'],'kind':e['kind'],
                        'phase':e.get('phase'),'resourceId':r})
    return {'status':'VIRTUAL_PROPOSAL_ONLY','events':ordered,'heldResources':active,
            'calendarHash':digest(ordered),'authoritativeClock':'NODE_RED','productionWrites':0}
