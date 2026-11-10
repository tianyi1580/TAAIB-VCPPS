"""CP03 independent U1 fixture/negative tests. All plants are synthetic reviewed test examples."""
import copy, unittest, random
from taaib_industrial_kernel import execute, IndustrialError
from taaib_industrial_kernel.contracts import digest

def model_case(mode='continuous', group_cap=10):
    assets=[{'id':'mixA','aasRef':'urn:test:asset:mixA'},{'id':'mixB','aasRef':'urn:test:asset:mixB'}]
    streams=[{'id':k,'materialId':sku,'dimension':'mass','unit':'kg','kind':kind,**({'byproduct':True} if k=='D' else {})}
       for k,sku,kind in [('A','resin','input'),('B','additive','input'),('C','product-C','output'),('D','coproduct-D','output')]]
    def recipe(rid,asset):return {'id':rid,'assetId':asset,'groupId':'G','mode':mode,
        'inputs':[{'portId':'feedA','streamId':'A','unit':'kg','ratio':80,'required':True},
                  {'portId':'feedB','streamId':'B','unit':'kg','ratio':20,'required':True}],
        'outputs':[{'portId':'mainC','streamId':'C','unit':'kg','ratio':95},
                   {'portId':'coD','streamId':'D','unit':'kg','ratio':5}]}
    return {'schemaVersion':'taaib.network.v1','mode':'ADVANCED_HYBRID','aasRevision':'AAS_r1','configurationId':'u1_fixture',
       'assets':assets,'streams':streams,'recipes':[recipe('R1','mixA'),recipe('R2','mixB')],
       'groups':[{'groupId':'G','memberAssetIds':['mixA','mixB'],'policy':'parallel',
           'capacity':group_cap,'capacityUnit':'units'}]}

def request(model=None,policy='FAIR_SHARE',demand=10):
    m=copy.deepcopy(model or model_case())
    pin={'tenantId':'tenantA','vcppsId':'vcppsA','runId':'runA','epoch':'epoch1','step':1,
       'virtualTimeMs':1000,'mode':'ADVANCED_HYBRID','aasRevision':m['aasRevision'],
       'configurationHash':'a'*64,'kernelVersion':'0.3.0','idempotencyKey':'keyA','correlationId':'corrA'}
    return {'pin':pin,'model':m,'windowMs':1000,
       'state':{'inventory':{'A':2000,'B':500,'C':0,'D':0},'outputCapacity':{'C':1500,'D':300},
           'permissives':{'R1':True,'R2':True},'groupReserved':{},'groupDerate':{}},
       'operations':[{'recipeId':'R1','demandUnits':demand,'priority':30,'optionalPortIds':[]},
                     {'recipeId':'R2','demandUnits':demand,'priority':30,'optionalPortIds':[]}],
       'u1':{'schemaVersion':'taaib.u1.v1','allocationPolicy':policy,
             'modelApproval':{'approved':True,'approvalId':'U1-TEST-APP','approvedBy':'test-engineer',
               'mode':'ADVANCED_HYBRID','configurationHash':pin['configurationHash'],
               'aasRevision':pin['aasRevision'],'modelSha256':digest(m)}}}

def calculate(r):return execute('calculate',r)
def quantities(res):return {d['recipeId']:d['units'] for d in res['decisionSummary']}
def error_code(req):
    try: calculate(req)
    except IndustrialError as e:return e.code
    raise AssertionError('Expected IndustrialError')

