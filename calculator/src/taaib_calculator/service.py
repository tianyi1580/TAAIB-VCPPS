"""Bounded single-instance calculator runtime. Separate interactive and background pools.
All input is immutable per task; proposals only, never plant writes.
"""
import concurrent.futures, multiprocessing, os, signal, threading, time, json, hmac, hashlib, uuid
from taaib_industrial_kernel import execute, KERNEL_VERSION, IndustrialError
from taaib_industrial_kernel.u5 import plan as u5_plan, summarize as u5_summarize
from taaib_industrial_kernel.contracts import require, validate_pin, ident, digest, COMPAT_KERNEL_VERSIONS
from .storage import JobStore

def _worker_init(mem_mb):
    # Only Linux container workers; interpreter already built before limits.
    if mem_mb:
        import resource
        lim=int(mem_mb)*1024*1024
        resource.setrlimit(resource.RLIMIT_AS,(lim,lim))

def _bounded_compute(kind,payload,deadline):
    def expired(_a,_b):raise IndustrialError('WORKER_DEADLINE','Worker execution deadline exceeded')
    if hasattr(signal,'SIGALRM'):
        old=signal.signal(signal.SIGALRM,expired);signal.alarm(int(deadline))
    try:return execute(kind,payload)
    finally:
        if hasattr(signal,'SIGALRM'):
            signal.alarm(0);signal.signal(signal.SIGALRM,old)

