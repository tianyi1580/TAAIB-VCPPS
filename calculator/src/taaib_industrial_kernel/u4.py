"""CP06 U4 — deterministic, bounded, non-activating industrial model calibration.

All records are scoped, revision-pinned, supplied by an approved *host* historical
window adapter. This kernel has NO database, AAS, PLC, physical-I/O or live writer.
It never promotes a parameter; model cards are candidates with explicit evidence.
"""
from __future__ import annotations
import bisect
import math
from collections import defaultdict
from .contracts import IndustrialError, require, ident, digest, unit_dim, UNITS, KERNEL_VERSION
from .u1 import portable_digest

U4_SCHEMA='taaib.u4.v1'
# Calibration-only UOM extensions, independent of the protected U1 material
# network. Rate, power and dimensionless utilization must not be summed with
# stocks or energy; group utilization is never a material-balance input.
U4_UNITS={**UNITS,'fraction':('ratio','1'),'%':('ratio','0.01'),
 'cycles':('count','1'),'kg/h':('mass_rate','1'),'t/h':('mass_rate','1000'),
 'L/h':('volume_rate','1'),'m3/h':('volume_rate','1000'),
 'pcs/h':('count_rate','1'),'kW':('power','1'),'MW':('power','1000')}
def u4_dimension(unit):
    require(type(unit) is str and unit in U4_UNITS,'U4_UNIT','Known U4 measurement unit required')
    return U4_UNITS[unit][0]

ROLES={'INPUT','PRODUCT','COPRODUCT','BYPRODUCT','RECYCLE','SCRAP','WIP','GROUP_CAPACITY','PROCEDURE','QUALITY'}
QUALITY={'GOOD','SYNTHETIC','BAD','MISSING','MANUAL_OVERRIDE','ALARM'}
SOURCES={'TIMESCALE_WINDOW','APPROVED_PRODUCTION_OBSERVATIONS','APPROVED_QUALITY_OBSERVATIONS','CONTROLLED_SYNTHETIC_FIXTURE'}

def finite(value,name,minimum=None,maximum=None):
    require(type(value) in (int,float) and math.isfinite(value),'U4_NUMBER',f'{name} must be a finite number')
    n=float(value)
    if minimum is not None:require(n>=minimum,'U4_NUMBER',f'{name} below allowed bound')
    if maximum is not None:require(n<=maximum,'U4_NUMBER',f'{name} above allowed bound')
    return n

def timestamp(v,name):
    require(type(v) is int and 0<=v<=2**53-1,'U4_TIMESTAMP',f'Invalid timestamp {name}')
    return v

def sha(x,label):
    require(isinstance(x,str) and len(x)==64 and all(c in '0123456789abcdef' for c in x),'U4_PIN',f'{label} SHA-256 required')
    return x

def _series(rows,name,unit,window,max_rows):
    require(isinstance(rows,list) and len(rows)<=max_rows,'U4_ROWS',f'{name} row cap or shape invalid')
    out=[];prev=-1
    for i,r in enumerate(rows):
        require(isinstance(r,dict),'U4_ROWS','Sample must be object')
        t=timestamp(r.get('timestampMs'),name+' time')
        require(t>prev,'U4_TIME_ORDER','Sample timestamps must be strictly ordered; no duplicates');prev=t
        require(window[0]<=t<=window[1],'U4_WINDOW','Sample timestamp outside trusted query window')
        q=r.get('quality')
        require(q in QUALITY,'U4_QUALITY','Explicit known quality flag required')
        val=r.get('value')
        if q in ('MISSING','BAD','MANUAL_OVERRIDE','ALARM'):
            require(val is None or type(val) in (int,float),'U4_ROWS','Explicitly excluded sample has invalid value')
            if val is not None:finite(val,name+' excluded value')
        else:finite(val,name+' value')
        out.append((t,val,q))
    return out

