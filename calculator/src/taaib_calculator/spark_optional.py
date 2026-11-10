"""Controlled integration with the EXISTING Spark cluster only.

Spark is not an alternative live-plant scheduler, historian or production writer.
The calculator remains fully functional in Python-only mode.  This module does
not create a Spark cluster and never silently submits a job based on the
presence of a binary.  Host acceptance requires a signed, approved fixture
and a local-vs-remote numerical parity test before the admin can enable work.

The Python wheel *distribution* version (0.7.1) is intentionally distinct
from the compatible U5 *protocol/kernel* pin (0.7.0).  The historical CP12.1
adapter incorrectly hard-coded a 0.7.0 wheel while Docker deployed 0.7.1.
"""
from __future__ import annotations
import hashlib, json, os, re, subprocess, tempfile, sys
from pathlib import Path
from taaib_industrial_kernel.contracts import IndustrialError, require, digest
from taaib_industrial_kernel.u5 import plan, run as local_run

MASTER = re.compile(r'^spark://[A-Za-z0-9_.-]{1,180}:[0-9]{2,5}$')
WHEEL = re.compile(r'^taaib_industrial_kernel-(0\.7\.[012])-py3-none-any\.whl$')
SPARK_VERSION = re.compile(r'\bversion\s+(3\.5\.1)\b', re.IGNORECASE)
SHA = re.compile(r'^[0-9a-f]{64}$')


def file_sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for b in iter(lambda: f.read(1024*1024), b''): h.update(b)
    return h.hexdigest()


def inspect_spark_client(submit_bin, *, runner=subprocess.run, expected_version='3.5.1', timeout=10):
    """Read-only local spark-submit version check. Never shells or contacts the cluster."""
    require(expected_version=='3.5.1','SPARK_VERSION_POLICY','Host must approve this tested Spark client family')
    submit = Path(submit_bin)
    require(submit.is_absolute() and submit.is_file() and submit.name=='spark-submit',
            'SPARK_CLIENT_NOT_FOUND','Provide an approved absolute spark-submit from the existing Spark 3.5.1 installation')
    try:
        completed = runner([str(submit), '--version'], capture_output=True, text=True, timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired) as e:
        raise IndustrialError('SPARK_CLIENT_PROBE_FAILED','Spark client did not respond to bounded version check') from e
    output = (str(getattr(completed,'stderr',''))+'\n'+str(getattr(completed,'stdout','')))[:12000]
    require(completed.returncode==0 and bool(SPARK_VERSION.search(output)),
            'SPARK_VERSION_MISMATCH','Local spark-submit is not verified as Spark 3.5.1')
    return {'clientVersion':'3.5.1','clientVerified':True,'clusterReachability':'NOT_TESTED',
            'pythonWorkerParity':'NOT_TESTED','productionActivation':'STOP'}


