"""CP04 U2 deterministic industrial hybrid process fixtures (synthetic, not live certification)."""
import copy, unittest, random
from taaib_industrial_kernel import execute,IndustrialError,KERNEL_VERSION
from taaib_industrial_kernel.u1 import portable_digest
from test_u1 import request


def hybrid_fixture():
    r=request();r['pin']['kernelVersion']=KERNEL_VERSION;r['pin']['virtualTimeMs']=1000
    r['windowMs']=1000
    # R1: continuous process, flows during first 500ms; R2: parallel batch
    # filling for 250ms, processing 250ms, then releases a finished lot.
    r['model']['recipes'][1]['mode']='discrete'
    r['u1']['modelApproval']['modelSha256']=portable_digest(r['model'])
    r['operations'][0]['demandUnits']=20
    r['operations'][1]['demandUnits']=5
    resources=[{'resourceId':'mixer','kind':'EXCLUSIVE','capacity':1,'assetId':'mixA'},
               {'resourceId':'press','kind':'EXCLUSIVE','capacity':1,'assetId':'mixB'}]
    procedures=[{'procedureId':'continuous','recipeId':'R1','phases':[
        {'phase':'PROCESS','durationMs':500,'claims':{'mixer':1},'production':'RATE','unitsPerBasis':8},
        {'phase':'CLEAN','durationMs':500,'claims':{'mixer':1},'production':'NONE'}]},
        {'procedureId':'batch','recipeId':'R2','phases':[
          {'phase':'FILL','durationMs':250,'claims':{'press':1},'production':'NONE'},
          {'phase':'PROCESS','durationMs':250,'claims':{'press':1},'production':'BATCH_COMPLETE','batchUnits':2},
          {'phase':'RELEASE','durationMs':500,'claims':{},'production':'NONE'}]}]
    r['u2']={'schemaVersion':'taaib.u2.v1','capacityBasisMs':1000,'resources':resources,'procedures':procedures,
             'snapshot':{'atMs':1000,'procedureStates':{
                 'continuous':{'status':'ACTIVE','phaseIndex':0,'phaseStartedAtMs':1000},
                 'batch':{'status':'ACTIVE','phaseIndex':0,'phaseStartedAtMs':1000}},
                 'reservations':{'mixer':{'continuous':1},'press':{'batch':1}}},
             'approval':{'approved':True,'approvalId':'U2.PLAN','approvedBy':'reviewed-engineer',
                 'capacityBasisMs':1000,'aasRevision':r['pin']['aasRevision'],'configurationHash':r['pin']['configurationHash'],
                 'mode':'ADVANCED_HYBRID','resourcesSha256':portable_digest(resources),
                 'proceduresSha256':portable_digest(procedures)}}
    r['events']=[]
    return r

def run(r):return execute('hybrid',r)
def code(r):
    try:run(r)
    except IndustrialError as e:return e.code
    raise AssertionError('Expected IndustrialError')