def _align(modeled,observed,tolerance,excluded):
    o_times=[v[0] for v in observed];used=set();matched=[]
    reason=defaultdict(int)
    for mt,mv,mq in modeled:
        if mq not in ('GOOD','SYNTHETIC'):
            reason['MODELED_'+mq]+=1;continue
        nearest=bisect.bisect_left(o_times,mt)
        candidates=[i for i in (nearest-1,nearest) if 0<=i<len(observed) and i not in used]
        candidates.sort(key=lambda i:(abs(o_times[i]-mt),o_times[i]))
        if not candidates or abs(o_times[candidates[0]]-mt)>tolerance:
            reason['NO_MATCH']+=1;continue
        index=candidates[0];used.add(index)
        ot,ov,oq=observed[index]
        if mt in excluded or ot in excluded:
            reason['DECLARED_EXCLUSION']+=1;continue
        if oq not in ('GOOD','SYNTHETIC'):
            reason['OBSERVED_'+oq]+=1;continue
        matched.append({'timestampMs':mt,'observedTimestampMs':ot,'modeled':mv,'observed':ov,
                        'modeledQuality':mq,'observedQuality':oq,'alignmentLagMs':ot-mt})
    reason['UNMATCHED_OBSERVED']=len(observed)-len(used)
    return matched,dict(sorted(reason.items()))

def _metrics(pts,a,b,train_sigma=None,window=None):
    n=len(pts)
    errors=[a*p['modeled']+b-p['observed'] for p in pts]
    mae=sum(abs(e) for e in errors)/n;rmse=math.sqrt(sum(e*e for e in errors)/n)
    denom=sum(abs(p['observed']) for p in pts)
    ybar=sum(p['observed'] for p in pts)/n
    outside=sum(not(window[0]<=p['modeled']<=window[1]) for p in pts) if window else 0
    answer={'count':n,'mae':mae,'rmse':rmse,'bias':sum(errors)/n,'wape':sum(abs(e) for e in errors)/denom if denom>1e-12 else None,
            'outOfEnvelopeCount':outside,'observedMean':ybar}
    if train_sigma is not None:
        answer['nominal95Coverage']=sum(abs(e)<=1.96*train_sigma for e in errors)/n
    return answer

def _split(pts,split):
    train=[p for p in pts if p['timestampMs']<=split[0]]
    tune=[p for p in pts if split[0]<p['timestampMs']<=split[1]]
    hold=[p for p in pts if p['timestampMs']>split[1]]
    require(len(train)>=8 and len(tune)>=4 and len(hold)>=4,'U4_PARTITIONS','Train/tune/forward holdout insufficient for a calibrated signal')
    require(max(p['timestampMs'] for p in train)<min(p['timestampMs'] for p in tune)<min(p['timestampMs'] for p in hold),
            'U4_LEAKAGE','Partitions must remain chronologically disjoint')
    return train,tune,hold

def _fit(train,bounds):
    mx=sum(p['modeled'] for p in train)/len(train);my=sum(p['observed'] for p in train)/len(train)
    sxx=sum((p['modeled']-mx)**2 for p in train)
    require(sxx>1e-10*max(1,mx*mx)*len(train),'U4_NOT_IDENTIFIABLE','Insufficient modeled variation for two-parameter fit')
    slope=sum((p['modeled']-mx)*(p['observed']-my) for p in train)/sxx
    intercept=my-slope*mx
    require(isinstance(bounds,dict),'U4_BOUNDS','Reviewed slope and intercept bounds required')
    for key,v in [('slope',slope),('intercept',intercept)]:
        bd=bounds.get(key)
        require(isinstance(bd,list) and len(bd)==2,'U4_BOUNDS','Explicit two-sided parameter bounds required')
        low=finite(bd[0],key+' low');high=finite(bd[1],key+' high')
        require(low<=high and low<=v<=high,'U4_PARAMETER_OUT_OF_BOUNDS',f'{key} outside approved bounds')
    residual=[(slope*p['modeled']+intercept-p['observed']) for p in train]
    sigma=math.sqrt(sum(e*e for e in residual)/max(len(train)-2,1))
    # Normal approximation only, clearly qualified. Not a credible prediction
    # interval until independently validated on real holdout observations.
    scale=1.96*sigma
    slope_std=sigma/math.sqrt(sxx)
    intercept_std=sigma*math.sqrt(1/len(train)+mx*mx/sxx)
    interval={'method':'NORMAL_APPROXIMATION_UNCALIBRATED','sigmaTrain':sigma,
              'slopeApprox95':[slope-1.96*slope_std,slope+1.96*slope_std],
              'interceptApprox95':[intercept-1.96*intercept_std,intercept+1.96*intercept_std],
              'nominalHalfWidth':scale}
    return slope,intercept,interval

