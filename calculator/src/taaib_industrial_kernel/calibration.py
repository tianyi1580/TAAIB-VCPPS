"""U4 constrained linear baseline calibration with chronological independent holdout.
This is a genuine narrowly scoped baseline fitting method, not general industrial model certification.
"""
import math
from .contracts import require, number, ident, digest, IndustrialError

def fit(request):
    datasets=request.get('datasets')
    require(isinstance(datasets,list) and 1<=len(datasets)<=25,'CAL_DATASETS','1-25 signal datasets required')
    reports=[]
    for data in datasets:
        ident(data.get('signalId'),'signalId');rows=data.get('observations')
        require(isinstance(rows,list) and 12<=len(rows)<=100000,'CAL_SAMPLES','At least 12 ordered observations required')
        points=[];last=-1
        for r in rows:
            t=number(r.get('timestampMs'),'timestampMs')
            require(t>last,'CAL_TIME_ORDER','Chronological timestamps must be strictly increasing; no leakage or duplicates');last=t
            x=float(number(r.get('modeled'),'modeled'));y=float(number(r.get('observed'),'observed'))
            require(r.get('quality') in ('GOOD','SYNTHETIC'),'CAL_QUALITY','Unknown/missing data quality cannot be fitted')
            points.append((float(t),x,y,r['quality']))
        n=len(points);training_end=int(n*0.6);holdout_start=int(n*0.8)
        train=points[:training_end];tune=points[training_end:holdout_start];holdout=points[holdout_start:]
        require(len(train)>=6 and len(tune)>=2 and len(holdout)>=3,'CAL_PARTITIONS','Insufficient forward-in-time holdout')
        mx=sum(p[1] for p in train)/len(train);my=sum(p[2] for p in train)/len(train)
        var=sum((p[1]-mx)**2 for p in train)
        require(var>1e-12,'CAL_NOT_IDENTIFIABLE','Modeled variable has insufficient variation')
        slope=sum((p[1]-mx)*(p[2]-my) for p in train)/var
        intercept=my-slope*mx
        bounds=data.get('parameterBounds',{'slope':[0,10],'intercept':[0,1000000]})
        require(isinstance(bounds,dict),'CAL_BOUNDS','Approved parameter bounds required')
        for k,val in [('slope',slope),('intercept',intercept)]:
            b=bounds.get(k)
            require(isinstance(b,list) and len(b)==2 and float(number(b[0],k+' lower'))<=val<=float(number(b[1],k+' upper')),'CAL_PARAMETER_OUT_OF_BOUNDS',f'Fitted {k} violates approved limits')
        def metrics(sample):
            errors=[(slope*x+intercept)-y for _,x,y,_ in sample]
            mae=sum(abs(e) for e in errors)/len(errors)
            rmse=math.sqrt(sum(e*e for e in errors)/len(errors))
            return {'mae':mae,'rmse':rmse,'bias':sum(errors)/len(errors),'count':len(sample)}
        hold=metrics(holdout)
        max_mae=number(data.get('maxHoldoutMae',1000000),'holdout threshold')
        all_real=all(p[3]=='GOOD' for p in points)
        status='VALIDATED_WITHIN_ENVELOPE' if all_real and hold['mae']<=float(max_mae) else 'NOT_INDEPENDENTLY_VALIDATED'
        reports.append({'signalId':data['signalId'],'parameters':{'slope':slope,'intercept':intercept},
               'train':metrics(train),'tune':metrics(tune),'holdout':hold,'validation':status,
               'sourceScope':{'trainEndMs':train[-1][0],'holdoutStartMs':holdout[0][0]},
               'limitations':['Linear relationship only','Operating-envelope review and parameter approval required']})
    return {'status':'CALIBRATION_CANDIDATE_ONLY','modelCards':reports,'calibrationHash':digest(reports),
            'approvalRequired':True,'productionWrites':0}
