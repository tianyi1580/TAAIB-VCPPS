"""CP12.1 maximalist evidence-backed industrial calculation extensions.

Runs inside the existing Python Industrial Calculator process pool. Contains
no database connection, background plant scheduler, PLC write, AAS mutation,
physical I/O, or authoritative production-state mutation capability.

Five additional bounded, deterministic operations deliberately complement
U1–U5 v0.7 instead of replacing golden-tested legacy calculations.
"""
from __future__ import annotations
from collections import defaultdict
from decimal import Decimal
import hashlib, json, math
from .contracts import IndustrialError, require, validate_pin, digest, ident, unit_dim, base, number

SCHEMA = 'taaib.cp121.v1'
MAX_POINTS = 10000
MAX_EVENTS = 20000
MAX_RULES = 500
MAX_TRIALS = 240

def _req(payload, operation, *, pinned=True):
    require(isinstance(payload, dict) and payload.get('schemaVersion') == SCHEMA,
            'CP121_SCHEMA','Explicit versioned CP12.1 request required')
    require(payload.get('operation') == operation, 'CP121_OPERATION','Wrong operation')
    if pinned:
        pin = validate_pin(payload.get('pin'))
        require(pin['mode']=='ADVANCED_HYBRID','CP121_MODE','Advanced run pin required')
        return pin
    scope=payload.get('scope')
    require(isinstance(scope,dict),'CP121_SCOPE','Trusted scope required')
    ident(scope.get('tenantId'),'tenant');ident(scope.get('vcppsId'),'vcpps')
    ident(payload.get('aasRevision'),'AAS revision')
    return scope

def _finite(v,label,negative=False):
    require(type(v) in (int,float) and math.isfinite(v),'CP121_NUMBER',label+' must be a finite number')
    require(negative or v>=0,'CP121_NEGATIVE','Negative value not allowed: '+label)
    return float(v)

def _bounded(rows,label,limit=MAX_POINTS):
    require(isinstance(rows,list) and len(rows)<=limit,'CP121_BOUNDS',label+' must be a bounded list')
    return rows

def _time(x,label):
    require(type(x) is int and 0<=x<=2**53-1,'CP121_TIME','Invalid '+label)
    return x