class ExistingSparkAdapter:
    def __init__(self, master, submit_bin, wheel, driver, cores=2, timeout=120,
                 allowed_masters=(), launcher=None, approved_wheel_sha256=None,
                 enforce_artifact_hash=False, expected_spark_version='3.5.1'):
        require(master in allowed_masters and bool(MASTER.fullmatch(master)),
                'SPARK_MASTER_NOT_ALLOWED','Only administrator-allowlisted existing Spark master accepted')
        for path,label in ((submit_bin,'binary'),(wheel,'wheel'),(driver,'driver')):
            require(Path(path).is_absolute() and Path(path).is_file(),
                    'SPARK_PATH','Approved absolute '+label+' path required')
        require(Path(submit_bin).name=='spark-submit', 'SPARK_BINARY', 'Only spark-submit executable accepted')
        match=WHEEL.fullmatch(Path(wheel).name)
        require(bool(match),'SPARK_WHEEL','Only previously tested 0.7.0/0.7.1/0.7.2 industrial kernel wheels accepted')
        require(type(cores) is int and 1<=cores<=16 and type(timeout) is int and 10<=timeout<=900,
                'SPARK_QUOTA','Bounded existing cluster cores/deadline required')
        self.master=master;self.submit_bin=str(submit_bin);self.wheel=str(wheel);self.driver=str(driver)
        self.cores=cores;self.timeout=timeout;self.launcher=launcher or subprocess.run
        self.wheel_sha256=file_sha256(wheel)
        self.wheel_version=match.group(1)
        self.driver_sha256=file_sha256(driver)
        self.expected_spark_version=expected_spark_version
        require(not enforce_artifact_hash or bool(approved_wheel_sha256),
                'SPARK_WHEEL_APPROVAL_REQUIRED','Independent wheel SHA-256 approval is mandatory for host use')
        if approved_wheel_sha256 is not None:
            require(bool(SHA.fullmatch(approved_wheel_sha256)) and approved_wheel_sha256==self.wheel_sha256,
                    'SPARK_WHEEL_HASH_MISMATCH','Spark wheel does not match approved artifact')

    def run(self, request):
        p=plan(request)
        require(request.get('executionPreference')=='SPARK_ELIGIBLE',
                'SPARK_OPT_IN','Only explicit independent scenario jobs may route to Spark')
        with tempfile.TemporaryDirectory(prefix='taaib-spark-job-') as tmp:
            os.chmod(tmp,0o700)
            input_file=Path(tmp)/'request.json'; output_file=Path(tmp)/'result.json'
            input_file.write_text(json.dumps(request,separators=(',',':'),allow_nan=False),encoding='utf-8')
            os.chmod(input_file,0o600)
            # No shell, no arbitrary command flags, and no Spark application writing to
            # an active production ledger.  This is always client-mode complete jobs.
            cmd=[self.submit_bin,'--master',self.master,'--deploy-mode','client',
                 '--conf',f'spark.cores.max={self.cores}','--conf','spark.ui.enabled=false',
                 '--conf','spark.speculation=false','--py-files',self.wheel,self.driver,
                 str(input_file),str(output_file)]
            try:
                completed=self.launcher(cmd,capture_output=True,text=True,timeout=self.timeout,check=False)
            except (OSError,subprocess.TimeoutExpired) as e:
                raise IndustrialError('SPARK_JOB_FAILURE','Bounded Spark job failed or timed out; no live effects') from e
            require(completed.returncode==0 and output_file.is_file(),
                    'SPARK_JOB_FAILURE','Existing Spark submission failed; no live production effect')
            require(output_file.stat().st_size<=4*1024*1024,'SPARK_RESULT_SIZE','Remote result exceeds allowed size')
            try: result=json.loads(output_file.read_text(encoding='utf-8'))
            except (ValueError,UnicodeError) as e:
                raise IndustrialError('SPARK_RESULT_INVALID','Invalid remote result payload') from e
            require(result.get('status')=='SCENARIO_COMPARISON_CANDIDATE' and result.get('baselineHash')==p['baselineHash'],
                    'SPARK_RESULT_INVALID','Remote result does not match pinned baseline')
            require(result.get('productionWrites')==0 and result.get('promotionAuthorized') is False,
                    'SPARK_LIVE_WRITER','Remote Spark result attempted production authority')
            return result


def parity(remote,local):
    """Exact canonical numeric parity for bounded independently-computed scenarios."""
    require(remote.get('schemaVersion')==local.get('schemaVersion')=='taaib.u5.v1',
            'SPARK_PARITY_SCHEMA','Scenario schema differs')
    require(remote.get('baselineHash')==local.get('baselineHash') and remote.get('snapshotId')==local.get('snapshotId'),
            'SPARK_PARITY_PIN','Baseline binding differs')
    require(remote.get('trialsCompleted')==local.get('trialsCompleted') and
            remote.get('productionWrites')==local.get('productionWrites')==0 and
            remote.get('promotionAuthorized') is False and local.get('promotionAuthorized') is False,
            'SPARK_PARITY_COUNT','Trial count or production authorization mismatch')
    require(digest(remote['branchSummaries'])==digest(local['branchSummaries']),
            'SPARK_PARITY_RESULTS','Independent job output differs; do not enable Spark')
    return {'status':'PARITY_VERIFIED_FOR_THIS_FIXTURE','localKernel':'0.7.0','remoteKernel':'0.7.0',
            'baselineHash':local['baselineHash'],'checksumsMatch':True,
            'hostWideSparkApproved':False,'productionActivation':'STOP'}


def qualify_nonlive(adapter,request,*,verify_client=True,version_runner=subprocess.run):
    """Host-reviewed nonlive parity gate, NOT a production activation command."""
    require(request.get('executionPreference')=='SPARK_ELIGIBLE','SPARK_OPT_IN','Explicit scenario opt-in required')
    p=plan(request)
    require(p['synthetic'] is True, 'SPARK_NONLIVE_ONLY','Only approved nonlive fixtures can qualify Spark')
    if verify_client:
        inspect_spark_client(adapter.submit_bin,runner=version_runner,
                             expected_version=adapter.expected_spark_version)
    local=local_run(request)
    remote=adapter.run(request)
    comparison=parity(remote,local)
    return {**comparison,'wheelSha256':adapter.wheel_sha256,'driverSha256':adapter.driver_sha256,
            'wheelDistributionVersion':adapter.wheel_version,'sparkVersion':adapter.expected_spark_version,
            'hostWideSparkApproved':False,'productionActivation':'STOP','fixtureSynthetic':True}