class HybridTests(unittest.TestCase):
    def test_hybrid_independent_batch_and_continuous_one_ledger(self):
        r=hybrid_fixture();a=run(r)
        self.assertEqual(a['status'],'PROPOSED_NOT_COMMITTED')
        self.assertEqual(a['productionWrites'],0)
        self.assertEqual(a['proposal']['evidence']['nodeRedOwnsClock'],True)
        self.assertEqual(a['proposal']['evidence']['physicalIOEnabled'],False)
        self.assertEqual(a['proposal']['nextProcedureSnapshot']['procedureStates']['batch']['status'],'DONE')
        self.assertEqual(a['proposal']['nextProcedureSnapshot']['procedureStates']['continuous']['status'],'DONE')
        self.assertGreater(a['subCalculationCount'],1)
        self.assertAlmostEqual(sum(e['quantity'] for e in a['proposal']['ledger']['entries'] if e['kind']=='consume'),600)
        self.assertAlmostEqual(a['proposal']['resourceUse']['G'],6)
        self.assertEqual(len(a['proposal']['subCalculations']),a['subCalculationCount'])
    def test_repeat_digest_and_event_order_independent_of_input_order(self):
        r=hybrid_fixture();r['events']=[{'eventId':'b','kind':'PLC','atMs':1300,'recipeId':'R1','value':False},
                                      {'eventId':'a','kind':'PLC','atMs':1300,'recipeId':'R1','value':True}]
        a=run(r);r['events'].reverse();b=run(r)
        self.assertEqual(a['proposalHash'],b['proposalHash'])
        self.assertEqual([e['eventId'] for e in a['proposal']['eventJournal'] if e['kind']=='PLC'],['a','b'])
    def test_stop_midscan_cuts_flow_at_boundary(self):
        r=hybrid_fixture();r['events']=[{'eventId':'stop','kind':'STOP','procedureId':'continuous','atMs':1250}]
        a=run(r)
        self.assertAlmostEqual(a['proposal']['resourceUse']['G'],4)
        self.assertEqual(a['proposal']['nextProcedureSnapshot']['procedureStates']['continuous']['status'],'STOPPED')
    def test_plc_revocation_midscan_stops_rate(self):
        r=hybrid_fixture();r['events']=[{'eventId':'interlock','kind':'PLC','recipeId':'R1','value':False,'atMs':1200}]
        a=run(r)
        self.assertLess(a['proposal']['resourceUse']['G'],6)
    def test_stop_outweighs_phase_completion_at_tie(self):
        r=hybrid_fixture();r['events']=[{'eventId':'stop','kind':'STOP','procedureId':'continuous','atMs':1500}]
        a=run(r);j=a['proposal']['eventJournal']
        self.assertEqual(next(e for e in j if e['eventId']=='stop')['outcome'],'STOPPED')
        self.assertTrue(any(e['kind']=='PHASE_COMPLETE' and e['outcome']=='IGNORED_STALE_AFTER_STOP' for e in j))
    def test_plc_invalid_type_denied(self):
        r=hybrid_fixture();r['events']=[{'eventId':'test','kind':'PLC','recipeId':'R1','value':'true','atMs':1200}]
        self.assertEqual(code(r),'U2_PLC_EVENT')
    def test_unapproved_procedure_changed(self):
        r=hybrid_fixture();r['u2']['procedures'][0]['phases'][0]['durationMs']=450
        self.assertEqual(code(r),'U2_APPROVAL_HASH')
    def test_unapproved_resources_changed(self):
        r=hybrid_fixture();r['u2']['resources'][0]['capacity']=2
        self.assertEqual(code(r),'U2_EXCLUSIVE_CAP')
    def test_duplicate_event_denied(self):
        r=hybrid_fixture();e={'eventId':'e1','kind':'STOP','procedureId':'continuous','atMs':1100};r['events']=[e,e]
        self.assertEqual(code(r),'U2_EVENT_DUPLICATE')
    def test_unbounded_zero_duration(self):
        r=hybrid_fixture();r['u2']['procedures'][0]['phases'][0]['durationMs']=0
        self.assertEqual(code(r),'NUMBER_INVALID')
    def test_unbound_resource_rejected(self):
        r=hybrid_fixture();r['u2']['resources'][0]['assetId']='phantom'
        self.assertEqual(code(r),'U2_RESOURCE_BINDING')
    def test_owner_missing_initial_reservation(self):
        r=hybrid_fixture();r['u2']['snapshot']['reservations']['mixer'].clear()
        self.assertEqual(code(r),'U2_ACTIVE_CLAIM')
    def test_double_reserve_rejected(self):
        r=hybrid_fixture();r['u2']['snapshot']['reservations']['press']['continuous']=1
        self.assertEqual(code(r),'U2_RESERVATION_CONFLICT')
    def test_second_request_same_input_deterministic_no_writes(self):
        r=hybrid_fixture();a=run(r);b=run(copy.deepcopy(r))
        self.assertEqual(a,b);self.assertTrue(a['proposal']['evidence']['singleLogicalCommitRequired'])
    def test_legacy_rejected(self):
        r=hybrid_fixture();r['pin']['mode']='LEGACY_CYCLIC';self.assertEqual(code(r),'LEGACY_NOT_OFFLOADED')
    def test_stale_aas_denied(self):
        r=hybrid_fixture();r['pin']['aasRevision']='AAS.changed';self.assertEqual(code(r),'AAS_REVISION_STALE')
    def test_large_event_list_bounded(self):
        r=hybrid_fixture();r['events']=[{'eventId':f'event{i}','kind':'PLC','recipeId':'R1','value':i%2==0,'atMs':1000} for i in range(4097)]
        self.assertEqual(code(r),'U2_EVENTS_SIZE')
    def test_capacity_basis_pinned(self):
        r=hybrid_fixture();r['u2']['capacityBasisMs']=500
        self.assertEqual(code(r),'U2_WINDOW')
    def test_cross_resource_conflicting_phase_blocked(self):
        r=hybrid_fixture();r['u2']['procedures'][1]['phases'][1]['claims']={'press':1,'mixer':1}
        r['u2']['approval']['proceduresSha256']=portable_digest(r['u2']['procedures'])
        a=run(r)
        self.assertTrue(any(e['outcome']=='BLOCKED_RESOURCE' for e in a['proposal']['eventJournal']))
        self.assertEqual(a['proposal']['nextProcedureSnapshot']['procedureStates']['batch']['status'],'ACTIVE')
    def test_fault_and_recovery_restart_phase_no_unapproved_flow(self):
        r=hybrid_fixture();r['events']=[{'eventId':'fault','kind':'FAULT','procedureId':'continuous','atMs':1100},
                                      {'eventId':'recover','kind':'RECOVER','procedureId':'continuous','atMs':1600}]
        a=run(r)
        self.assertEqual(a['proposal']['nextProcedureSnapshot']['procedureStates']['continuous']['status'],'ACTIVE')
        self.assertLessEqual(a['proposal']['resourceUse']['G'],6)
    def test_manual_release_wrong_owner_rejected(self):
        r=hybrid_fixture();r['events']=[{'eventId':'bad','kind':'RELEASE','procedureId':'batch','resourceId':'mixer','units':1,'atMs':1100}]
        self.assertEqual(code(r),'U2_RELEASE_OWNER')
    def test_event_outside_window_rejected(self):
        r=hybrid_fixture();r['events']=[{'eventId':'bad','kind':'STOP','procedureId':'batch','atMs':2100}]
        self.assertEqual(code(r),'U2_EVENT_TIME')
    def test_many_small_slices_do_not_double_count_group(self):
        r=hybrid_fixture();r['events']=[{'eventId':f't{i}','kind':'PLC','recipeId':'R1','value':True,'atMs':1000+i*10} for i in range(1,95)]
        a=run(r);self.assertLessEqual(a['proposal']['resourceUse']['G'],10)
    def test_random_fault_time_monotone_production(self):
        totals=[]
        for t in range(1010,1490,30):
            r=hybrid_fixture();r['events']=[{'eventId':'fault','kind':'FAULT','procedureId':'continuous','atMs':t}]
            totals.append(run(r)['proposal']['resourceUse']['G'])
        self.assertEqual(totals,sorted(totals))