def plant_ledger_audit(payload):
    """Validate a complete one-step candidate ledger, without committing it.

    Each declared account carries one UOM. Incoming/outgoing account deltas
    reconcile opening + receipts + production - consumption - dispatch - losses.
    Group reservations are counted once across competing operations.
    """
    pin = _req(payload, 'plant_ledger_audit')
    accounts=_bounded(payload.get('accounts'),'accounts',100000)
    entries=_bounded(payload.get('entries'),'entries',100000)
    limits=_bounded(payload.get('resources'),'resources',25000)
    seen=set();account_by_id={};balances={};effects=defaultdict(lambda:defaultdict(Decimal))
    for a in accounts:
        require(isinstance(a,dict),'CP121_ACCOUNT','Invalid account')
        aid=ident(a.get('id'),'account');require(aid not in account_by_id,'CP121_ACCOUNT','Duplicate account')
        unit=a.get('unit');dimension=unit_dim(unit)
        opening=number(a.get('opening'),'opening')
        account_by_id[aid]=a;balances[aid]={'unit':unit,'dimension':dimension,'opening':opening}
    for e in entries:
        require(isinstance(e,dict),'CP121_ENTRY','Invalid ledger entry')
        eid=ident(e.get('id'),'entry');require(eid not in seen,'CP121_DUPLICATE_EFFECT','Duplicate entry');seen.add(eid)
        aid=e.get('accountId');require(aid in balances,'CP121_ACCOUNT','Unbound account effect')
        require(e.get('unit')==balances[aid]['unit'],'CP121_UNIT','Account unit changed without reviewed conversion')
        kind=e.get('kind');require(kind in {'RECEIPT','GENERATED','CONSUMED','DISPATCH','LOSS'},'CP121_KIND','Undeclared ledger effect')
        amount=number(e.get('quantity'),'quantity')
        effects[aid][kind]+=amount
        ident(e.get('sourceRef'),'effect source')
    computed=[]
    for aid,a in sorted(balances.items()):
        eff=effects[aid]
        closing=a['opening']+eff['RECEIPT']+eff['GENERATED']-eff['CONSUMED']-eff['DISPATCH']-eff['LOSS']
        require(closing>=0,'CP121_NEGATIVE_INVENTORY','Cannot consume or dispatch unavailable material')
        declared=number(account_by_id[aid].get('closing'),'closing')
        require(abs(closing-declared)<=Decimal('0.000001'),'CP121_ACCOUNT_BALANCE','Declared closing amount inconsistent with unique ledger effects')
        computed.append({'accountId':aid,'unit':a['unit'],'dimension':a['dimension'],'opening':float(a['opening']),
                         'closing':float(closing),'effects':{k:float(v) for k,v in sorted(eff.items())}})
    # Account-by-account closing balances do not prove plant-wide conservation.
    # Reconcile internal typed physical transformations separately from the
    # RECEIPT/DISPATCH boundary flows. Energy and count assembly are governed
    # by independent approved energy/BOM contracts.
    physical={dim:{'consumed':Decimal(0),'generated':Decimal(0),'loss':Decimal(0)} for dim in ('mass','volume')}
    for aid,entry in balances.items():
        dim=entry['dimension']
        if dim in physical:
            for kind,key in [('CONSUMED','consumed'),('GENERATED','generated'),('LOSS','loss')]:
                physical[dim][key]+=base(effects[aid][kind],entry['unit'])
    conservation=[]
    for dim,sums in sorted(physical.items()):
        residual=sums['generated']+sums['loss']-sums['consumed']
        require(abs(residual)<=Decimal('0.000001'),'CP121_NETWORK_CONSERVATION',
                'Internal '+dim+' generation/loss must reconcile all input consumption')
        conservation.append({'dimension':dim,'consumedBase':float(sums['consumed']),
                             'generatedBase':float(sums['generated']),
                             'lossBase':float(sums['loss']),'residualBase':float(residual)})
    resource_result=[];resources=set()
    for r in limits:
        require(isinstance(r,dict),'CP121_RESOURCE','Invalid resource')
        rid=ident(r.get('id'),'resource');require(rid not in resources,'CP121_RESOURCE','Duplicate resource');resources.add(rid)
        capacity=number(r.get('availableCapacity'),'availableCapacity')
        claims=_bounded(r.get('claims'),'claims',10000);tot=Decimal(0);keys=set()
        for c in claims:
            key=ident(c.get('claimId'),'claim ID');require(key not in keys,'CP121_DOUBLE_CLAIM','Resource claimed twice')
            keys.add(key);tot+=number(c.get('quantity'),'resource claim')
            ident(c.get('operationId'),'operation')
        require(tot<=capacity,'CP121_CAPACITY','Shared-resource capacity exceeded')
        resource_result.append({'resourceId':rid,'claimed':float(tot),'available':float(capacity)})
    return {'schemaVersion':SCHEMA,'operation':'plant_ledger_audit','pin':pin,'accounts':computed,'resources':resource_result,
            'entryCount':len(seen),'conservation':conservation,'evidenceHash':digest({'accounts':computed,'resources':resource_result,'conservation':conservation,'pin':pin}),
            'productionWrites':0,'physicalWrites':0,'status':'PROPOSAL_VALIDATED_NOT_COMMITTED'}


