import unittest,json,pathlib,copy
from taaib_industrial_kernel import execute
from taaib_industrial_kernel.u1 import portable_digest
class FiveIndustryU2SyntheticTests(unittest.TestCase):
 def test_all_five_industrial_procedure_profiles_are_deterministic_and_bounded(self):
  path=pathlib.Path(__file__).resolve().parents[2]/'fixtures/u2-five-industry-synthetic.json'
  records=json.loads(path.read_text());self.assertEqual(len(records),5)
  for f in records:
   with self.subTest(industry=f['industry']):
    self.assertEqual(f['source'],'SYNTHETIC_PROCEDURAL_ORCHESTRATION_ONLY')
    r=f['request'];a=execute('hybrid',r)
    self.assertEqual(a['status'],'PROPOSED_NOT_COMMITTED');self.assertEqual(a['proposalHash'],f['expected']['proposalHash'])
    self.assertEqual(a['productionWrites'],0)
    self.assertEqual(a['proposal']['evidence']['nodeRedOwnsClock'],True)
    self.assertLessEqual(a['proposal']['resourceUse']['G'],r['model']['groups'][0]['capacity'])
    self.assertEqual(a,execute('hybrid',copy.deepcopy(r)))
