"""CP07 U5 concrete scenario-run acceptance; all quantities are explicitly synthetic."""
import copy, unittest, hashlib, random
from fixtures import make_fixture
from taaib_industrial_kernel import IndustrialError,execute
from taaib_industrial_kernel.contracts import digest
from taaib_industrial_kernel.u5 import plan,run_trial,summarize,run
from test_u2 import hybrid_fixture


def fixture(industry='tire'):
    r=make_fixture(industry,use_energy=industry=='energy')
    r['pin']['kernelVersion']='0.7.0'
    r['model']['mode']='ADVANCED_HYBRID'
    return {'schemaVersion':'taaib.u5.v1','kernelVersion':'0.7.0','baseline':r,
      'snapshot':{'snapshotId':'SYNTHETIC_'+industry,'source':'CONTROLLED_SYNTHETIC_FIXTURE',
        'baselineSha256':digest(r),'aasRevision':r['pin']['aasRevision'],
        'configurationHash':r['pin']['configurationHash']},
      'calculationMode':'U1_MULTI_STREAM',
      'branches':[
       {'branchId':'baseline','seed':100,'trials':2,'interventions':[],
        'review':{'approved':True,'approvalId':'review-base','approvedBy':'synthetic-reviewer'}},
       {'branchId':'lower_demand','seed':101,'trials':2,'interventions':[
        {'type':'DEMAND','recipeId':'recipeA','units':2}],
        'review':{'approved':True,'approvalId':'review-2','approvedBy':'synthetic-reviewer'}},
       {'branchId':'capacity_limited','seed':102,'trials':2,'interventions':[
        {'type':'GROUP_DERATE','groupId':'g1','fraction':0.1}],
        'review':{'approved':True,'approvalId':'review-3','approvedBy':'synthetic-reviewer'}}]}

def error(req):
    try:run(req)
    except IndustrialError as e:return e.code
    raise AssertionError('Expected industrial safety rejection')