def lot_genealogy(payload):
    """Propose bounded discrete/continuous lot split/merge and rework genealogy.

    Each event has explicit input and output lot quantities; audit per declared
    dimension to avoid fractional physical mass creation and double consumption.
    """
    pin=_req(payload,'lot_genealogy')
    initial=_bounded(payload.get('openingLots'),'openingLots',10000)
    events=_bounded(payload.get('events'),'events',MAX_EVENTS)
    lots={};parents=defaultdict(set);seen=set();history=[]
    for l in initial:
        ident(l.get('id'),'opening lot');require(l['id'] not in lots,'CP121_LOT','Duplicate opening lot')
        unit=l.get('unit');unit_dim(unit)
        lots[l['id']]={'unit':unit,'balance':number(l.get('quantity'),'opening lot'),'parents':[]}
    previous=-1
    for e in events:
        eid=ident(e.get('id'),'event');require(eid not in seen,'CP121_DUPLICATE_EFFECT','Duplicate event');seen.add(eid)
        seq=_time(e.get('sequence'),'event sequence');require(seq>previous,'CP121_ORDER','Events not strictly ordered');previous=seq
        incoming=_bounded(e.get('inputs'),'lot inputs',1000);outgoing=_bounded(e.get('outputs'),'lot outputs',1000)
        require(len(incoming)+len(outgoing)>0,'CP121_LOT','Empty event')
        in_mass=defaultdict(Decimal);out_mass=defaultdict(Decimal);in_ids=[];seen_event=set()
        for r in incoming:
            lid=ident(r.get('lotId'),'input lot');require(lid in lots,'CP121_LOT','Unknown input lot')
            require(lid not in seen_event,'CP121_DOUBLE_USE','Input lot repeated in event');seen_event.add(lid)
            amount=number(r.get('quantity'),'input quantity');unit=r.get('unit');require(lots[lid]['unit']==unit,'CP121_UNIT','Input lot UOM mismatch')
            require(amount<=lots[lid]['balance'],'CP121_NEGATIVE_INVENTORY','Lot over-consumption')
            in_mass[unit_dim(unit)]+=base(amount,unit);in_ids.append((lid,amount))
        for r in outgoing:
            lid=ident(r.get('lotId'),'output lot');unit=r.get('unit');unit_dim(unit)
            require(lid not in lots and lid not in seen_event,'CP121_LOT','Output lot identity must be new and distinct')
            seen_event.add(lid);amount=number(r.get('quantity'),'output quantity')
            if unit_dim(unit)=='count':require(amount==int(amount),'CP121_FRACTIONAL_ITEM','Cannot produce fractional counted units')
            out_mass[unit_dim(unit)]+=base(amount,unit)
        losses=e.get('losses',{})
        require(isinstance(losses,dict),'CP121_LOSS','Declared typed losses required')
        loss_mass=defaultdict(Decimal)
        for unit,qty in losses.items():loss_mass[unit_dim(unit)]+=base(qty,unit)
        for dim in set(in_mass)|set(out_mass)|set(loss_mass):
            if dim=='count':
                require(e.get('approvedAssemblyId'), 'CP121_BOM','Count conversion requires approved BOM identity')
                ident(e['approvedAssemblyId'],'approved assembly')
            else:
                require(abs(in_mass[dim]-out_mass[dim]-loss_mass[dim])<=Decimal('0.000001'),
                        'CP121_CONSERVATION','Lot transformation does not conserve '+dim)
        for lid,qty in in_ids:lots[lid]['balance']-=qty
        for r in outgoing:
            lid=r['lotId'];lots[lid]={'unit':r['unit'],'balance':number(r['quantity'],'output'), 'parents':[i for i,_ in in_ids]}
            parents[lid].update(i for i,_ in in_ids)
        history.append({'eventId':eid,'sequence':seq,'inputLots':[lid for lid,_ in in_ids],
                        'outputLots':[x['lotId'] for x in outgoing], 'sourceRef':ident(e.get('sourceRef'),'event source')})
    final=[{'lotId':lid,'unit':x['unit'],'quantity':float(x['balance']),'parentLotIds':sorted(parents[lid])} for lid,x in sorted(lots.items())]
    return {'schemaVersion':SCHEMA,'operation':'lot_genealogy','lots':final,'history':history,
            'lineageHash':digest({'lots':final,'history':history,'pin':pin}), 'productionWrites':0,'status':'PROPOSAL_ONLY'}


