"""CP07 U5: deterministic, scoped, isolated industrial scenario laboratory.

No live plant writes; every trial independently evaluates the approved U1 or U2
calculator against an immutable snapshot. Financial overlays are non-accounting
assumptions, never invented ERP prices. No Spark is required for any calculation.
"""
from __future__ import annotations
import copy, hashlib, math, random, statistics
from decimal import Decimal
from .contracts import IndustrialError, require, ident, digest, validate_pin, number, unit_dim

SCHEMA='taaib.u5.v1'
MAX_BRANCHES=24
MAX_TRIALS=40
MAX_TOTAL=240
_ALLOWED={'DEMAND','GROUP_DERATE','INPUT_INVENTORY','STOP_EVENT'}

def _num(x, label, low=0, high=10**12):
    v=number(x,label)
    require(low<=v<=high,'U5_RANGE',f'{label} outside reviewed bounds')
    return float(v)

def _ids(req):
    baseline=req.get('baseline')
    require(isinstance(baseline,dict),'U5_BASELINE','Immutable baseline required')
    pin=validate_pin(baseline.get('pin'))
    require(pin['kernelVersion']=='0.7.0','U5_VERSION','U5 requires a 0.7.0 kernel pin')
    require(pin['mode']=='ADVANCED_HYBRID','U5_MODE','Only approved advanced snapshots may be branched')
    model=baseline.get('model')
    require(isinstance(model,dict) and model.get('aasRevision')==pin['aasRevision'],'U5_AAS','Baseline model/AAS revision mismatch')
    require(isinstance(baseline.get('state'),dict),'U5_STATE','Bounded committed state snapshot required')
    baseline_hash=digest(baseline)
    snap=req.get('snapshot')
    require(isinstance(snap,dict),'U5_SNAPSHOT','Host-bound immutable snapshot manifest missing')
    require(snap.get('baselineSha256')==baseline_hash,'U5_SNAPSHOT_HASH','Signed baseline manifest does not match contents')
    require(snap.get('aasRevision')==pin['aasRevision'] and snap.get('configurationHash')==pin['configurationHash'],
            'U5_SNAPSHOT_REVISION','Stale structural/configuration revision')
    ident(snap.get('snapshotId'),'snapshotId')
    source=snap.get('source')
    require(source in ('TRUSTED_HOST_COMMITTED','CONTROLLED_SYNTHETIC_FIXTURE'),'U5_SNAPSHOT_SOURCE','Untrusted snapshot source')
    if source=='TRUSTED_HOST_COMMITTED':
        a=snap.get('hostAttestation') or {}
        require(a.get('approved') is True and a.get('verifiedByGateway') is True,
                'U5_HOST_APPROVAL','Verified trusted gateway approval required; browser assertions insufficient')
        ident(a.get('approvalId'),'host approval ID');ident(a.get('approvedBy'),'host approver')
        require(a.get('baselineSha256')==baseline_hash,'U5_HOST_APPROVAL','Gateway approved a different baseline')
    method=req.get('calculationMode')
    require(method in ('U1_MULTI_STREAM','U2_HYBRID'),'U5_CALCULATION_MODE','Scenario must pin U1 or U2 computation')
    if method=='U2_HYBRID':
        require(isinstance(baseline.get('u2'),dict),'U5_U2_REQUIRED','Approved U2 procedure snapshot required')
    elif 'u1' not in baseline:
        require(model.get('mode')=='ADVANCED_HYBRID','U5_U1_MODEL','Advanced production model required')
    return baseline, pin, snap, baseline_hash

def _intervention(rec, baseline, calculation_mode):
    require(isinstance(rec,dict),'U5_INTERVENTION','Typed intervention object required')
    kind=rec.get('type')
    require(kind in _ALLOWED,'U5_INTERVENTION_KIND','Disallowed intervention or structural edit')
    model=baseline['model']
    if kind=='DEMAND':
        key=ident(rec.get('recipeId'),'recipeId')
        require(key in {o['recipeId'] for o in baseline.get('operations',[])},'U5_RECIPE','Unknown operation')
        _num(rec.get('units'),'demand units',0,1_000_000)
    elif kind=='GROUP_DERATE':
        key=ident(rec.get('groupId'),'groupId')
        require(key in {g.get('groupId') for g in model.get('groups',[])},'U5_GROUP','Unbound physical group')
        _num(rec.get('fraction'),'derate fraction',0,1)
    elif kind=='INPUT_INVENTORY':
        key=ident(rec.get('streamId'),'streamId')
        streams={x.get('id'):x for x in model.get('streams',[])}
        require(key in streams and streams[key]['kind']=='input','U5_FEED','Only existing approved input inventory may change')
        require(key in baseline['state'].get('inventory',{}),'U5_FEED','Input stream not in saved source state')
        _num(rec.get('quantity'),'input inventory',0,10**12)
        require(rec.get('unit')==streams[key]['unit'],'U5_UNITS','Intervention unit must match the approved stream')
    else:
        require(calculation_mode=='U2_HYBRID','U5_EVENT_MODE','STOP_EVENT needs U2 procedure model')
        pid=ident(rec.get('procedureId'),'procedureId')
        require(pid in {p['procedureId'] for p in baseline['u2'].get('procedures',[])},'U5_PROCEDURE','Unknown procedure')
        t=_num(rec.get('atMs'),'event time',0,10**15)
        start=float(baseline['pin']['virtualTimeMs']);end=start+float(baseline['windowMs'])
        require(start<=t<=end,'U5_EVENT_TIME','Event outside immutable snapshot window')

