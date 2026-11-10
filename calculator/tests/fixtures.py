import copy
from taaib_industrial_kernel import KERNEL_VERSION

def make_fixture(industry='tire',mode='continuous',use_energy=False):
    configs={'CCPP':['fuel','air','exhaust','captured'],
      'tire':['rubber','reinforcement','tire_sku','tire_scrap'],
      'grain':['grain','additive','cereal_sku','byproduct'],
      'dairy':['milk','ingredient','beverage_sku','recoverable'],
      'wastewater':['influent','return_flow','treated_water','sludge_water_equiv'],
      'energy':['gross_energy','aux_energy','net_energy','process_losses']}
    ids=configs[industry]; unit='kWh' if use_energy else ('L' if industry=='wastewater' else 'kg')
    dim={'kg':'mass','L':'volume','kWh':'energy'}[unit]
    streams=[{'id':n,'materialId':n,'unit':unit,'dimension':dim,'kind':('input' if i<2 else 'scrap' if i==3 and industry=='tire' else 'output')} for i,n in enumerate(ids)]
    pin={'tenantId':'tenantA','vcppsId':'vcp01','runId':'r01','epoch':'e01','aasRevision':'AAS.01',
      'configurationHash':'a'*64,'kernelVersion':KERNEL_VERSION,'idempotencyKey':'scan-001',
      'correlationId':'corr-001','step':1,'virtualTimeMs':12000,'mode':'ADVANCED_HYBRID'}
    model={'schemaVersion':'taaib.network.v1','configurationId':'cfg.01','aasRevision':'AAS.01',
           'mode':'ADVANCED_HYBRID','assets':[{'id':'machineA','aasRef':'urn:asset:machineA'}],
           'streams':streams,'groups':[{'groupId':'g1','policy':'parallel','memberAssetIds':['machineA'],
                                        'capacity':8,'capacityUnit':'batch-equivalent'}],
           'recipes':[{'id':'recipeA','assetId':'machineA','groupId':'g1','mode':mode,
                  'inputs':[{'portId':'in1','streamId':ids[0],'unit':unit,'ratio':80,'required':True},
                            {'portId':'in2','streamId':ids[1],'unit':unit,'ratio':20,'required':True}],
                  'outputs':[{'portId':'out1','streamId':ids[2],'unit':unit,'ratio':95},
                             {'portId':'out2','streamId':ids[3],'unit':unit,'ratio':5}]}]}
    state={'inventory':{ids[0]:800,ids[1]:200},'outputCapacity':{ids[2]:10000,ids[3]:10000},
            'groupReserved':{},'groupDerate':{}}
    return {'pin':pin,'model':model,'state':state,'windowMs':1000,
            'operations':[{'recipeId':'recipeA','demandUnits':5,'priority':2}]}