def temporal_assurance(payload):
    """Evaluate reviewed multi-scan temporal assertions against actual host scans.

    UNKNOWN if the provided scan range does not establish the required deadline.
    Assertions are not physical safety certification.
    """
    pin=_req(payload,'temporal_assurance')
    scans=_bounded(payload.get('scans'),'scans',MAX_EVENTS)
    rules=_bounded(payload.get('rules'),'rules',MAX_RULES)
    require(len(scans)>0,'CP121_SCANS','Host-scoped multi-scan evidence required')
    prev=-1;seq_index={}
    for s in scans:
        _time(s.get('scan'),'scan');require(s['scan']>prev,'CP121_ORDER','Scans must be strictly ordered');prev=s['scan']
        require(s.get('aasRevision')==pin['aasRevision'],'CP121_REVISION','Historical control scan AAS drift')
        require(s.get('configHash')==pin['configurationHash'],'CP121_REVISION','Historical control configuration drift')
        states=s.get('signals');require(isinstance(states,dict) and len(states)<=10000,'CP121_SIGNALS','Bounded signal snapshot required')
        seq_index[s['scan']]=s
    results=[];ids=set()
    for r in rules:
        rid=ident(r.get('id'),'assertion');require(rid not in ids,'CP121_RULE','Duplicate rule');ids.add(rid)
        kind=r.get('kind');require(kind in {'ALWAYS','NEVER_BOTH','WITHIN_N_SCANS','TTL_MAX'},'CP121_RULE','Unsupported declared assurance rule')
        signal=ident(r.get('signal'),'signal')
        witness=[];untested=False
        if kind=='WITHIN_N_SCANS':
            expected=ident(r.get('targetSignal'),'target signal')
            n=r.get('maxScans');require(type(n) is int and 1<=n<=1000,'CP121_RULE','Explicit scan deadline required')
            for scan in scans:
                if scan['signals'].get(signal) is not True:continue
                check=[s for s in scans if scan['scan']<=s['scan']<=scan['scan']+n]
                if scans[-1]['scan']<scan['scan']+n or any(j not in seq_index for j in range(scan['scan'],scan['scan']+n+1)):
                    untested=True;continue
                if any(s['signals'].get(expected) is True for s in check):continue
                witness.append({'scan':scan['scan'],'reason':'NO_SAFE_STATE_BY_DEADLINE','requiredByScan':scan['scan']+n})
        elif kind=='NEVER_BOTH':
            other=ident(r.get('targetSignal'),'exclusive signal')
            for scan in scans:
                if signal not in scan['signals'] or other not in scan['signals']:untested=True
                elif scan['signals'][signal] is True and scan['signals'][other] is True:witness.append({'scan':scan['scan'],'reason':'CONFLICTING_OUTPUTS'})
        elif kind=='ALWAYS':
            for scan in scans:
                if signal not in scan['signals']:untested=True
                elif scan['signals'][signal] is not True:witness.append({'scan':scan['scan'],'reason':'REQUIRED_SIGNAL_FALSE'})
        elif kind=='TTL_MAX':
            ttl=r.get('maxAgeMs');require(type(ttl) is int and ttl>=0,'CP121_RULE','Max age required')
            for scan in scans:
                age=(scan.get('signalAgeMs') or {}).get(signal)
                if age is None:untested=True;continue
                if _finite(age,'signal age')>ttl:witness.append({'scan':scan['scan'],'reason':'STALE_SIGNAL','ageMs':age})
        results.append({'id':rid,'kind':kind,'outcome':'VIOLATION' if witness else 'UNTESTED' if untested else 'NO_VIOLATION_OBSERVED',
                        'witnesses':witness[:100],'evidenceScans':len(scans),'sourceRef':ident(r.get('sourceRef'),'rule source')})
    return {'schemaVersion':SCHEMA,'operation':'temporal_assurance','results':results,
            'evidenceHash':digest({'results':results,'pin':pin}), 'physicalWrites':0,
            'certification':'NOT_A_FUNCTIONAL_SAFETY_CERTIFICATION'}


def _isotonic(values, weights):
    # Pooled-adjacent-violators monotone regression, deterministic and bounded.
    blocks=[]
    for v,w in zip(values,weights):
        blocks.append([v*w,w,1]);
        while len(blocks)>1 and blocks[-2][0]/blocks[-2][1]>blocks[-1][0]/blocks[-1][1]:
            a=blocks.pop();b=blocks[-1];b[0]+=a[0];b[1]+=a[1];b[2]+=a[2]
    return [v for s,w,n in blocks for v in [s/w]*n]