def plan(req):
    require(isinstance(req,dict) and req.get('schemaVersion')==SCHEMA,'U5_SCHEMA','U5 versioned request required')
    require(req.get('kernelVersion')=='0.7.0','U5_VERSION','Versioned kernel mismatch')
    baseline,pin,snap,baseline_hash=_ids(req)
    branches=req.get('branches')
    require(isinstance(branches,list) and 2<=len(branches)<=MAX_BRANCHES,'U5_BRANCH_COUNT','2-24 branches required')
    seen=set(); total=0;keys=set();out=[]
    for b in branches:
        require(isinstance(b,dict),'U5_BRANCH','Branch object required')
        bid=ident(b.get('branchId'),'branchId');require(bid not in seen,'U5_DUPLICATE','Duplicate branch ID');seen.add(bid)
        seed=b.get('seed'); require(type(seed) is int and 0<=seed<=2**31-1,'U5_SEED','Bounded reproducible integer seed required')
        trials=b.get('trials',1);require(type(trials) is int and 1<=trials<=MAX_TRIALS,'U5_TRIALS','1-40 trials per branch')
        total+=trials
        actions=b.get('interventions')
        require(isinstance(actions,list) and len(actions)<=64,'U5_INTERVENTIONS','Bounded interventions array required')
        require(bool(actions) or bid=='baseline','U5_BASELINE_BRANCH','An empty branch must be named baseline')
        seen_targets=set()
        for a in actions:
            _intervention(a,baseline,req['calculationMode'])
            target=(a['type'],a.get('recipeId') or a.get('groupId') or a.get('streamId') or a.get('procedureId'))
            require(target not in seen_targets,'U5_DUPLICATE_ACTION','Contradictory repeated intervention')
            seen_targets.add(target)
        jitter=_num(b.get('stochasticDemandFraction',0),'stochastic demand fraction',0,0.2)
        review=b.get('review') or {}
        require(review.get('approved') is True and bool(review.get('approvalId')) and bool(review.get('approvedBy')),
                'U5_BRANCH_APPROVAL','Every scenario branch requires documented review')
        ident(review['approvalId'],'approvalId');ident(review['approvedBy'],'approvedBy')
        out.append((bid,trials))
    require('baseline' in seen,'U5_BASELINE_BRANCH','Explicit baseline comparator branch required')
    require(total<=MAX_TOTAL,'U5_TOTAL_TRIALS','Maximum 240 trial runs per job')
    eco=req.get('economics')
    if eco is not None:
        require(isinstance(eco,dict),'U5_ECONOMICS','Economic assumptions manifest required')
        require(eco.get('approved') is True and eco.get('authority') in ('ERP_READ_ONLY','ISG_READ_ONLY','ENGINEER_APPROVED'),
                'U5_ECON_APPROVAL','Only approved, independently sourced economics permitted')
        ident(eco.get('assumptionsId'),'assumptions ID');ident(eco.get('sourceRef'),'source reference')
        require(eco.get('currency') in ('USD','EUR','GBP'),'U5_CURRENCY','Explicit supported currency required')
        prices=eco.get('unitPrices')
        require(isinstance(prices,list) and len(prices)<=512,'U5_PRICES','Bounded unit prices array required')
        by_stream={s['id']:s for s in baseline['model']['streams']}
        seen_prices=set()
        for p in prices:
            require(isinstance(p,dict) and p.get('streamId') in by_stream,'U5_PRICE_STREAM','Price must reference actual stream')
            require(p['streamId'] not in seen_prices,'U5_PRICE_DUPLICATE','Duplicate stream rate');seen_prices.add(p['streamId'])
            require(p.get('unit')==by_stream[p['streamId']]['unit'],'U5_PRICE_UNIT','Economic units do not match physical stream')
            _num(p.get('unitPrice'),'approved unitPrice',0,10**9)
            ident(p.get('sourceRef'),'price sourceRef')
    return {'baselineHash':baseline_hash,'pin':pin,'snapshotId':snap['snapshotId'],
            'synthetic':snap['source']=='CONTROLLED_SYNTHETIC_FIXTURE','branches':out,
            'trials':[(bid,i) for bid,n in out for i in range(n)],'economicsHash':digest(eco) if eco else None}