class U1Tests(unittest.TestCase):
    def test_two_distinct_inputs_and_independent_coproducts(self):
        r=request();ans=calculate(r);self.assertEqual(ans['status'],'PROPOSED_NOT_COMMITTED')
        self.assertEqual(quantities(ans),{'R1':5,'R2':5})
        entries=ans['proposal']['ledger']['entries'];self.assertEqual(len(entries),8)
        self.assertEqual(sum(e['quantity'] for e in entries if e['kind']=='byproduct'),50)
        self.assertEqual({e['skuId'] for e in entries if e['kind'] in ('produce','byproduct')},{'product-C','coproduct-D'})
        self.assertEqual(ans['proposal']['capacity']['claims'][0]['used'],10)
        self.assertEqual(ans['productionWrites'],0)
    def test_one_required_feed_absent_blocks_both(self):
        r=request();r['state']['inventory'].pop('B');ans=calculate(r)
        self.assertEqual(quantities(ans),{'R1':0,'R2':0});self.assertEqual(ans['proposal']['ledger']['entries'],[])
    def test_sink_headroom_limits_operations(self):
        r=request();r['state']['outputCapacity']['D']=20
        a=calculate(r);self.assertAlmostEqual(sum(quantities(a).values()),4)
    def test_group_derate_and_prebooked_capacity(self):
        r=request();r['state']['groupDerate']['G']=0.8;r['state']['groupReserved']['G']=2
        a=calculate(r);self.assertAlmostEqual(sum(quantities(a).values()),6)
        self.assertAlmostEqual(a['proposal']['capacity']['claims'][0]['available'],6)
    def test_priority_tier_stable(self):
        r=request(policy='PRIORITY');r['operations'][1]['priority']=80
        self.assertEqual(quantities(calculate(r)),{'R2':10,'R1':0})
    def test_fair_share_independent_of_operation_order(self):
        r=request();before=calculate(r)['proposal'];r['operations'].reverse();after=calculate(r)['proposal']
        self.assertEqual(before,after)
    def test_legacy_group_requires_original_host_batch_gate(self):
        r=request();r['model']['groups'][0]['policy']='legacy-batch';r['model']['groups'][0]['batchSize']=3
        r['u1']['modelApproval']['modelSha256']=digest(r['model'])
        self.assertEqual(error_code(r),'GROUP_POLICY_UNAPPROVED')
    def test_out_of_group_asset_rejected(self):
        r=request();r['model']['groups'][0]['memberAssetIds']=['mixA'];r['u1']['modelApproval']['modelSha256']=digest(r['model'])
        self.assertEqual(error_code(r),'GROUP_MEMBERSHIP')
    def test_unreviewed_model_rejected(self):
        r=request();r['u1']['modelApproval']['approved']=False
        self.assertEqual(error_code(r),'MODEL_NOT_APPROVED')
    def test_model_tampering_rejected(self):
        r=request();r['model']['recipes'][0]['inputs'][0]['ratio']=999
        self.assertEqual(error_code(r),'MODEL_HASH_MISMATCH')
    def test_stale_aas_revision_rejected(self):
        r=request();r['model']['aasRevision']='AAS_r2'
        self.assertEqual(error_code(r),'AAS_REVISION_STALE')
    def test_legacy_strategy_pin_rejected(self):
        r=request();r['pin']['mode']='LEGACY_CYCLIC'
        self.assertEqual(error_code(r),'LEGACY_NOT_OFFLOADED')
    def test_missing_plc_permissive_fail_closed(self):
        r=request();r['state']['permissives'].pop('R1');self.assertEqual(error_code(r),'PERMISSIVE_UNVERIFIED')
    def test_plc_denial_blocks_only_affected_recipe(self):
        r=request();r['state']['permissives']['R1']=False
        self.assertEqual(quantities(calculate(r)),{'R1':0,'R2':10})
    def test_extra_output_incompatible_dimension_rejected(self):
        r=request();r['model']['streams'][3]['unit']='L';r['model']['streams'][3]['dimension']='volume';r['model']['recipes'][0]['outputs'][1]['unit']='L';r['model']['recipes'][1]['outputs'][1]['unit']='L'
        r['u1']['modelApproval']['modelSha256']=digest(r['model'])
        self.assertEqual(error_code(r),'MATERIAL_BALANCE')
    def test_reviewed_density_converts_volume_to_mass(self):
        r=request();s=r['model']['streams'][3];s.update({'unit':'L','dimension':'volume','densityKgPerL':1})
        for recipe in r['model']['recipes']:recipe['outputs'][1]['unit']='L'
        r['u1']['modelApproval']['modelSha256']=digest(r['model'])
        a=calculate(r);self.assertEqual(len(a['proposal']['ledger']['entries']),8)
        self.assertEqual(a['proposal']['evidence']['balances']['mass']['ledgerNet'],0)
    def test_unreviewed_assembly_count_rejected(self):
        r=request();r['model']['streams']=[{'id':'A','materialId':'component','unit':'pcs','dimension':'count','kind':'input'},
              {'id':'B','materialId':'kit','unit':'pcs','dimension':'count','kind':'output'}]
        for re in r['model']['recipes']:
            re['mode']='discrete';re['inputs']=[{'portId':'in','streamId':'A','unit':'pcs','ratio':2,'required':True}]
            re['outputs']=[{'portId':'out','streamId':'B','unit':'pcs','ratio':1}]
        r['state']['inventory']={'A':100};r['state']['outputCapacity']={'B':100}
        r['u1']['modelApproval']['modelSha256']=digest(r['model'])
        self.assertEqual(error_code(r),'MATERIAL_BALANCE')
    def test_reviewed_bom_assembly_accepted(self):
        r=request();r['model']['streams']=[{'id':'A','materialId':'component','unit':'pcs','dimension':'count','kind':'input'},
              {'id':'B','materialId':'kit','unit':'pcs','dimension':'count','kind':'output'}]
        for re in r['model']['recipes']:
            re['mode']='discrete';re['inputs']=[{'portId':'in','streamId':'A','unit':'pcs','ratio':2,'required':True}]
            re['outputs']=[{'portId':'out','streamId':'B','unit':'pcs','ratio':1}]
            re['transformation']={'kind':'APPROVED_BOM_COUNT','reviewed':True,'approvalId':'BOM-123','approvedBy':'engineer-1'}
        r['state']['inventory']={'A':100};r['state']['outputCapacity']={'B':100}
        r['u1']['modelApproval']['modelSha256']=digest(r['model'])
        result=calculate(r);self.assertEqual(sum(quantities(result).values()),10)
        self.assertTrue(result['proposal']['evidence']['reviewedNonadditiveBom'])
    def test_discrete_fairshare_no_fractional_items(self):
        r=request(model=model_case(mode='discrete',group_cap=5))
        a=calculate(r);self.assertEqual(quantities(a),{'R1':2,'R2':2})
        self.assertEqual(a['proposal']['capacity']['claims'][0]['used'],4)
    def test_overbooked_existing_group_rejected(self):
        r=request();r['state']['groupReserved']['G']=11
        self.assertEqual(error_code(r),'RESERVATION_EXCEEDED')
    def test_broken_chemistry_rejected_even_when_supply_abundant(self):
        r=request();r['model']['recipes'][0]['outputs'][0]['ratio']=100
        r['u1']['modelApproval']['modelSha256']=digest(r['model'])
        self.assertEqual(error_code(r),'MATERIAL_BALANCE')
    def test_zero_time_loop_prevented_by_opening_inventory(self):
        r=request();r['state']['inventory']['A']=0;r['state']['inventory']['B']=0
        self.assertEqual(sum(quantities(calculate(r)).values()),0)
    def test_optional_port_requires_selection_and_balanced_output(self):
        r=request();rec=r['model']['recipes'][0]
        rec['inputs'].append({'portId':'optional','streamId':'A','unit':'kg','ratio':10,'required':False})
        r['u1']['modelApproval']['modelSha256']=digest(r['model'])
        # approved missing optional feed is legitimate; activating it without matching
        # recipe output would break material conservation and must reject.
        self.assertEqual(quantities(calculate(r))['R1'],5)
        r['operations'][0]['optionalPortIds']=['optional']
        self.assertEqual(error_code(r),'MATERIAL_BALANCE')
    def test_many_property_bounded_material_and_group(self):
        for i in range(150):
            rng=random.Random(i);cap=rng.randrange(1,80)
            r=request(model=model_case(group_cap=cap),demand=rng.randrange(1,70))
            r['state']['inventory']['A']=rng.randrange(0,10000)
            r['state']['inventory']['B']=rng.randrange(0,3000)
            r['state']['outputCapacity']['C']=rng.randrange(0,10000)
            r['state']['outputCapacity']['D']=rng.randrange(0,1000)
            a=calculate(r);v=sum(quantities(a).values())
            self.assertLessEqual(v,cap+1e-6)
            self.assertLessEqual(v*80,r['state']['inventory']['A']+1e-6)
            self.assertLessEqual(v*20,r['state']['inventory']['B']+1e-6)
            self.assertLessEqual(v*95,r['state']['outputCapacity']['C']+1e-6)
            self.assertLessEqual(v*5,r['state']['outputCapacity']['D']+1e-6)
    def test_five_synthetic_industries_joint_inputs_and_distinct_outputs(self):
        import json,pathlib
        fixtures=json.loads((pathlib.Path(__file__).resolve().parents[2]/'fixtures/u1-five-industry-synthetic.json').read_text())
        self.assertEqual(len(fixtures),5)
        for entry in fixtures:
            with self.subTest(industry=entry['industry']):
                request_data=entry['request'];res=calculate(request_data)
                self.assertEqual(res['productionWrites'],0)
                self.assertEqual(res['status'],'PROPOSED_NOT_COMMITTED')
                self.assertEqual(len(res['proposal']['capacity']['claims']),1)
                self.assertTrue(all(d['status']=='READY_PROPOSAL_ONLY' for d in res['decisionSummary']))
                self.assertEqual(len({e['skuId'] for e in res['proposal']['ledger']['entries'] if e['kind']!='consume'}),2)
                self.assertTrue(entry['source'].startswith('SYNTHETIC'))

    def test_10k_stream_unused_plant_partition(self):
        r=request()
        for i in range(10000):
            r['model']['streams'].append({'id':'idle'+str(i),'materialId':'idle'+str(i),'kind':'wip','unit':'kg','dimension':'mass'})
        r['u1']['modelApproval']['modelSha256']=digest(r['model'])
        self.assertEqual(sum(quantities(calculate(r)).values()),10)

if __name__=='__main__':unittest.main()