def _percentile(xs,part):
    require(xs,'CP121_DISTRIBUTION','Empty distribution')
    values=sorted(xs);p=(len(values)-1)*part;lo=int(p);hi=min(len(values)-1,lo+1)
    return values[lo]+(values[hi]-values[lo])*(p-lo)

def nonlinear_calibration(payload):
    """Bounded monotone piecewise response fit with forward holdout and envelope.

    Fits approved sensor output as a function of the modeled input. No direct
    parameter activation, no physical safety extrapolation and no hidden curve
    outside approved operating range.
    """
    scope=_req(payload,'nonlinear_calibration',pinned=False)
    samples=_bounded(payload.get('samples'),'samples',MAX_POINTS)
    require(len(samples)>=24,'CP121_CALIBRATION','Minimum 24 samples across train/tune/holdout')
    source=payload.get('sourceManifest')
    require(isinstance(source,dict) and source.get('tenantId')==scope['tenantId'] and source.get('vcppsId')==scope['vcppsId'] and source.get('aasRevision')==payload['aasRevision'],
            'CP121_SOURCE','Independent scoped source required')
    ident(source.get('sourceRef'),'approved observation window')
    quality=source.get('quality');require(quality in ('MEASURED','SYNTHETIC'), 'CP121_SOURCE','Explicit source quality required')
    knot_x=_bounded(payload.get('knots'),'knots',32)
    require(3<=len(knot_x)<=32,'CP121_KNOTS','3-32 reviewed knots required')
    knot_x=[_finite(x,'knot',True) for x in knot_x]
    require(knot_x==sorted(set(knot_x)),'CP121_KNOTS','Strictly ordered unique knots required')
    low=_finite(payload.get('lowerBound'),'parameter minimum',True);high=_finite(payload.get('upperBound'),'parameter maximum',True)
    require(low<high,'CP121_BOUNDS','Valid engineering output bounds required')
    train_end=_time(payload.get('trainEndMs'),'trainEndMs');tune_end=_time(payload.get('tuneEndMs'),'tuneEndMs')
    require(train_end<tune_end,'CP121_SPLIT','Forward partitions required')
    previous=-1;train=[];tune=[];hold=[]
    for r in samples:
        t=_time(r.get('timestampMs'),'sample time');require(t>previous,'CP121_TIME_ORDER','Samples must be ordered');previous=t
        x=_finite(r.get('modeled'),'modeled',True);y=_finite(r.get('observed'),'observed',True)
        require(knot_x[0]<=x<=knot_x[-1],'CP121_ENVELOPE','Sample outside declared calibration range')
        require(r.get('quality') in ('GOOD','SYNTHETIC','BAD','MISSING'),'CP121_QUALITY','Source quality required')
        if r['quality'] in ('BAD','MISSING'):continue
        target=train if t<=train_end else tune if t<=tune_end else hold
        target.append((x,y,t))
    require(len(train)>=12 and len(tune)>=5 and len(hold)>=5,'CP121_SPLIT','Insufficient independent forward partitions')
    # Local interpolation-based fit: each approved knot requires train coverage.
    bins=[[] for _ in knot_x]
    for x,y,_ in train:
        k=min(range(len(knot_x)),key=lambda i:(abs(knot_x[i]-x),i));bins[k].append(y)
    require(all(len(b)>=2 for b in bins),'CP121_UNIDENTIFIABLE','Unobserved knot regime; cannot identify model')
    raw=[sum(v)/len(v) for v in bins]
    fitted=_isotonic(raw,[len(x) for x in bins]) if payload.get('monotone',True) else raw
    require(all(low<=v<=high for v in fitted),'CP121_BOUNDS','Fitted parameter outside engineering bounds')
    def predict(x):
        for i in range(1,len(knot_x)):
            if x<=knot_x[i]:
                a=(x-knot_x[i-1])/(knot_x[i]-knot_x[i-1]);return fitted[i-1]*(1-a)+fitted[i]*a
        return fitted[-1]
    def metrics(rows):
        errors=[predict(x)-y for x,y,_ in rows]
        return {'count':len(errors),'mae':sum(abs(e) for e in errors)/len(errors),
                'rmse':math.sqrt(sum(e*e for e in errors)/len(errors)),
                'bias':sum(errors)/len(errors),'wape':sum(abs(e) for e in errors)/max(1e-12,sum(abs(y) for _,y,_ in rows)),
                'residualP05':_percentile(errors,.05),'residualP95':_percentile(errors,.95)}
    train_metrics=metrics(train);tune_metrics=metrics(tune);hold_metrics=metrics(hold)
    threshold=_finite(payload.get('maxHoldoutMAE'),'maxHoldoutMAE')
    credible=quality=='MEASURED' and hold_metrics['mae']<=threshold
    model={'knots':knot_x,'values':fitted,'method':'BOUNDED_PIECEWISE_LINEAR'+('_ISOTONIC' if payload.get('monotone',True) else ''),
           'sourceRef':source['sourceRef'],'sourceQuality':quality,'scope':scope,'aasRevision':payload['aasRevision'],
           'train':train_metrics,'tune':tune_metrics,'holdout':hold_metrics,
           'credibility':'VALIDATION_CANDIDATE' if credible else 'NOT_INDEPENDENTLY_VALIDATED',
           'caveats':['No parameter activation','Insufficient evidence outside the declared envelope','Residual intervals are empirical, not physical uncertainty']}
    model['modelHash']=digest(model)
    return {'schemaVersion':SCHEMA,'operation':'nonlinear_calibration','modelCard':model,'productionWrites':0,'modelPromotions':0}