def _mass_balance(reports,signal_pairs):
    # Only compatible mass dimensions; no summation of mass with energy,
    # volume, counts or derived gross/net measures.
    eligible=[r for r in reports if r['role'] in ('INPUT','PRODUCT','COPRODUCT','BYPRODUCT','SCRAP') and r['dimension']=='mass']
    inputs=[r for r in eligible if r['role']=='INPUT'];outputs=[r for r in eligible if r['role']!='INPUT']
    if not inputs or not outputs:return {'status':'NOT_EVALUABLE','reason':'Requires mass input and product/byproduct stream evidence'}
    # Evaluate only timestamps shared by EVERY mass-channel; omission is explicit.
    dates=None
    for r in eligible:
        valid={p['timestampMs'] for p in signal_pairs[r['signalId']]}
        dates=valid if dates is None else dates & valid
    if not dates:return {'status':'NOT_EVALUABLE','reason':'No common mass-dimension timestamps; no inferred conservation'}
    observed_by_key={s:{p['timestampMs']:p['observedBase'] for p in pts} for s,pts in signal_pairs.items()}
    modeled_by_key={s:{p['timestampMs']:p['modeledBase'] for p in pts} for s,pts in signal_pairs.items()}
    residual_obs=[];residual_model=[]
    for t in sorted(dates):
        oo=sum(observed_by_key[r['signalId']][t] for r in outputs)-sum(observed_by_key[r['signalId']][t] for r in inputs)
        mm=sum(modeled_by_key[r['signalId']][t] for r in outputs)-sum(modeled_by_key[r['signalId']][t] for r in inputs)
        residual_obs.append(oo);residual_model.append(mm)
    return {'status':'DIAGNOSTIC_ONLY','dimension':'mass','baseUnit':'kg','points':len(dates),
        'observedResidualTotal':sum(residual_obs),'modeledResidualTotal':sum(residual_model),
        'meanAbsObservedResidual':sum(map(abs,residual_obs))/len(residual_obs),
        'meanAbsModeledResidual':sum(map(abs,residual_model))/len(residual_model),
        'interpretation':'Unmodeled storage, accumulation, losses and lags may explain residual; not proof of mass conservation'}