def _branch(req,branch_id):
    return next(b for b in req['branches'] if b['branchId']==branch_id)

def run_trial(req,branch_id,index):
    p=plan(req)
    require((branch_id,index) in p['trials'],'U5_TRIAL_INDEX','Trial not declared in reviewed plan')
    baseline=copy.deepcopy(req['baseline'])
    b=_branch(req,branch_id)
    initial=digest(req['baseline'])
    # All scenario changes are restricted to operational state / demand / nonlive events.
    for action in b['interventions']:
        if action['type']=='DEMAND':
            for op in baseline['operations']:
                if op['recipeId']==action['recipeId']:op['demandUnits']=action['units']
        elif action['type']=='GROUP_DERATE':
            baseline['state'].setdefault('groupDerate',{})[action['groupId']]=action['fraction']
        elif action['type']=='INPUT_INVENTORY':
            baseline['state']['inventory'][action['streamId']]=action['quantity']
        elif action['type']=='STOP_EVENT':
            baseline.setdefault('events',[]).append({'eventId':f'run-{branch_id}-{index}-stop-{action["procedureId"]}',
                         'kind':'STOP','procedureId':action['procedureId'],'atMs':action['atMs']})
    seed_material=f'{b["seed"]}\n{branch_id}\n{index}'.encode('utf-8')
    derived_seed=int.from_bytes(hashlib.sha256(seed_material).digest()[:8],'big') & ((1<<53)-1)
    rg=random.Random(derived_seed)
    perturb=float(b.get('stochasticDemandFraction',0))
    if perturb:
        factor=1+rg.uniform(-perturb,perturb)
        for o in baseline['operations']:
            recipe=next((r for r in baseline['model']['recipes'] if r['id']==o['recipeId']),None)
            demand=float(o['demandUnits'])*factor
            o['demandUnits']=max(0,int(math.floor(demand+1e-12))) if recipe and recipe['mode']=='discrete' else max(0,demand)
    # Keep approved configuration and original AAS binding frozen. Scenario epoch is isolated in evidence only.
    if req['calculationMode']=='U2_HYBRID':
        from .u2 import evaluate
        calculated=evaluate(baseline)
    elif 'u1' in baseline:
        from .u1 import calculate_u1
        calculated=calculate_u1(baseline)
    else:
        from .streams import calculate
        calculated=calculate(baseline)
    require(calculated.get('productionWrites')==0,'U5_LIVE_WRITE','Calculator must never update plant state')
    entries=calculated['proposal']['ledger']['entries']
    metrics={}
    for e in entries:
        if e['kind'] not in ('produce','scrap','recycle','byproduct','consume'):continue
        k=e['streamId'];kind=e['kind'];unit=e['unit'];q=_num(e['quantity'],'output quantity')
        if k not in metrics:metrics[k]={'streamId':k,'unit':unit,'produced':0.,'consumed':0.,'byproduct':0.,'scrap':0.}
        require(metrics[k]['unit']==unit,'U5_UNIT_CONFLICT','Same stream has inconsistent quantity units')
        field='consumed' if kind=='consume' else 'scrap' if kind=='scrap' else 'byproduct' if kind in ('recycle','byproduct') else 'produced'
        metrics[k][field]+=q
    groups={}
    for claim in calculated['proposal'].get('capacity',{}).get('claims',[]):
        gid=claim['resourceId'];used=_num(claim.get('used'), 'group usage');cap=_num(claim.get('available'), 'group capacity')
        groups[gid]={'used':used,'capacity':cap,'utilization':used/cap if cap>0 else None}
    economy=None
    if req.get('economics'):
        econ=req['economics'];unit_prices={p['streamId']:p for p in econ['unitPrices']}
        revenues=0.;costs=0.;unpriced=[]
        for m in metrics.values():
            price=unit_prices.get(m['streamId'])
            if price:
                revenues+=float(price['unitPrice'])*(m['produced']+m['byproduct'])
                costs+=float(price['unitPrice'])*m['consumed']
            else:unpriced.append(m['streamId'])
        economy={'currency':econ['currency'],'estimatedRevenue':round(revenues,8),'estimatedInputCost':round(costs,8),
                 'estimatedContribution':round(revenues-costs,8),'unpricedStreams':sorted(unpriced),
                 'assumptionsId':econ['assumptionsId'],'assumptionsSha256':p['economicsHash'],
                 'validation':'APPROVED_ASSUMPTIONS_ONLY_NOT_ERP_ACCOUNTING'}
    require(digest(req['baseline'])==initial,'U5_BASELINE_MUTATED','Immutable source baseline mutated')
    return {'branchId':branch_id,'trialIndex':index,'seed':derived_seed,
            'baselineHash':p['baselineHash'],'snapshotId':p['snapshotId'],
            'trialHash':digest(baseline),'proposalHash':calculated['proposalHash'],
            'operationStatus':calculated['status'],'streamMetrics':[metrics[k] for k in sorted(metrics)],
            'groupMetrics':[groups[k] | {'groupId':k} for k in sorted(groups)],
            'economics':economy,'decisionSummary':calculated.get('decisionSummary',[]),
            'calculationVersion':'0.7.0','productionWrites':0,'physicalIOEnabled':False}