if __name__=='__main__':unittest.main()

class ExtendedHybridSafetyTests(unittest.TestCase):
 def test_batch_insufficient_capacity_fails_closed_not_released(self):
  r=hybrid_fixture();r['model']['groups'][0]['capacity']=3
  r['u1']['modelApproval']['modelSha256']=portable_digest(r['model'])
  self.assertEqual(code(r),'U2_BATCH_INCOMPLETE')
 def test_batch_insufficient_second_feed_fails_closed(self):
  r=hybrid_fixture();r['state']['inventory']['B']=82
  self.assertEqual(code(r),'U2_BATCH_INCOMPLETE')
 def test_batch_plc_false_at_completion_holds_without_output(self):
  r=hybrid_fixture()
  r['events']=[{'eventId':'false','kind':'PLC','recipeId':'R2','value':False,'atMs':1499}]
  a=run(r)
  state=a['proposal']['nextProcedureSnapshot']['procedureStates']['batch']
  self.assertEqual(state['status'],'BLOCKED');self.assertEqual(state['blockedReason'],'PLC_PERMISSIVE_FALSE')
  self.assertTrue(any(e['outcome']=='PLC_BLOCKED_BATCH' for e in a['proposal']['eventJournal']))
  self.assertTrue(all(e['recipeId']!='R2' for e in a['proposal']['ledger']['entries']))
 def test_resume_next_node_red_scan_from_final_snapshot(self):
  r=hybrid_fixture();a=run(r)
  again=copy.deepcopy(r)
  again['pin']['step']+=1;again['pin']['virtualTimeMs']+=r['windowMs']
  again['pin']['idempotencyKey']='keyB'
  again['u2']['snapshot']=a['proposal']['nextProcedureSnapshot']
  again['state']['permissives']=a['proposal']['nextProcedureSnapshot']['permissives']
  for account in a['proposal']['ledger']['accounts']:
   again['state']['inventory'][account['accountId']]=account['closing']
   if account['accountId'] in again['state']['outputCapacity']:
    again['state']['outputCapacity'][account['accountId']]-=account['generated']
  b=run(again)
  self.assertEqual(b['proposal']['subCalculations'],[])
  self.assertEqual(b['proposal']['eventJournal'],[])
  self.assertEqual(b['proposal']['nextProcedureSnapshot']['atMs'],3000)
 def test_disallowed_manual_resource_release_while_running(self):
  r=hybrid_fixture();r['events']=[{'eventId':'release','kind':'RELEASE','procedureId':'continuous','resourceId':'mixer','units':1,'atMs':1200}]
  self.assertEqual(code(r),'U2_REQUIRED_CLAIM_RELEASE')
 def test_capacity_basis_must_be_engineering_approved(self):
  r=hybrid_fixture();r['u2']['capacityBasisMs']=1100
  self.assertEqual(code(r),'U2_BASIS_UNAPPROVED')
 def test_too_large_window_rejected(self):
  r=hybrid_fixture();r['windowMs']=3600001;r['u2']['capacityBasisMs']=3600001
  r['u2']['approval']['capacityBasisMs']=3600001
  self.assertEqual(code(r),'U2_SCAN_LIMIT')
 def test_same_step_co_product_cannot_feed_another_recipe(self):
  r=hybrid_fixture();r['state']['inventory']['A']=0
  self.assertEqual(code(r),'U2_BATCH_INCOMPLETE')
 def test_incompatible_ingress_denied_at_exact_binding(self):
  r=hybrid_fixture();r['model']['streams'][0]['unit']='m3'
  r['u1']['modelApproval']['modelSha256']=portable_digest(r['model'])
  self.assertEqual(code(r),'DIMENSION_MISMATCH')

