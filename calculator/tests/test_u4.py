import copy,math,unittest
from taaib_industrial_kernel.u4 import evaluate
from taaib_industrial_kernel.contracts import IndustrialError,digest

def fixture(*,synthetic=False):
 scope={'tenantId':'T_TEST','vcppsId':'V_TEST'};hashval='a'*64
 source={'type':'CONTROLLED_SYNTHETIC_FIXTURE' if synthetic else 'TIMESCALE_WINDOW',
         **scope,'aasRevision':'AAS-R6','configurationHash':hashval,'queryId':'window-01',
         'sourceRef':'source-v6','windowStartMs':0,'windowEndMs':21000,'sourceContentSha256':'b'*64}
 signals=[]
 for j,(role,portion) in enumerate([('INPUT',100),('PRODUCT',95),('BYPRODUCT',5)]):
  modeled=[];observed=[]
  for t in range(1,21):
   # Genuine modeled variation; 100 = 95+5 exactly per timestamp.
   value=portion*(1+.02*t)
   modeled.append({'timestampMs':t*1000,'value':value,'quality':'GOOD'})
   observed.append({'timestampMs':t*1000,'value':value+0.08*math.sin(t*1.33),
                    'quality':'SYNTHETIC' if synthetic else 'GOOD'})
  signals.append({'signalId':f'signal-{j}','streamId':f'stream-{j}',
   'materialId':f'mat-{j}','aasAssetRef':f'urn:aas:asset-{j}',
   'role':role,'unit':'kg','observedUnit':'kg','dimension':'mass','sourceRef':'source-v6',
   'approvedParameterBounds':{'slope':[0.5,1.5],'intercept':[-2,2]},
   'approvedMaxHoldoutMae':0.2,'approvedMaxOutOfEnvelopeFraction':1,
   'modeledSamples':modeled,'observedSamples':observed})
 return {'schemaVersion':'taaib.u4.v1','kernelVersion':'0.6.0','scope':scope,
   'aasRevision':'AAS-R6','configurationHash':hashval,'modelHash':'c'*64,
   'modelRevision':'MODEL-R6','sourceManifest':source,
   'split':{'trainEndMs':9000,'tuneEndMs':13000},
   'policy':{'maxAlignmentLagMs':100,'minAlignmentCoverage':.8,'maxExcludedFraction':.25,
             'maxSampleGapMs':2000,'maxDriftBiasDelta':0.5},'signals':signals}