def summarize(req,results):
    p=plan(req)
    require(len(results)==len(p['trials']),'U5_INCOMPLETE','A scenario may not be compared with missing trials')
    indexed={(r['branchId'],r['trialIndex']):r for r in results}
    require(set(indexed)==set(p['trials']),'U5_CHECKPOINT_SET','Trial checkpoint mismatch')
    for r in results:
        require(r.get('baselineHash')==p['baselineHash'] and r.get('productionWrites')==0 and
                r.get('calculationVersion')=='0.7.0','U5_CHECKPOINT_INVALID','Untrusted result checkpoint')
    summaries=[]
    for bid,_ in p['branches']:
        trials=[indexed[t] for t in p['trials'] if t[0]==bid]
        perstream={}
        for t in trials:
            for m in t['streamMetrics']:
                v=perstream.setdefault(m['streamId'],{'unit':m['unit'],'produced':[], 'consumed':[], 'byproduct':[], 'scrap':[]})
                require(v['unit']==m['unit'],'U5_UNIT_CONFLICT','Cannot aggregate incompatible units')
                for key in ('produced','consumed','byproduct','scrap'):v[key].append(m[key])
        def series(x):
            return {'mean':round(statistics.mean(x),9),'minimum':min(x),'maximum':max(x),
                'populationStdDev':round(statistics.pstdev(x),9),'sampleCount':len(x)}
        streams=[{'streamId':sid,'unit':v['unit'],**{k:series(v[k]) for k in ('produced','consumed','byproduct','scrap')}} for sid,v in sorted(perstream.items())]
        margin=[t['economics']['estimatedContribution'] for t in trials if t['economics']]
        summaries.append({'branchId':bid,'trialCount':len(trials),'streamKpis':streams,
              'estimatedContribution':series(margin) if margin else None,
              'trialEvidenceHashes':[digest(t) for t in trials]})
    baseline=next(s for s in summaries if s['branchId']=='baseline')
    baseline_map={s['streamId']:s for s in baseline['streamKpis']}
    for s in summaries:
        differences=[]
        for metric in s['streamKpis']:
            old=baseline_map.get(metric['streamId'])
            if old:
                differences.append({'streamId':metric['streamId'],'unit':metric['unit'],
                    'deltaProducedMean':round(metric['produced']['mean']-old['produced']['mean'],9),
                    'deltaConsumedMean':round(metric['consumed']['mean']-old['consumed']['mean'],9)})
        s['vsBaseline']=differences
    return {'status':'SCENARIO_COMPARISON_CANDIDATE','schemaVersion':SCHEMA,'kernelVersion':'0.7.0',
      'snapshotId':p['snapshotId'],'baselineHash':p['baselineHash'],
      'branchSummaries':summaries,'trialsCompleted':len(results),
      'scenarioEvidenceHash':digest([indexed[k] for k in p['trials']]),
      'sourceQualification':'SYNTHETIC_NOT_REAL_PLANT_VALIDATED' if p['synthetic'] else 'HOST_APPROVED_SNAPSHOT_NOT_INDEPENDENTLY_CALIBRATED',
      'economicsAuthority':'ASSUMPTIONS_ONLY_NOT_ACCOUNTING',
      'sparkRequired':False,'productionWrites':0,'physicalIOEnabled':False,
      'promotionAuthorized':False,'governedReviewRequired':True}

def run(req):
    p=plan(req)
    return summarize(req,[run_trial(req,*key) for key in p['trials']])