def risk_summary(payload):
    """Compute validated scenario outcome distributions, never invented prices."""
    scope=_req(payload,'risk_summary',pinned=False)
    source=payload.get('sourceManifest')
    require(isinstance(source,dict) and source.get('tenantId')==scope['tenantId'] and source.get('vcppsId')==scope['vcppsId'] and source.get('aasRevision')==payload['aasRevision'],'CP121_SCOPE','Scenario evidence source scope mismatch')
    ident(source.get('sourceRef'),'scenario source')
    branches=_bounded(payload.get('branches'),'scenario branches',24)
    require(branches,'CP121_BRANCH','At least one scenario required')
    rows=[];seen=set()
    for b in branches:
        branch=ident(b.get('id'),'branch');require(branch not in seen,'CP121_BRANCH','Duplicate branch');seen.add(branch)
        trials=_bounded(b.get('trials'),'scenario trials',MAX_TRIALS)
        require(2<=len(trials)<=MAX_TRIALS,'CP121_TRIALS','At least two full trial observations required')
        ids=set();values=[]
        for t in trials:
            key=ident(t.get('trialId'),'trial');require(key not in ids,'CP121_TRIALS','Duplicate trial');ids.add(key)
            require(t.get('status')=='COMPLETE','CP121_TRIALS','Only complete isolated trials may be compared')
            values.append(_finite(t.get('value'),'outcome',True))
        threshold=_finite(b.get('riskThreshold'),'risk threshold',True)
        unit=ident(b.get('unit'),'metric unit')
        rows.append({'id':branch,'unit':unit,'trialCount':len(values),'p05':_percentile(values,.05),
                     'p50':_percentile(values,.5),'p95':_percentile(values,.95),
                     'mean':sum(values)/len(values),'probabilityBelowThreshold':sum(v<threshold for v in values)/len(values),
                     'sourceRef':source['sourceRef'],'approvalStatus':'ADVISORY_NOT_APPROVED'})
    return {'schemaVersion':SCHEMA,'operation':'risk_summary','scope':scope,'scenarios':rows,
            'evidenceHash':digest({'scope':scope,'scenarios':rows,'aasRevision':payload['aasRevision']}),
            'productionWrites':0,'erpWrites':0,'physicalWrites':0}

OPERATIONS={'plant_ledger_audit':plant_ledger_audit,'lot_genealogy':lot_genealogy,
            'temporal_assurance':temporal_assurance,'nonlinear_calibration':nonlinear_calibration,'risk_summary':risk_summary}

def execute(payload):
    require(isinstance(payload,dict),'CP121_REQUEST','Request must be object')
    op=payload.get('operation')
    require(op in OPERATIONS,'CP121_OPERATION','Unsupported extension operation')
    return OPERATIONS[op](payload)