class ReviewedPartialLotTests(unittest.TestCase):
 def test_explicitly_approved_partial_lot_has_trace_and_exact_units(self):
  r=hybrid_fixture();r['model']['groups'][0]['capacity']=3
  r['u1']['modelApproval']['modelSha256']=portable_digest(r['model'])
  r['u2']['procedures'][1]['phases'][1].update(partialLotPolicy='RELEASE_PARTIAL',minimumReleaseUnits=1)
  r['u2']['approval']['proceduresSha256']=portable_digest(r['u2']['procedures'])
  a=run(r);self.assertEqual(a['proposal']['nextProcedureSnapshot']['procedureStates']['batch']['lastPartialRelease']['releasedUnits'],1)
  self.assertIn('PARTIAL_RELEASE',[e['outcome'] for e in a['proposal']['eventJournal']])
 def test_unapproved_partial_minimum_denied(self):
  r=hybrid_fixture();r['u2']['procedures'][1]['phases'][1].update(partialLotPolicy='RELEASE_PARTIAL',minimumReleaseUnits=2.5)
  r['u2']['approval']['proceduresSha256']=portable_digest(r['u2']['procedures'])
  self.assertEqual(code(r),'U2_PARTIAL_MINIMUM')
 def test_batch_default_remains_all_or_nothing(self):
  r=hybrid_fixture();r['model']['groups'][0]['capacity']=3
  r['u1']['modelApproval']['modelSha256']=portable_digest(r['model'])
  self.assertEqual(code(r),'U2_BATCH_INCOMPLETE')
