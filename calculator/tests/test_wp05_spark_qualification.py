"""CP12.2 WP05: true synthetic parity, negative Spark compatibility, fail-closed host discovery.
No Spark installation or live cluster is asserted; mock submit writes to an isolated tempfile.
"""
import hashlib, json, os, tempfile, unittest
from pathlib import Path
from unittest.mock import patch
from test_u5 import fixture
from taaib_industrial_kernel import IndustrialError
from taaib_industrial_kernel.u5 import run
from taaib_calculator.spark_optional import (ExistingSparkAdapter, parity,
    qualify_nonlive, inspect_spark_client, file_sha256)

class TestWp05Spark(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name)
        self.submit=self.root/'spark-submit';self.submit.write_bytes(b'approved local tool fixture')
        self.driver=self.root/'spark_driver.py';self.driver.write_text('read only fixture')
        self.wheel=self.root/'taaib_industrial_kernel-0.7.1-py3-none-any.whl';self.wheel.write_bytes(b'synthetic')
        self.master='spark://approved.spark:7077'
    def run_probe(self,cmd,**kwargs):
        return type('Run',(),{'returncode':0,'stderr':'Spark version 3.5.1\n','stdout':''})()
    def run_remote(self,cmd,**kwargs):
        request=json.loads(Path(cmd[-2]).read_text())
        Path(cmd[-1]).write_text(json.dumps(run(request)))
        return type('Run',(),{'returncode':0,'stderr':'','stdout':''})()
    def create(self,**overrides):
        opts={'allowed_masters':[self.master], 'launcher':self.run_remote,
              'approved_wheel_sha256':file_sha256(self.wheel),'enforce_artifact_hash':True}
        opts.update(overrides)
        return ExistingSparkAdapter(self.master,self.submit,self.wheel,self.driver,**opts)
    def test_071_distribution_wheel_is_accepted_despite_070_protocol_pin(self):
        a=self.create(); self.assertEqual(a.wheel_version,'0.7.1')
        self.assertEqual(a.wheel_sha256,file_sha256(self.wheel))
    def test_070_wheel_legacy_supported_for_fixture_compatibility(self):
        p=self.root/'taaib_industrial_kernel-0.7.0-py3-none-any.whl';p.write_bytes(b'legacy synthetic')
        a=ExistingSparkAdapter(self.master,self.submit,p,self.driver,allowed_masters=[self.master])
        self.assertEqual(a.wheel_version,'0.7.0')
    def test_explicit_approved_wheel_hash_required_for_host_qualification(self):
        with self.assertRaises(IndustrialError) as c:self.create(approved_wheel_sha256=None)
        self.assertEqual(c.exception.code,'SPARK_WHEEL_APPROVAL_REQUIRED')
    def test_wrong_approved_wheel_hash_is_blocked(self):
        with self.assertRaises(IndustrialError) as c:self.create(approved_wheel_sha256='a'*64)
        self.assertEqual(c.exception.code,'SPARK_WHEEL_HASH_MISMATCH')
    def test_version_351_probe_succeeds_but_does_not_claim_cluster_pass(self):
        v=inspect_spark_client(self.submit,runner=self.run_probe)
        self.assertFalse(v.get('hostWideSparkApproved',False))
        self.assertEqual(v['clusterReachability'],'NOT_TESTED')
    def test_spark_340_version_refused(self):
        def old(*args,**kwargs):return type('R',(),{'returncode':0,'stderr':'Spark version 3.4.0','stdout':''})()
        with self.assertRaises(IndustrialError) as c:inspect_spark_client(self.submit,runner=old)
        self.assertEqual(c.exception.code,'SPARK_VERSION_MISMATCH')
    def test_missing_spark_submit_fails_closed(self):
        with self.assertRaises(IndustrialError) as c:inspect_spark_client(self.root/'no-such-spark-submit')
        self.assertEqual(c.exception.code,'SPARK_CLIENT_NOT_FOUND')
    def test_different_master_refused(self):
        with self.assertRaises(IndustrialError) as c:ExistingSparkAdapter('spark://evil:7077',self.submit,self.wheel,self.driver,allowed_masters=[self.master])
        self.assertEqual(c.exception.code,'SPARK_MASTER_NOT_ALLOWED')
    def test_nonlive_spark_parity_success_never_activates_production(self):
        a=self.create(); f=fixture(); f['executionPreference']='SPARK_ELIGIBLE'
        result=qualify_nonlive(a,f,version_runner=self.run_probe)
        self.assertTrue(result['checksumsMatch']);self.assertFalse(result['hostWideSparkApproved'])
        self.assertEqual(result['productionActivation'],'STOP')
    def test_remote_mutated_result_rejected(self):
        def corrupted(cmd,**kwargs):
            req=json.loads(Path(cmd[-2]).read_text());res=run(req)
            res['branchSummaries'][0]['trialCount']+=1
            Path(cmd[-1]).write_text(json.dumps(res));return type('R',(),{'returncode':0})()
        a=self.create(launcher=corrupted); f=fixture();f['executionPreference']='SPARK_ELIGIBLE'
        with self.assertRaises(IndustrialError) as c:qualify_nonlive(a,f,version_runner=self.run_probe)
        self.assertEqual(c.exception.code,'SPARK_PARITY_RESULTS')
    def test_timeout_fails_closed(self):
        from subprocess import TimeoutExpired
        def fail(cmd,**kwargs):raise TimeoutExpired(cmd,timeout=1)
        a=self.create(launcher=fail);q=fixture();q['executionPreference']='SPARK_ELIGIBLE'
        with self.assertRaises(IndustrialError) as c:a.run(q)
        self.assertEqual(c.exception.code,'SPARK_JOB_FAILURE')
    def test_schema_pin_replay_still_requires_070(self):
        q=fixture();q['kernelVersion']='0.7.1'
        with self.assertRaises(IndustrialError):run(q)
    def test_spark_enabled_but_unconfigured_reports_missing(self):
        from taaib_calculator.service import CalculatorService
        s=CalculatorService(self.root/'jobs.sqlite',b'a'*32,interactive_workers=1,background_workers=1)
        self.addCleanup(s.shutdown)
        with patch.dict(os.environ,{'TAAIB_SPARK_ENABLED':'true','TAAIB_SPARK_MASTER':'','TAAIB_SPARK_WHEEL':''}):
            cap=s.spark_capabilities();self.assertEqual(cap['status'],'NEEDS_HOST_CONFIGURATION')
            self.assertFalse(cap['hostWideSparkApproved'])
    def test_spark_disabled_default(self):
        from taaib_calculator.service import CalculatorService
        s=CalculatorService(self.root/'jobs.sqlite',b'a'*32,interactive_workers=1,background_workers=1)
        self.addCleanup(s.shutdown)
        with patch.dict(os.environ,{'TAAIB_SPARK_ENABLED':'false'}):
            self.assertEqual(s.spark_capabilities()['status'],'OPTIONAL_DISABLED')
            self.assertFalse(s.capabilities()['spark']['hostWideSparkApproved'])

if __name__=='__main__':unittest.main()
