"""CP12 stronger OFFLINE evidence for selected CP11 partial cases.
These do not resolve deployed-host evidence or confer plant-safety approval.
"""
import copy, unittest
from test_u1 import request, calculate, model_case, quantities, error_code
from test_u2 import hybrid_fixture, run as hybrid_run, code as hybrid_code
from taaib_industrial_kernel.u1 import portable_digest

class CP12Deepening(unittest.TestCase):
 def test_d05_reviewed_partial_lot_vs_unreviewed_full_batch(self):
  r=hybrid_fixture();p=r['u2']['procedures'][1]['phases'][1];p['batchUnits']=10
  r['u2']['approval']['proceduresSha256']=portable_digest(r['u2']['procedures'])
  self.assertEqual(hybrid_code(r),'U2_BATCH_INCOMPLETE')
  p.update({'partialLotPolicy':'RELEASE_PARTIAL','minimumReleaseUnits':1})
  self.assertEqual(hybrid_code(r),'U2_APPROVAL_HASH')
  r['u2']['approval']['proceduresSha256']=portable_digest(r['u2']['procedures'])
  a=hybrid_run(r)
  self.assertTrue(any(e.get('outcome')=='PARTIAL_RELEASE' for e in a['proposal']['eventJournal']))
  self.assertEqual(a['productionWrites'],0)
 def test_d06_mid_batch_stop_is_monotone_and_replay_identical(self):
  r=hybrid_fixture();r['events']=[{'eventId':'stop','kind':'STOP','procedureId':'batch','atMs':1499}]
  a=hybrid_run(r);b=hybrid_run(copy.deepcopy(r))
  self.assertEqual(a['proposalHash'],b['proposalHash'])
  self.assertEqual(a['proposal']['nextProcedureSnapshot']['procedureStates']['batch']['status'],'STOPPED')
  self.assertFalse(any(e.get('outcome')=='DONE' and e.get('procedureId')=='batch' for e in a['proposal']['eventJournal']))
 def test_d07_serial_all_member_claim_rejected_if_either_conflicts(self):
  r=hybrid_fixture();r['u2']['procedures'][1]['phases'][1]['claims']={'press':1,'mixer':1}
  r['u2']['approval']['proceduresSha256']=portable_digest(r['u2']['procedures'])
  a=hybrid_run(r)
  self.assertTrue(any(e.get('outcome')=='BLOCKED_RESOURCE' for e in a['proposal']['eventJournal']))
  self.assertEqual(a['productionWrites'],0)
 def test_c02_density_change_not_accepted_without_model_reapproval(self):
  r=request();r['model']['streams'][3].update({'dimension':'volume','unit':'L','densityKgPerL':1})
  for recipe in r['model']['recipes']:recipe['outputs'][1]['unit']='L'
  r['u1']['modelApproval']['modelSha256']=portable_digest(r['model'])
  self.assertEqual(calculate(r)['proposal']['evidence']['balances']['mass']['ledgerNet'],0)
  r['model']['streams'][3]['densityKgPerL']=1.1
  self.assertEqual(error_code(r),'MODEL_HASH_MISMATCH')
  r['u1']['modelApproval']['modelSha256']=portable_digest(r['model'])
  self.assertEqual(error_code(r),'MATERIAL_BALANCE')
 def test_c05_zero_opening_material_cannot_reuse_generated_in_same_scan(self):
  r=request();r['state']['inventory']['A']=0;r['state']['inventory']['B']=0
  a=calculate(r);self.assertTrue(all(v==0 for v in quantities(a).values()))
  self.assertFalse(a['proposal']['ledger']['entries'])
 def test_c07_ratio_revision_pinned_to_reviewed_model(self):
  r=request();r['state']['outputCapacity']['D']=20
  first=calculate(r)
  r['model']['recipes'][0]['outputs'][0]['ratio']=90
  r['model']['recipes'][0]['outputs'][1]['ratio']=10
  self.assertEqual(error_code(r),'MODEL_HASH_MISMATCH')
  r['u1']['modelApproval']['modelSha256']=portable_digest(r['model'])
  second=calculate(r)
  self.assertNotEqual(first['proposalHash'],second['proposalHash'])
  self.assertLess(abs(second['proposal']['evidence']['balances']['mass']['ledgerNet']),1e-8)
 def test_h06_cross_procedure_shared_resource_double_booking_fails(self):
  r=hybrid_fixture();r['u2']['snapshot']['reservations']['press']['continuous']=1
  self.assertEqual(hybrid_code(r),'U2_RESERVATION_CONFLICT')
 def test_h07_fault_recovery_is_repeatable_and_no_second_writer(self):
  r=hybrid_fixture();r['events']=[{'eventId':'fault','kind':'FAULT','procedureId':'continuous','atMs':1100},
    {'eventId':'recover','kind':'RECOVER','procedureId':'continuous','atMs':1600}]
  a=hybrid_run(r);b=hybrid_run(copy.deepcopy(r))
  self.assertEqual(a['proposalHash'],b['proposalHash'])
  self.assertEqual(a['productionWrites'],0)
  self.assertEqual(a['proposal']['nextProcedureSnapshot']['procedureStates']['continuous']['status'],'ACTIVE')

if __name__=='__main__':unittest.main()
