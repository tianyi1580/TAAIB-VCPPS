import hashlib,json,os,tempfile,unittest
from pathlib import Path
from test_u5 import fixture
from taaib_industrial_kernel.u5 import run
from taaib_industrial_kernel import IndustrialError
from taaib_calculator.spark_optional import ExistingSparkAdapter,parity

class SparkOptional(unittest.TestCase):
 def test_disabled_by_default_no_spark_import_required(self):
  q=fixture();r=run(q);self.assertEqual(r['sparkRequired'],False)
 def test_wrong_master_denied_before_network_probe(self):
  with tempfile.TemporaryDirectory() as d:
   x=Path(d);[(x/name).write_text('') for name in ('spark-submit','taaib_industrial_kernel-0.7.0-py3-none-any.whl','driver.py')]
   with self.assertRaises(IndustrialError) as e:
    ExistingSparkAdapter('spark://evil.example:7077',x/'spark-submit',x/'taaib_industrial_kernel-0.7.0-py3-none-any.whl',x/'driver.py',allowed_masters=['spark://approved.example:7077'])
   self.assertEqual(e.exception.code,'SPARK_MASTER_NOT_ALLOWED')
 def test_requires_opt_in_and_uses_approved_spark_submit_only(self):
  with tempfile.TemporaryDirectory() as d:
   x=Path(d);files=[x/s for s in ('spark-submit','taaib_industrial_kernel-0.7.0-py3-none-any.whl','driver.py')]
   for f in files:f.write_text('synthetic fixture')
   invoked=[]
   def fake(cmd,**kwargs):
    invoked.append(cmd)
    # This is a controlled adapter-unit fixture, NOT a real Spark-parity test.
    from pathlib import Path
    from taaib_industrial_kernel.u5 import run
    request=json.loads(Path(cmd[-2]).read_text())
    Path(cmd[-1]).write_text(json.dumps(run(request)))
    return type('Completed',(),{'returncode':0})()
   adapter=ExistingSparkAdapter('spark://approved.example:7077',*files,allowed_masters=['spark://approved.example:7077'],launcher=fake)
   q=fixture()
   with self.assertRaises(IndustrialError):adapter.run(q)
   q['executionPreference']='SPARK_ELIGIBLE'
   r=adapter.run(q)
   self.assertEqual(r['status'],'SCENARIO_COMPARISON_CANDIDATE')
   self.assertEqual(invoked[0][0],str(files[0]))
   self.assertEqual(invoked[0][invoked[0].index('--master')+1],'spark://approved.example:7077')
   self.assertFalse('--conf spark.jars.packages' in invoked[0])
   self.assertFalse(r['promotionAuthorized'])
 def test_parity_fails_on_mutated_result(self):
  a=run(fixture());b=json.loads(json.dumps(a));b['branchSummaries'][0]['trialCount']+=1
  with self.assertRaises(IndustrialError) as e:parity(b,a)
  self.assertEqual(e.exception.code,'SPARK_PARITY_RESULTS')
 def test_parity_vector_qualifies_fixture_only(self):
  a=run(fixture());self.assertFalse(parity(a,a)['hostWideSparkApproved'])

if __name__=='__main__':unittest.main()