class CalculatorService:
    def __init__(self,db_path,secret,interactive_workers=2,background_workers=1,
                 interactive_queue=4,timeout_seconds=5,mem_mb=0):
        require(isinstance(secret,bytes) and len(secret)>=32,'SERVICE_SECRET','Host-provided >=32 byte service secret required')
        for name,val in [('interactive_workers',interactive_workers),('background_workers',background_workers),('interactive_queue',interactive_queue)]:
            require(type(val) is int and 1<=val<=16,'RESOURCE_LIMIT',f'Invalid {name}')
        require(1<=timeout_seconds<=60,'DEADLINE_POLICY','Invalid interactive deadline')
        self.secret=secret
        self.store=JobStore(db_path)
        ctx=multiprocessing.get_context('spawn')
        self.interactive=concurrent.futures.ProcessPoolExecutor(max_workers=interactive_workers,mp_context=ctx,initializer=_worker_init,initargs=(mem_mb,))
        self.background=concurrent.futures.ProcessPoolExecutor(max_workers=background_workers,mp_context=ctx,initializer=_worker_init,initargs=(mem_mb,))
        self.slots=threading.BoundedSemaphore(interactive_workers+interactive_queue)
        self.bg_max=background_workers;self.deadline=timeout_seconds
        self._active={};self._stop=threading.Event();self._lock=threading.RLock()
        self._dispatcher=threading.Thread(target=self._dispatch,daemon=True,name='taaib-job-dispatcher')
        self._dispatcher.start()
    def shutdown(self):
        self._stop.set();self._dispatcher.join(timeout=3)
        self.interactive.shutdown(wait=False,cancel_futures=True)
        self.background.shutdown(wait=False,cancel_futures=True)
    def auth(self,method,path,headers,body):
        timestamp=headers.get('X-TAAIB-Timestamp','');nonce=headers.get('X-TAAIB-Nonce','')
        tenant=headers.get('X-TAAIB-Tenant','');vcpps=headers.get('X-TAAIB-vCPPS','')
        sig=headers.get('X-TAAIB-Signature','')
        require(bool(tenant) and bool(vcpps),'UNAUTHORIZED','Trusted service scope required')
        ident(tenant,'trusted tenant');ident(vcpps,'trusted vCPPS')
        require(timestamp.isdigit() and abs(time.time()-int(timestamp))<=60,'AUTH_EXPIRED','Request timestamp outside replay window')
        require(len(nonce)<=100 and 8<=len(nonce) and all(c in '0123456789abcdef-' for c in nonce),'AUTH_NONCE','Invalid nonce')
        bodyhash=hashlib.sha256(body).hexdigest()
        message='\n'.join((method,path,timestamp,nonce,tenant,vcpps,bodyhash))
        expected=hmac.new(self.secret,message.encode(),hashlib.sha256).hexdigest()
        require(hmac.compare_digest(expected,sig),'UNAUTHORIZED','Invalid service signature')
        self.store.record_nonce(nonce,int(timestamp))
        return tenant,vcpps
    def validate_scope(self,payload,tenant,vcpps):
        pin=payload.get('pin') or (payload.get('baseline') or {}).get('pin')
        require(isinstance(pin,dict) and pin.get('tenantId')==tenant and pin.get('vcppsId')==vcpps,
                'SCOPE_MISMATCH','Signed service scope differs from pinned computation scope')
        return validate_pin(pin)
    def calculate(self,kind,payload,scope):
        require(kind in ('calculate','events','assurance','hybrid','cp121'),'INTERACTIVE_KIND','Use background job for calibration/scenarios')
        self.validate_scope(payload,*scope)
        require(self.slots.acquire(blocking=False),'INTERACTIVE_BUSY','Bounded calculator capacity exceeded')
        try:
            f=self.interactive.submit(_bounded_compute,kind,json.loads(json.dumps(payload)),self.deadline)
        except Exception:
            self.slots.release();raise
        f.add_done_callback(lambda _f:self.slots.release())
        try:return f.result(timeout=self.deadline+1)
        except concurrent.futures.TimeoutError:raise IndustrialError('CALCULATOR_TIMEOUT','No production effect; retry with same run and step after reconciliation') from None
        except concurrent.futures.process.BrokenProcessPool:raise IndustrialError('WORKER_UNAVAILABLE','Worker failed; fail closed') from None
    def submit_job(self,kind,payload,tenant,vcpps,idempotency,deadline=30):
        require(kind in ('calibration','scenario','cp121_calibration','cp121_risk'),'JOB_KIND','Only independent calibration or scenario background jobs')
        require(isinstance(payload,dict),'JOB_SHAPE','Job payload required')
        if kind=='scenario':
            self.validate_scope(payload,tenant,vcpps)
            if payload.get('schemaVersion')=='taaib.u5.v1':u5_plan(payload)
        elif kind in ('cp121_calibration','cp121_risk'):
            self._validate_cp121_scope(payload,tenant,vcpps,kind)
        else:self._validate_calibration_scope(payload,tenant,vcpps)
        ident(idempotency,'job idempotencyKey')
        require(type(deadline) is int and 1<=deadline<=120,'JOB_DEADLINE','Job timeout must be 1-120s')
        return self.store.enqueue(tenant,vcpps,idempotency,kind,payload,deadline)
    def _validate_cp121_scope(self,payload,tenant,vcpps,kind):
        from taaib_industrial_kernel.u121 import _req
        if payload.get('schemaVersion')!='taaib.cp121.v1':
            raise IndustrialError('CP121_SCHEMA','CP12.1 background schema required')
        expected='nonlinear_calibration' if kind=='cp121_calibration' else 'risk_summary'
        _req(payload,expected,pinned=False)
        if payload.get('scope') != {'tenantId':tenant,'vcppsId':vcpps}:
            raise IndustrialError('SCOPE_MISMATCH','Signed scope must match CP12.1 job scope')

    def _validate_calibration_scope(self,payload,tenant,vcpps):
        if payload.get('schemaVersion')=='taaib.u4.v1':
            require(payload.get('kernelVersion')=='0.6.0','U4_KERNEL_PIN','U4 job must pin version 0.6.0')
            require((payload.get('sourceManifest') or {}).get('tenantId')==tenant and (payload.get('sourceManifest') or {}).get('vcppsId')==vcpps,'U4_SOURCE_SCOPE','Historical window source must match signed tenant/vCPPS')
        require(payload.get('scope')=={'tenantId':tenant,'vcppsId':vcpps},'SCOPE_MISMATCH','Signed calibration scope must match job data')
        ident(payload.get('aasRevision'),'approved AAS revision');ident(payload.get('modelHash'),'model hash')
        require(payload.get('kernelVersion') in COMPAT_KERNEL_VERSIONS,'KERNEL_VERSION_MISMATCH','Calibration must pin a supported version')
        require(isinstance(payload.get('configurationHash'),str) and len(payload['configurationHash'])==64 and all(c in '0123456789abcdef' for c in payload['configurationHash']),
                'HASH_INVALID','Calibration must pin approved configuration hash')
    def _launch_u5(self,job):
        """Run one complete independent trial at a time; persist before the next."""
        jid=job['job_id'];req=json.loads(job['payload']);plan=u5_plan(req)
        finished=self.store.checkpoints(jid,job['tenant'],job['vcpps'],include_results=True)
        available={r['unitKey']:r['result'] for r in finished}
        want=[(f'{bid}/{i}',bid,i) for bid,i in plan['trials']]
        require(set(available).issubset({x[0] for x in want}),'U5_CHECKPOINT_SET','Unexpected checkpoint in journal')
        remaining=[(key,bid,i) for key,bid,i in want if key not in available]
        if not remaining:
            result=u5_summarize(req,[available[key] for key,_,_ in want])
            self.store.finish(jid,result=result)
            return False
        key,bid,i=remaining[0]
        task={'request':req,'branchId':bid,'trialIndex':i}
        future=self.background.submit(_bounded_compute,'scenario_trial',task,job['deadline_seconds'])
        self._active[jid]=(future,time.monotonic(),job['deadline_seconds'],('U5_STEP',key,job))
        return True

    def _dispatch(self):
        while not self._stop.wait(0.07):
            with self._lock:
                for jid,record in list(self._active.items()):
                    future,started,deadline=record[:3]
                    meta=record[3] if len(record)>3 else None
                    if future.done():
                        try:
                            value=future.result()
                            if meta and meta[0]=='U5_STEP':
                                # Cancellation always wins over a late worker response.
                                if self.store.state(jid)=='CANCEL_REQUESTED':
                                    self.store.finish(jid,error='CANCELLED_AFTER_START')
                                elif self.store.state(jid)=='RUNNING':
                                    self.store.checkpoint(jid,meta[1],value)
                                del self._active[jid]
                                if self.store.state(jid)=='RUNNING':self._launch_u5(meta[2])
                            else:
                                self.store.finish(jid,result=value)
                                del self._active[jid]
                        except Exception as e:
                            self.store.finish(jid,error=getattr(e,'code','WORKER_FAILURE'))
                            self._active.pop(jid,None)
                    elif time.monotonic()-started>deadline+2:
                        # Mark failed/cancelled; never accept a late result or start
                        # another worker in the occupied slot until it terminates.
                        self.store.finish(jid,error='DEADLINE_EXCEEDED')
                while len(self._active)<self.bg_max and not self._stop.is_set():
                    j=self.store.claim_next()
                    if not j:break
                    try:
                        payload=json.loads(j['payload'])
                        if j['kind']=='scenario' and payload.get('schemaVersion')=='taaib.u5.v1':
                            self._launch_u5(j)
                        else:
                            f=self.background.submit(_bounded_compute, 'cp121' if j['kind'] in ('cp121_calibration','cp121_risk') else j['kind'],payload,j['deadline_seconds'])
                            self._active[j['job_id']]=(f,time.monotonic(),j['deadline_seconds'])
                    except Exception as e:self.store.finish(j['job_id'],error=getattr(e,'code','WORKER_SUBMIT_FAILURE'))
    def selftest(self):
        from .selftest import run_selftest
        require(self.slots.acquire(blocking=False),'INTERACTIVE_BUSY','Kernel selftest must not starve interactive slots')
        try:future=self.interactive.submit(run_selftest)
        except Exception:
            self.slots.release();raise
        future.add_done_callback(lambda _f:self.slots.release())
        try:return future.result(timeout=self.deadline+1)
        except concurrent.futures.TimeoutError:raise IndustrialError('SELFTEST_TIMEOUT','Worker selftest timed out') from None
        except concurrent.futures.process.BrokenProcessPool:raise IndustrialError('WORKER_UNAVAILABLE','No live worker ready') from None
    def spark_capabilities(self):
        """Configuration-first discovery. Never treats a configured master as qualified."""
        from .spark_optional import inspect_spark_client, file_sha256
        enabled=os.getenv('TAAIB_SPARK_ENABLED','false').strip().lower()=='true'
        details={'status':'OPTIONAL_DISABLED','required':False,'newSparkContainer':False,
                 'clusterKind':'EXISTING_SPARK_ONLY','expectedSparkVersion':'3.5.1',
                 'livePlcScansAllowed':False,'productionWrites':0,
                 'hostWideSparkApproved':False,'productionActivation':'STOP'}
        if not enabled:
            details['nextAction']='Python-only mode. Set SPARK_ENABLED only after approved host parity; no live scans.'
            return details
        master=os.getenv('TAAIB_SPARK_MASTER','')
        submit=os.getenv('TAAIB_SPARK_SUBMIT_BIN','')
        wheel=os.getenv('TAAIB_SPARK_WHEEL','')
        driver=os.getenv('TAAIB_SPARK_DRIVER','')
        allowed=os.getenv('TAAIB_SPARK_MASTER_ALLOWLIST','').split(',')
        wheel_hash=os.getenv('TAAIB_SPARK_APPROVED_WHEEL_SHA256','')
        missing=[]
        if not master or master not in allowed:missing.append('approved allowlisted Spark master')
        if not submit:missing.append('Spark 3.5.1 spark-submit path on the existing calculator image')
        if not wheel:missing.append('approved industrial kernel wheel path')
        if not driver:missing.append('approved Spark driver path')
        if not wheel_hash:missing.append('SHA-256 of approved worker wheel')
        if missing:
            return {**details,'status':'NEEDS_HOST_CONFIGURATION','missing':missing}
        try:
            from .spark_optional import ExistingSparkAdapter
            adapter=ExistingSparkAdapter(master,submit,wheel,driver,allowed_masters=allowed,
                        approved_wheel_sha256=wheel_hash,enforce_artifact_hash=True)
            probe=inspect_spark_client(submit)
            return {**details,**probe,'status':'READY_FOR_NONLIVE_PARITY',
                    'wheelDistributionVersion':adapter.wheel_version,
                    'wheelSha256':adapter.wheel_sha256,
                    'nextAction':'Use signed admin-only nonlive fixture parity; explicit host signoff required'}
        except IndustrialError as ex:
            return {**details,'status':'BLOCKED','reasonCode':ex.code}

    def verify_spark_fixture(self,payload,scope):
        """Signed nonlive parity only. Does not toggle Spark routing or commit state."""
        self.validate_scope(payload,*scope)
        env=self.spark_capabilities()
        require(env['status']=='READY_FOR_NONLIVE_PARITY','SPARK_UNQUALIFIED',
                'Spark integration is disabled or host compatibility is unverified')
        from .spark_optional import ExistingSparkAdapter, qualify_nonlive
        adapter=ExistingSparkAdapter(
            os.environ['TAAIB_SPARK_MASTER'],os.environ['TAAIB_SPARK_SUBMIT_BIN'],
            os.environ['TAAIB_SPARK_WHEEL'],os.environ['TAAIB_SPARK_DRIVER'],
            allowed_masters=os.environ['TAAIB_SPARK_MASTER_ALLOWLIST'].split(','),
            approved_wheel_sha256=os.environ['TAAIB_SPARK_APPROVED_WHEEL_SHA256'],
            enforce_artifact_hash=True)
        return qualify_nonlive(adapter,payload,verify_client=False)

    def capabilities(self):
        return {'service':'taaib-industrial-calculator','kernelVersion':'0.7.0','latestKernelVersion':KERNEL_VERSION,
          'schemaVersions':['taaib.network.v1','taaib.u1.v1','taaib.u2.v1','taaib.u3.v1','taaib.u4.v1','taaib.u5.v1','taaib.cp121.v1'],'workloads':['calculate','events','assurance','hybrid','calibration','scenario','cp121','cp121_calibration','cp121_risk'], 'compatibleKernelPins':['0.2.0','0.3.0','0.4.0','0.5.0','0.6.0','0.7.0'],
          'cp121Extension':{'version':'1.0','interactive':['plant_ledger_audit','lot_genealogy','temporal_assurance'],'background':['nonlinear_calibration','risk_summary']},'executionMode':'PYTHON_FIRST','spark':self.spark_capabilities(),
          'authority':{'scheduler':'NODE_RED','productionWriter':'NONE','physicalIO':'NONE'},
          'limits':{'maxInteractiveSeconds':self.deadline,'backgroundWorkers':self.bg_max}}
    def ready(self):
        try:
            self.store.count()
            return not self._stop.is_set() and not getattr(self.interactive,'_broken',False) and not getattr(self.background,'_broken',False)
        except Exception:return False
