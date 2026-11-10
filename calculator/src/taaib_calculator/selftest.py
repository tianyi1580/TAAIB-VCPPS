"""Bounded deterministic nonlive kernel self-test; no production state or external dependencies."""
from taaib_industrial_kernel import execute, KERNEL_VERSION
from taaib_industrial_kernel.contracts import require, digest
from taaib_industrial_kernel.u1 import portable_digest

def run_selftest():
    pin={'tenantId':'synthetic','vcppsId':'synthetic','runId':'selftest','epoch':'e1',
       'aasRevision':'synthetic-r1','configurationHash':'0'*64,'kernelVersion':KERNEL_VERSION,
       'idempotencyKey':'selftest-001','correlationId':'selftest-001','step':0,
       'virtualTimeMs':1000,'mode':'ADVANCED_HYBRID'}
    model={'schemaVersion':'taaib.network.v1','configurationId':'synthetic-cfg',
       'aasRevision':'synthetic-r1','mode':'ADVANCED_HYBRID',
       'assets':[{'id':'asset1','aasRef':'urn:synthetic:asset1'}],
       'streams':[{'id':f's{i}','materialId':f'm{i}','unit':'kg','dimension':'mass',
          'kind':'input' if i<2 else 'output'} for i in range(4)],
       'groups':[{'groupId':'g1','memberAssetIds':['asset1'],'policy':'parallel','capacity':3,'capacityUnit':'cycles'}],
       'recipes':[{'id':'r1','assetId':'asset1','groupId':'g1','mode':'continuous',
       'inputs':[{'portId':f'i{i}','streamId':f's{i}','unit':'kg','ratio':v,'required':True} for i,v in enumerate([8,2])],
       'outputs':[{'portId':f'o{i}','streamId':f's{i+2}','unit':'kg','ratio':v} for i,v in enumerate([9,1])]}]}
    request={'pin':pin,'model':model,'state':{'inventory':{'s0':48,'s1':12},
         'outputCapacity':{'s2':100,'s3':100}},'operations':[{'recipeId':'r1','demandUnits':2}],
         'windowMs':500}
    r=execute('calculate',request)
    q=r['decisionSummary'][0]['units'];n=len(r['proposal']['ledger']['entries'])
    require(q==2 and n==4 and r['productionWrites']==0,'SELFTEST_FAILED','Unexpected kernel calculation')
    u3={
       'schemaVersion':'taaib.u3.v1','seed':12,
       'controllers':[{'controllerId':'PLC_SYNTH','assetId':'asset1','scanPeriodMs':100,'phaseOffsetMs':0}],
       'links':[], 'signals':[{'signalId':'ready','sourceControllerId':'PLC_SYNTH',
                              'subscriberControllerIds':['PLC_SYNTH'],'valueType':'boolean'}],
       'actuators':[{'actuatorId':'syntheticValve','assetId':'asset1','ownerControllerIds':['PLC_SYNTH'],'safeValue':False}],
       'assertions':[{'assertionId':'readyAssertion','op':'REQUIRE_SIGNAL','signalId':'ready','expected':True}],
       'faults':[], 'permissiveBindings':[{'recipeId':'r1','actuatorId':'syntheticValve','requiredValue':True}],
       'snapshot':{'atMs':1000,'observedSignals':[]}}
    u3['approval']={'approved':True,'approvalId':'SELFTEST-U3','approvedBy':'synthetic-worker',
         'aasRevision':pin['aasRevision'],'configurationHash':pin['configurationHash'],'mode':pin['mode'],
         'networkSha256':portable_digest(model),
         **{field+'Sha256':portable_digest(u3[field]) for field in
         ('controllers','links','signals','actuators','assertions','faults','permissiveBindings')}}
    cr=execute('assurance',{'pin':pin,'model':model,'u3':u3,'windowMs':200,
         'publishedSignals':[{'signalId':'ready','publishedAtMs':1000,'value':True,'sequence':1}],
         'commands':[{'commandId':'synthetic-command','controllerId':'PLC_SYNTH','actuatorId':'syntheticValve',
              'recipeId':'r1','atMs':1100,'priority':1,'value':True,'requiredSignalIds':['ready'],
              'requiredAssertionIds':['readyAssertion']}]})
    require(cr['proposal']['recipePermissives']['r1'] is True and
      cr['productionWrites']==0 and cr['physicalIOEnabled'] is False,
      'U3_SELFTEST_FAILED','U3 virtual assurance kernel self-test failed')

    from taaib_industrial_kernel.u4 import evaluate as u4_evaluate
    # Fully worker-local synthetic holdout; must never claim plant validation.
    import math
    u4source={'type':'CONTROLLED_SYNTHETIC_FIXTURE','tenantId':'T_SYN','vcppsId':'V_SYN',
       'aasRevision':'AAS_SELF','configurationHash':'a'*64,'queryId':'selftest','sourceRef':'syn-fixture',
       'windowStartMs':0,'windowEndMs':21000,'sourceContentSha256':'b'*64}
    u4sig=[]
    for j,role in enumerate(('INPUT','PRODUCT','BYPRODUCT')):
        factor=(100,95,5)[j]
        sampled=[{'timestampMs':i*1000,'value':factor*(1+.02*i),'quality':'SYNTHETIC'} for i in range(1,21)]
        u4sig.append({'signalId':f'cal-{j}','streamId':f'stream-cal-{j}','materialId':f'mat-cal-{j}',
         'aasAssetRef':'urn:synthetic:asset1','role':role,'unit':'kg','observedUnit':'kg',
         'dimension':'mass','sourceRef':'syn-fixture','approvedParameterBounds':{'slope':[0.5,1.5],
         'intercept':[-1,1]},'approvedMaxHoldoutMae':0.01,'approvedMaxOutOfEnvelopeFraction':1.0,
         'modeledSamples':sampled,'observedSamples':sampled})
    u4req={'schemaVersion':'taaib.u4.v1','kernelVersion':KERNEL_VERSION,
      'scope':{'tenantId':'T_SYN','vcppsId':'V_SYN'},'aasRevision':'AAS_SELF',
      'configurationHash':'a'*64,'modelHash':'c'*64,'modelRevision':'REV_SYN',
      'sourceManifest':u4source,'split':{'trainEndMs':9000,'tuneEndMs':13000},
      'policy':{'maxAlignmentLagMs':0,'minAlignmentCoverage':1.0,
        'maxExcludedFraction':0.0,'maxSampleGapMs':1000,'maxDriftBiasDelta':0.1},'signals':u4sig}
    u4result=u4_evaluate(u4req)
    require(u4result['productionWrites']==0 and not u4result['promotionAuthorized'] and
     u4result['status']=='NOT_INDEPENDENTLY_VALIDATED' and len(u4result['modelCards'])==3,
     'U4_SELFTEST_FAILED','Synthetic U4 model-card worker selftest failed')
    from taaib_industrial_kernel.u5 import run as run_u5
    from taaib_industrial_kernel.contracts import digest as u5_hash
    scenario={'schemaVersion':'taaib.u5.v1','kernelVersion':KERNEL_VERSION,
      'baseline':request,'snapshot':{'snapshotId':'SELFTEST-U5','source':'CONTROLLED_SYNTHETIC_FIXTURE',
      'baselineSha256':u5_hash(request),'aasRevision':pin['aasRevision'],
      'configurationHash':pin['configurationHash']},'calculationMode':'U1_MULTI_STREAM',
      'branches':[{'branchId':'baseline','seed':12,'trials':1,'interventions':[],
         'review':{'approved':True,'approvalId':'synthetic-u5-base','approvedBy':'worker-selftest'}},
         {'branchId':'alternative','seed':12,'trials':1,
          'interventions':[{'type':'DEMAND','recipeId':'r1','units':1}],
          'review':{'approved':True,'approvalId':'synthetic-u5-alt','approvedBy':'worker-selftest'}}]}
    candidate=run_u5(scenario)
    require(candidate['status']=='SCENARIO_COMPARISON_CANDIDATE' and candidate['trialsCompleted']==2 and
      candidate['productionWrites']==0 and candidate['promotionAuthorized'] is False,
      'U5_SELFTEST_FAILED','Non-live local scenario worker self-test failed')
    return {'status':'SELF_TEST_PASSED','kernelVersion':KERNEL_VERSION,'schemaVersion':'taaib.network.v1',
       'inputCount':2,'outputCount':2,'acceptedUnits':q,'productionWrites':0,
       'testVectorHash':digest(request),'proposalHash':r['proposalHash'],'u3VirtualAssuranceSelftest':'PASSED','u4SyntheticHoldoutSelftest':'PASSED_NOT_INDEPENDENTLY_VALIDATED',
       'u5SyntheticScenarioSelftest':'PASSED_NOT_REAL_PLANT_VALIDATED'}