class U4(unittest.TestCase):
 def assertReject(self,mutator,code):
  f=fixture();mutator(f)
  with self.assertRaises(IndustrialError) as cm:evaluate(f)
  self.assertEqual(cm.exception.code,code)
 def test_multistream_holdout(self):
  result=evaluate(fixture());self.assertEqual(result['status'],'REVIEW_ELIGIBLE_HOST_ATTESTATION_REQUIRED')
  self.assertTrue(result['allStreamsPassReviewedHoldout'])
  self.assertEqual(result['crossStreamBalance']['status'],'DIAGNOSTIC_ONLY')
  self.assertEqual(len(result['modelCards']),3)
  self.assertEqual([x['role'] for x in result['modelCards']],['INPUT','PRODUCT','BYPRODUCT'])
  self.assertEqual(result['productionWrites'],0);self.assertFalse(result['promotionAuthorized'])
  self.assertEqual([x['holdout']['count'] for x in result['modelCards']],[7]*3)
 def test_repeatable_proposal_hash(self):self.assertEqual(evaluate(fixture())['modelCardSha256'],evaluate(fixture())['modelCardSha256'])
 def test_synthetic_no_claim_of_validation(self):
  r=evaluate(fixture(synthetic=True));self.assertEqual(r['status'],'NOT_INDEPENDENTLY_VALIDATED')
  self.assertTrue(all(x['validation']=='NOT_INDEPENDENTLY_VALIDATED' for x in r['modelCards']))
 def test_wrong_tenant(self):self.assertReject(lambda f:f['sourceManifest'].update(tenantId='another'),'U4_SOURCE_SCOPE')
 def test_wrong_aas(self):self.assertReject(lambda f:f['sourceManifest'].update(aasRevision='other'),'U4_SOURCE_SCOPE')
 def test_unpinned_kernel(self):self.assertReject(lambda f:f.update(kernelVersion='0.5.0'),'U4_KERNEL_PIN')
 def test_stale_window(self):self.assertReject(lambda f:f['signals'][0]['observedSamples'][-1].update(timestampMs=25000),'U4_WINDOW')
 def test_duplicate_time(self):self.assertReject(lambda f:f['signals'][0]['observedSamples'][1].update(timestampMs=1000),'U4_TIME_ORDER')
 def test_future_leakage(self):self.assertReject(lambda f:f['split'].update(trainEndMs=15000,tuneEndMs=14000),'U4_LEAKAGE')
 def test_unit_rejection(self):self.assertReject(lambda f:f['signals'][0].update(observedUnit='kWh'),'U4_DIMENSION')
 def test_nonfinite(self):self.assertReject(lambda f:f['signals'][0]['observedSamples'][0].update(value=float('nan')),'U4_NUMBER')
 def test_unreviewed_bounds(self):self.assertReject(lambda f:f['signals'][0].update(approvedParameterBounds={}),'U4_BOUNDS')
 def test_nonidentifiable(self):
  def mut(f):
   for r in f['signals'][0]['modeledSamples']:r['value']=123
  self.assertReject(mut,'U4_NOT_IDENTIFIABLE')
 def test_wrong_fit_bounds(self):self.assertReject(lambda f:f['signals'][0].update(approvedParameterBounds={'slope':[2,3],'intercept':[-2,2]}),'U4_PARAMETER_OUT_OF_BOUNDS')
 def test_missing_critical_output_cannot_mask(self):
  f=fixture();f['signals'][2]['observedSamples'][-1]['value']+=50
  r=evaluate(f)
  self.assertFalse(r['allStreamsPassReviewedHoldout']);self.assertEqual(r['status'],'NOT_INDEPENDENTLY_VALIDATED')
  self.assertFalse(r['modelCards'][2]['tests']['maeWithinReviewedLimit'])
 def test_quality_exclusion(self):
  f=fixture();f['signals'][1]['observedSamples'][15].update(value=None,quality='MISSING')
  r=evaluate(f);q=r['modelCards'][1]['dataQuality']
  self.assertEqual(q['excluded']['OBSERVED_MISSING'],1);self.assertEqual(q['alignedCount'],19)
 def test_explicit_exclusion(self):
  f=fixture();f['signals'][0]['declaredExclusions']=[17000]
  r=evaluate(f);self.assertEqual(r['modelCards'][0]['dataQuality']['excluded']['DECLARED_EXCLUSION'],1)
 def test_unapproved_gap(self):
  f=fixture();f['signals'][0]['declaredExclusions']=[17000]
  f['policy']['maxSampleGapMs']=1500
  with self.assertRaises(IndustrialError) as e:evaluate(f)
  self.assertEqual(e.exception.code,'U4_GAP')
 def test_alignment_requires_policy(self):
  f=fixture()
  for r in f['signals'][0]['observedSamples']:r['timestampMs']+=200
  with self.assertRaises(IndustrialError) as e:evaluate(f)
  self.assertEqual(e.exception.code,'U4_COVERAGE')
 def test_negative_or_boolean_timestamps(self):self.assertReject(lambda f:f['signals'][0]['modeledSamples'][0].update(timestampMs=True),'U4_TIMESTAMP')
 def test_fit_rejected_drift(self):
  f=fixture();f['policy']['maxDriftBiasDelta']=0.1
  for r in f['signals'][0]['observedSamples'][17:]:r['value']+=2
  r=evaluate(f);self.assertTrue(r['modelCards'][0]['drift']['detected']);self.assertFalse(r['allStreamsPassReviewedHoldout'])
 def test_group_utilization_percent_to_fraction(self):
  f=fixture();s=f['signals'][0];s['role']='GROUP_CAPACITY';s['unit']='fraction';s['observedUnit']='%';s['dimension']='ratio'
  for m,o in zip(s['modeledSamples'],s['observedSamples']):
   m['value']=m['value']*0.005
   o['value']=m['value']*100
  result=evaluate(f)
  self.assertEqual(result['modelCards'][0]['role'],'GROUP_CAPACITY')
  self.assertEqual(result['modelCards'][0]['dimension'],'ratio')
 def test_power_and_energy_not_equated(self):
  f=fixture();s=f['signals'][0];s['unit']='MW';s['observedUnit']='kW';s['dimension']='power'
  for p in s['observedSamples']:p['value']*=1000
  result=evaluate(f);self.assertEqual(result['modelCards'][0]['dimension'],'power')
  self.assertNotIn('twinAccuracyPercent',result)
 def test_no_compound_accuracy_number(self):
  r=evaluate(fixture());self.assertNotIn('twinAccuracyPercent',r)
  self.assertTrue(all('uncertainty' in c and 'holdoutResidualChart' in c for c in r['modelCards']))
 def test_changed_source_hash_changes_candidate(self):
  f=fixture();r1=evaluate(f)['modelCardSha256'];f['sourceManifest']['sourceContentSha256']='d'*64
  self.assertNotEqual(r1,evaluate(f)['modelCardSha256'])
 def test_input_stream_without_product_not_balanced(self):
  f=fixture();f['signals']=f['signals'][:1]
  self.assertEqual(evaluate(f)['crossStreamBalance']['status'],'NOT_EVALUABLE')
 def test_model_hash_pin_changes_candidate(self):
  f=fixture();a=evaluate(f)['modelCardSha256'];f['modelHash']='d'*64
  self.assertNotEqual(a,evaluate(f)['modelCardSha256'])

if __name__=='__main__':unittest.main()