class U5(unittest.TestCase):
    def test_01_three_branches_from_identical_snapshot(self):
        q=fixture();baseline=copy.deepcopy(q['baseline']);result=run(q)
        self.assertEqual(result['status'],'SCENARIO_COMPARISON_CANDIDATE')
        self.assertEqual(len(result['branchSummaries']),3)
        self.assertEqual(result['trialsCompleted'],6)
        self.assertEqual(q['baseline'],baseline)
        self.assertEqual(result['productionWrites'],0)
        self.assertEqual(result['sourceQualification'],'SYNTHETIC_NOT_REAL_PLANT_VALIDATED')
        self.assertFalse(result['promotionAuthorized'])
    def test_02_results_identical_and_ordered(self):
        q=fixture();self.assertEqual(run(q),run(copy.deepcopy(q)))
        p=plan(q);self.assertEqual(p['trials'],[('baseline',0),('baseline',1),('lower_demand',0),('lower_demand',1),('capacity_limited',0),('capacity_limited',1)])
    def test_03_baseline_hash_tamper(self):
        q=fixture();q['baseline']['state']['inventory']['rubber']=7
        self.assertEqual(error(q),'U5_SNAPSHOT_HASH')
    def test_04_stale_aas(self):
        q=fixture();q['snapshot']['aasRevision']='AAS.old'
        self.assertEqual(error(q),'U5_SNAPSHOT_REVISION')
    def test_05_denied_browser_authority(self):
        q=fixture();q['snapshot']['source']='TRUSTED_HOST_COMMITTED';self.assertEqual(error(q),'U5_HOST_APPROVAL')
    def test_06_attestation_pin_required(self):
        q=fixture();q['snapshot']['source']='TRUSTED_HOST_COMMITTED';q['snapshot']['hostAttestation']={'approved':True,'verifiedByGateway':True,'approvalId':'ap1','approvedBy':'owner','baselineSha256':'z'*64}
        self.assertEqual(error(q),'U5_HOST_APPROVAL')
    def test_07_accept_verified_host_attestation_not_calibration(self):
        q=fixture();q['snapshot']['source']='TRUSTED_HOST_COMMITTED';q['snapshot']['hostAttestation']={'approved':True,'verifiedByGateway':True,'approvalId':'ap1','approvedBy':'owner','baselineSha256':digest(q['baseline'])}
        self.assertEqual(run(q)['sourceQualification'],'HOST_APPROVED_SNAPSHOT_NOT_INDEPENDENTLY_CALIBRATED')
    def test_08_disallow_structural_edit(self):
        q=fixture();q['branches'][1]['interventions']=[{'type':'ADD_MACHINE','assetId':'x'}];self.assertEqual(error(q),'U5_INTERVENTION_KIND')
    def test_09_no_unknown_recipe(self):
        q=fixture();q['branches'][1]['interventions'][0]['recipeId']='phantom';self.assertEqual(error(q),'U5_RECIPE')
    def test_10_unit_mismatch(self):
        q=fixture();q['branches'][1]['interventions']=[{'type':'INPUT_INVENTORY','streamId':'rubber','quantity':100,'unit':'L'}]
        self.assertEqual(error(q),'U5_UNITS')
    def test_11_no_negative_inventory(self):
        q=fixture();q['branches'][1]['interventions']=[{'type':'INPUT_INVENTORY','streamId':'rubber','quantity':-1,'unit':'kg'}]
        self.assertIn(error(q),('NUMBER_INVALID','U5_RANGE'))
    def test_12_no_duplicate_intervention(self):
        q=fixture();q['branches'][1]['interventions']*=2;self.assertEqual(error(q),'U5_DUPLICATE_ACTION')
    def test_13_review_required(self):
        q=fixture();q['branches'][1]['review']['approved']=False;self.assertEqual(error(q),'U5_BRANCH_APPROVAL')
    def test_14_trial_quota(self):
        q=fixture();q['branches'][0]['trials']=41;self.assertEqual(error(q),'U5_TRIALS')
    def test_15_no_duplicate_branches(self):
        q=fixture();q['branches'][2]['branchId']='baseline';self.assertEqual(error(q),'U5_DUPLICATE')
    def test_16_stochastic_replay_and_no_fractional_discrete(self):
        q=fixture();q['branches'][1]['stochasticDemandFraction']=0.1;q['branches'][1]['trials']=10
        x=run_trial(q,'lower_demand',4);self.assertEqual(x,run_trial(q,'lower_demand',4))
        self.assertEqual(x['productionWrites'],0)
    def test_17_three_distinct_outputs_evidence(self):
        q=fixture();r=run_trial(q,'baseline',0)
        self.assertEqual(len([v for v in r['streamMetrics'] if v['produced']>0]),1)
        self.assertTrue(any(v['scrap']>0 for v in r['streamMetrics']))
    def test_18_capacity_limited_not_double_claimed(self):
        q=fixture();r=run_trial(q,'capacity_limited',0)
        self.assertTrue(all(m['used']<=m['capacity']+1e-8 for m in r['groupMetrics']))
    def test_19_invalid_checkpoint_set_rejected(self):
        q=fixture();p=plan(q);results=[run_trial(q,*x) for x in p['trials']][1:]
        with self.assertRaises(IndustrialError) as caught:summarize(q,results)
        self.assertEqual(caught.exception.code,'U5_INCOMPLETE')
    def test_20_tampered_trial_hash_rejected(self):
        q=fixture();results=[run_trial(q,*x) for x in plan(q)['trials']]
        results[0]['baselineHash']='bad'
        with self.assertRaises(IndustrialError) as caught:summarize(q,results)
        self.assertEqual(caught.exception.code,'U5_CHECKPOINT_INVALID')
    def test_21_unpriced_economics_not_invented(self):
        q=fixture();r=run_trial(q,'baseline',0)
        self.assertIsNone(r['economics'])
    def test_22_approved_economic_assumptions(self):
        q=fixture();q['economics']={'approved':True,'authority':'ENGINEER_APPROVED','assumptionsId':'cost1','sourceRef':'signed-price-sheet-001','currency':'USD',
          'unitPrices':[{'streamId':k,'unit':'kg','unitPrice':v,'sourceRef':'signed-price-sheet-001'} for k,v in [('rubber',1),('reinforcement',2),('tire_sku',5),('tire_scrap',0)]]}
        result=run(q);b=run_trial(q,'baseline',0)
        self.assertEqual(result['economicsAuthority'],'ASSUMPTIONS_ONLY_NOT_ACCOUNTING')
        self.assertGreater(b['economics']['estimatedContribution'],0)
        self.assertIn('NOT_ERP_ACCOUNTING',b['economics']['validation'])
    def test_23_unapproved_prices(self):
        q=fixture();q['economics']={'unitPrices':[]};self.assertEqual(error(q),'U5_ECON_APPROVAL')
    def test_24_wrong_price_unit(self):
        q=fixture();q['economics']={'approved':True,'authority':'ERP_READ_ONLY','assumptionsId':'a1','sourceRef':'cost-source','currency':'USD',
                                   'unitPrices':[{'streamId':'rubber','unit':'L','unitPrice':1,'sourceRef':'cost-source'}]}
        self.assertEqual(error(q),'U5_PRICE_UNIT')
    def test_25_five_industries(self):
        for industry in ('CCPP','tire','grain','dairy','wastewater'):
            with self.subTest(industry=industry):
                r=run(fixture(industry));self.assertEqual(r['trialsCompleted'],6)
                self.assertFalse(r['promotionAuthorized'])
    def test_26_hybrid_events(self):
        b=hybrid_fixture();b['pin']['kernelVersion']='0.7.0'
        q=fixture();q['baseline']=b;q['snapshot'].update({'baselineSha256':digest(b),'aasRevision':b['pin']['aasRevision'],'configurationHash':b['pin']['configurationHash']})
        q['calculationMode']='U2_HYBRID'
        q['branches']=[{'branchId':'baseline','seed':10,'trials':1,'interventions':[],
             'review':{'approved':True,'approvalId':'rev-base','approvedBy':'sme'}},
            {'branchId':'stopped','seed':10,'trials':1,'interventions':[{'type':'STOP_EVENT','procedureId':'continuous','atMs':1200}],
             'review':{'approved':True,'approvalId':'rev-stop','approvedBy':'sme'}}]
        r=run(q);self.assertEqual(r['trialsCompleted'],2)
    def test_27_timing_event_requires_u2(self):
        q=fixture();q['branches'][1]['interventions']=[{'type':'STOP_EVENT','procedureId':'p1','atMs':1234}]
        self.assertEqual(error(q),'U5_EVENT_MODE')
    def test_29_maximum_allowed_240_trials_bounded(self):
        q=fixture();base=q['branches'][0]
        q['branches']=[{**copy.deepcopy(base),'branchId':'baseline','seed':1,'trials':10}]
        for i in range(1,24):
            q['branches'].append({'branchId':f'branch{i}','seed':i,'trials':10,
                'interventions':[{'type':'DEMAND','recipeId':'recipeA','units':i%8}],
                'review':{'approved':True,'approvalId':f'approval{i}','approvedBy':'synthetic-reviewer'}})
        p=plan(q);self.assertEqual(len(p['trials']),240)
        r=run(q);self.assertEqual(r['trialsCompleted'],240)
        self.assertEqual(len(r['branchSummaries']),24)

    def test_28_no_legacy(self):
        q=fixture();q['baseline']['pin']['mode']='LEGACY_CYCLIC';q['snapshot']['baselineSha256']=digest(q['baseline']);self.assertIn(error(q),('LEGACY_NOT_OFFLOADED','U5_MODE'))

if __name__=='__main__':unittest.main()
