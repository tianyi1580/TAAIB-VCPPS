"""CP06 five STARTER synthetic observational profiles, never plant validation.

Different physical dimensions and stream outcomes are deliberately represented;
no mixed-dimension summation, energy-as-mass or phantom validation claims.
"""
import copy,unittest
from test_u4 import fixture
from taaib_industrial_kernel.u4 import evaluate
from taaib_industrial_kernel.contracts import IndustrialError

PROFILES={
 'ccpp':{'uom':('kg','kWh','kWh'),'roles':('INPUT','PRODUCT','QUALITY'),
         'materials':('natural-gas','net-electricity','auxiliary-energy')},
 'tire':{'uom':('pcs','pcs','pcs'),'roles':('INPUT','PRODUCT','SCRAP'),
         'materials':('tire-components','tire-grade-a','tire-rejects')},
 'grain_cereal':{'uom':('kg','kg','kg'),'roles':('INPUT','PRODUCT','BYPRODUCT'),
         'materials':('grain-blend','boxed-cereal','screenings')},
 'dairy_beverage':{'uom':('L','L','L'),'roles':('INPUT','PRODUCT','SCRAP'),
         'materials':('milk-input','packaged-beverage','reject-drain')},
 'wastewater':{'uom':('m3','m3','kg'),'roles':('INPUT','PRODUCT','BYPRODUCT'),
         'materials':('influent','treated-water','sludge-solids')},
}

def industry(kind):
 p=copy.deepcopy(fixture(synthetic=True));spec=PROFILES[kind]
 for i,s in enumerate(p['signals']):
  s['unit']=s['observedUnit']=spec['uom'][i]
  s['role']=spec['roles'][i]
  s['dimension']={'kg':'mass','L':'volume','m3':'volume','kWh':'energy','pcs':'count'}[s['unit']]
  s['materialId']=spec['materials'][i]
  s['aasAssetRef']='urn:synthetic:'+kind+':asset-'+str(i)
  s['signalId']=kind+'-signal-'+str(i)
 p['sourceManifest']['queryId']=kind+'-window'
 p['sourceManifest']['sourceRef']=kind+'-fixture'
 for s in p['signals']:s['sourceRef']=kind+'-fixture'
 p['modelRevision']='syn-'+kind
 return p

class FiveSyntheticIndustries(unittest.TestCase):
 def test_each_industry_multiple_scoped_outputs(self):
  for name in PROFILES:
   with self.subTest(industry=name):
    r=evaluate(industry(name))
    self.assertEqual(len(r['modelCards']),3)
    self.assertEqual(r['status'],'NOT_INDEPENDENTLY_VALIDATED')
    self.assertEqual(r['productionWrites'],0)
    self.assertTrue(all(c['holdout']['count']>=4 and c['validation']=='NOT_INDEPENDENTLY_VALIDATED' for c in r['modelCards']))
 def test_physically_incompatible_dimensions_not_balanced(self):
  for name in ('ccpp','tire','dairy_beverage','wastewater'):
   with self.subTest(industry=name):
    self.assertEqual(evaluate(industry(name))['crossStreamBalance']['status'],'NOT_EVALUABLE')
 def test_cereal_mass_balance_is_diagnostic_not_certification(self):
  r=evaluate(industry('grain_cereal'))
  self.assertEqual(r['crossStreamBalance']['status'],'DIAGNOSTIC_ONLY')
 def test_one_output_can_fail_holdout_without_masking(self):
  for name in PROFILES:
   with self.subTest(industry=name):
    req=industry(name);req['signals'][2]['observedSamples'][-1]['value']+=100
    r=evaluate(req)
    self.assertFalse(r['allStreamsPassReviewedHoldout'])
    self.assertFalse(r['modelCards'][2]['tests']['maeWithinReviewedLimit'])
 def test_source_modified_binding_is_rejected(self):
  for name in PROFILES:
   with self.subTest(industry=name):
    req=industry(name);req['signals'][1]['sourceRef']='different-source'
    with self.assertRaises(IndustrialError) as cm:evaluate(req)
    self.assertEqual(cm.exception.code,'U4_SOURCE_BINDING')