def evaluate(request):
    require(isinstance(request,dict),'U4_REQUEST','U4 calibration request required')
    require(request.get('schemaVersion')==U4_SCHEMA,'U4_SCHEMA','Exact U4 schema required')
    require(request.get('kernelVersion') in ('0.6.0','0.7.0') and KERNEL_VERSION in ('0.6.0','0.7.0'),'U4_KERNEL_PIN','U4 requires pinned 0.6.0 kernel')
    scope=request.get('scope')
    require(isinstance(scope,dict),'U4_SCOPE','Scope required')
    ident(scope.get('tenantId'),'tenant');ident(scope.get('vcppsId'),'vCPPS')
    aas=ident(request.get('aasRevision'),'AAS revision')
    config=sha(request.get('configurationHash'),'Configuration');model=sha(request.get('modelHash'),'Model')
    ident(request.get('modelRevision'),'model revision')
    source=request.get('sourceManifest')
    require(isinstance(source,dict) and source.get('type') in SOURCES,'U4_SOURCE','Declared approved historical source type required')
    require(source.get('tenantId')==scope['tenantId'] and source.get('vcppsId')==scope['vcppsId'] and source.get('aasRevision')==aas and source.get('configurationHash')==config,
            'U4_SOURCE_SCOPE','Historical source scope/revision must equal run scope')
    ident(source.get('queryId'),'approved window query id');ident(source.get('sourceRef'),'source reference')
    w0=timestamp(source.get('windowStartMs'),'window start');w1=timestamp(source.get('windowEndMs'),'window end')
    require(w1>w0,'U4_WINDOW','Valid historical window required')
    # Snapshot and source hash are mandatory, but do not independently certify that
    # the source is a live Timescale service; the Startup Dashboard must verify it.
    sha(source.get('sourceContentSha256'),'source content')
    split=request.get('split')
    require(isinstance(split,dict),'U4_SPLIT','Explicit forward-in-time partition boundaries required')
    t_end=timestamp(split.get('trainEndMs'),'train end');v_end=timestamp(split.get('tuneEndMs'),'tune end')
    require(w0<t_end<v_end<w1,'U4_LEAKAGE','Strict train/tune/holdout chronological split required')
    policy=request.get('policy')
    require(isinstance(policy,dict),'U4_POLICY','Reviewed quality and fit policy required')
    tol=finite(policy.get('maxAlignmentLagMs'), 'alignment lag',0,86_400_000)
    mincoverage=finite(policy.get('minAlignmentCoverage'), 'min coverage',0.01,1)
    max_excluded=finite(policy.get('maxExcludedFraction'),'max excluded',0,0.95)
    max_gap=finite(policy.get('maxSampleGapMs'),'max sample gap',1,86_400_000)
    drift_threshold=finite(policy.get('maxDriftBiasDelta'),'max drift bias delta',0)
    signals=request.get('signals')
    require(isinstance(signals,list) and 1<=len(signals)<=32,'U4_SIGNALS','1–32 explicit signal/stream contracts required')
    report=[];paired={};seen=set();any_synthetic=False
    for s in signals:
        require(isinstance(s,dict),'U4_SIGNAL','Signal contract required')
        sid=ident(s.get('signalId'),'signal ID')
        require(sid not in seen,'U4_DUPLICATE_SIGNAL','Duplicate signal');seen.add(sid)
        ident(s.get('aasAssetRef'),'AAS bound asset');ident(s.get('streamId'),'typed stream');ident(s.get('materialId'),'material or product')
        role=s.get('role');require(role in ROLES,'U4_ROLE','Explicit material/asset role required')
        require(type(s.get('unit')) is str and s['unit'] in U4_UNITS,'U4_UNIT','Known U4 measurement unit required')
        unit=s['unit'];dim=u4_dimension(unit);require(s.get('dimension')==dim,'U4_DIMENSION','Unit and dimension mismatch')
        obsunit=s.get('observedUnit');require(type(obsunit) is str and obsunit in U4_UNITS and u4_dimension(obsunit)==dim,'U4_DIMENSION','Observed/modeled dimensions mismatch')
        require(s.get('sourceRef')==source['sourceRef'],'U4_SOURCE_BINDING','Signal must bind to approved source manifest')
        base_factor=float(U4_UNITS[unit][1]);obs_factor=float(U4_UNITS[obsunit][1]);to_model_units=obs_factor/base_factor
        modeled=_series(s.get('modeledSamples'),sid+' modeled',unit,(w0,w1),10000)
        observed=_series(s.get('observedSamples'),sid+' observed',obsunit,(w0,w1),10000)
        exclusion=s.get('declaredExclusions',[])
        require(isinstance(exclusion,list) and len(exclusion)<=1000 and all(type(t) is int and w0<=t<=w1 for t in exclusion),
                'U4_EXCLUSION','Exclusion timestamps must be explicit and bounded')
        require(len(set(exclusion))==len(exclusion),'U4_EXCLUSION','Duplicate exclusions')
        require(len(modeled)>=16 and len(observed)>=16,'U4_SAMPLES','Sufficient source readings required')
        pairs,excluded=_align(modeled,observed,tol,set(exclusion))
        coverage=len(pairs)/max(len(modeled),len(observed),1)
        require(coverage>=mincoverage,'U4_COVERAGE','Insufficient telemetry/source alignment')
        require(1-len(pairs)/max(len(modeled),1)<=max_excluded,'U4_EXCLUSIONS','Excess missing/bad/outlier exclusions')
        for i,p in enumerate(pairs):
            p['observed']=p['observed']*to_model_units
            p['modeledBase']=p['modeled']*base_factor
            p['observedBase']=p['observed']*base_factor
            if i and p['timestampMs']-pairs[i-1]['timestampMs']>max_gap:
                raise IndustrialError('U4_GAP','Unapproved observation gap; cannot silently interpolate across operating windows')
        train,tune,hold=_split(pairs,(t_end,v_end))
        require(len(train)>=8 and len(tune)>=4 and len(hold)>=4,'U4_PARTITIONS','Insufficient independent holdout')
        slope,intercept,uncertainty=_fit(train,s.get('approvedParameterBounds'))
        envelope=(min(p['modeled'] for p in train),max(p['modeled'] for p in train))
        tr=_metrics(train,slope,intercept,uncertainty['sigmaTrain'],envelope)
        tu=_metrics(tune,slope,intercept,uncertainty['sigmaTrain'],envelope)
        ho=_metrics(hold,slope,intercept,uncertainty['sigmaTrain'],envelope)
        max_mae=finite(s.get('approvedMaxHoldoutMae'),'approved holdout MAE',0)
        max_out=finite(s.get('approvedMaxOutOfEnvelopeFraction',0),'out of envelope fraction',0,1)
        all_real=all(p['modeledQuality']=='GOOD' and p['observedQuality']=='GOOD' for p in pairs)
        any_synthetic=any_synthetic or not all_real or source['type']=='CONTROLLED_SYNTHETIC_FIXTURE'
        half=max(1,len(hold)//2)
        bias_early=sum(slope*p['modeled']+intercept-p['observed'] for p in hold[:half])/half
        bias_late=sum(slope*p['modeled']+intercept-p['observed'] for p in hold[half:])/(len(hold)-half)
        drift=abs(bias_late-bias_early)>drift_threshold
        checks={'maeWithinReviewedLimit':ho['mae']<=max_mae,
                'outOfEnvelopeWithinReviewedLimit':ho['outOfEnvelopeCount']/len(hold)<=max_out,
                'driftWithinReviewedLimit':not drift}
        fit_pass=all(checks.values())
        # GOOD flags on user-provided records do not establish provenance. A
        # separate trusted host adapter and approval are still necessary.
        status=('NOT_INDEPENDENTLY_VALIDATED' if not all_real or source['type']=='CONTROLLED_SYNTHETIC_FIXTURE'
            else 'HOLDOUT_PASS_HOST_EVIDENCE_PENDING' if fit_pass else 'HOLDOUT_REJECTED')
        plot=[{'timestampMs':p['timestampMs'],'observed':p['observed'],
               'predicted':slope*p['modeled']+intercept,
               'residual':slope*p['modeled']+intercept-p['observed']} for p in hold]
        if len(plot)>200:plot=plot[::math.ceil(len(plot)/200)]
        report.append({'signalId':sid,'streamId':s['streamId'],'materialId':s['materialId'],
                       'aasAssetRef':s['aasAssetRef'],'role':role,'unit':unit,'dimension':dim,
                       'observedUnit':obsunit,'parameters':{'slope':slope,'intercept':intercept},
                       'train':tr,'tune':tu,'holdout':ho,'uncertainty':uncertainty,
                       'operatingEnvelope':{'modeledMin':envelope[0],'modeledMax':envelope[1]},
                       'dataQuality':{'modeledSamples':len(modeled),'observedSamples':len(observed),
                                      'alignedCount':len(pairs),'alignmentCoverage':coverage,
                                      'excluded':excluded,'explicitExclusions':len(exclusion)},
                       'tests':checks,'drift':{'detected':drift,'earlyHoldoutBias':bias_early,'lateHoldoutBias':bias_late},
                       'holdoutResidualChart':plot,'validation':status,
                       'limitations':['Linear two-parameter local model','Nominal Gaussian uncertainty is uncalibrated',
                                      'Host provenance and authorized promotion not established by kernel']})
        paired[sid]=pairs
    conserved=_mass_balance(report,paired)
    every_fit=all(all(r['tests'].values()) for r in report)
    credible=every_fit and not any_synthetic
    status='REVIEW_ELIGIBLE_HOST_ATTESTATION_REQUIRED' if credible else 'NOT_INDEPENDENTLY_VALIDATED'
    metadata={'scope':scope,'aasRevision':aas,'configurationHash':config,'modelHash':model,'modelRevision':request['modelRevision'],
              'kernelVersion':request['kernelVersion'],'sourceManifestHash':digest(source),'sourceType':source['type'],
              'windowStartMs':w0,'windowEndMs':w1,'trainEndMs':t_end,'tuneEndMs':v_end,
              'holdoutStartExclusiveMs':v_end,'sourceTrust':'HOST_VALIDATION_PENDING'}
    cards={'schemaVersion':U4_SCHEMA,'status':status,'modelCards':report,'crossStreamBalance':conserved,
           'provenance':metadata,'allStreamsPassReviewedHoldout':every_fit,
           'approvalRequired':True,'promotionAuthorized':False,'productionWrites':0,'aasWrites':0,'physicalIOWrites':0,
           'limitations':['Not plant-certified','No unreviewed automatic promotion','Read-only source and results only']}
    cards['modelCardSha256']=portable_digest(cards)
    return cards
