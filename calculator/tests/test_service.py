import copy,hashlib,hmac,json,os,tempfile,threading,time,unittest,uuid,urllib.request,urllib.error
from taaib_industrial_kernel import KERNEL_VERSION
from taaib_calculator.api import CalculatorHTTPServer
from taaib_calculator.service import CalculatorService
from taaib_calculator.storage import JobStore
from taaib_industrial_kernel import IndustrialError
from fixtures import make_fixture

SECRET=b'A'*40

class ServiceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp=tempfile.TemporaryDirectory(prefix='taaib-cp02-tests-')
        cls.service=CalculatorService(cls.tmp.name+'/jobs.sqlite',SECRET,interactive_workers=1,background_workers=1,
                                     interactive_queue=1,timeout_seconds=5,mem_mb=512)
        cls.server=CalculatorHTTPServer(('127.0.0.1',0),cls.service)
        cls.thread=threading.Thread(target=cls.server.serve_forever,daemon=True)
        cls.thread.start();cls.url='http://127.0.0.1:'+str(cls.server.server_address[1])
    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown();cls.server.server_close();cls.service.shutdown();cls.tmp.cleanup()
    def call(self,method,path,payload=None,tenant='tenantA',vcpps='vcp01',auth=True,nonce=None):
        raw=json.dumps(payload,separators=(',',':')).encode() if payload is not None else b''
        headers={'Content-Type':'application/json'} if method=='POST' else {}
        if auth:
            stamp=str(int(time.time()));nonce=nonce or uuid.uuid4().hex
            bodyhash=hashlib.sha256(raw).hexdigest()
            signed='\n'.join((method,path,stamp,nonce,tenant,vcpps,bodyhash))
            headers.update({'X-TAAIB-Timestamp':stamp,'X-TAAIB-Nonce':nonce,'X-TAAIB-Tenant':tenant,
                        'X-TAAIB-vCPPS':vcpps,'X-TAAIB-Signature':hmac.new(SECRET,signed.encode(),hashlib.sha256).hexdigest()})
        req=urllib.request.Request(self.url+path,data=raw if method=='POST' else None,headers=headers,method=method)
        try:
            with urllib.request.urlopen(req,timeout=12) as r:return r.status,json.load(r)
        except urllib.error.HTTPError as e:return e.code,json.load(e)
    def test_01_health_no_auth(self):
        self.assertEqual(self.call('GET','/healthz',auth=False)[0],200)
        self.assertEqual(self.call('GET','/readyz',auth=False)[0],200)
    def test_02_missing_signature_rejected(self):
        self.assertNotEqual(self.call('GET','/v1/capabilities',auth=False)[0],200)
    def test_03_valid_versioned_capabilities(self):
        code,d=self.call('GET','/v1/capabilities');self.assertEqual(code,200)
        self.assertEqual(d['kernelVersion'],KERNEL_VERSION);self.assertEqual(d['authority']['productionWriter'],'NONE')
        self.assertEqual(d['spark']['status'],'OPTIONAL_DISABLED')
    def test_04_selftest_is_real_and_nonlive(self):
        code,d=self.call('GET','/v1/selftest');self.assertEqual(code,200)
        self.assertEqual(d['status'],'SELF_TEST_PASSED');self.assertEqual(d['productionWrites'],0)
    def test_05_calculation_returns_proposal(self):
        status,p=self.call('POST','/v1/calculate',make_fixture());self.assertEqual(status,200,p)
        self.assertEqual(p['status'],'PROPOSED_NOT_COMMITTED');self.assertEqual(p['productionWrites'],0)
    def test_06_scope_forgery_rejected(self):
        f=make_fixture();f['pin']['tenantId']='another'
        status,p=self.call('POST','/v1/calculate',f)
        self.assertEqual(status,403)
        self.assertEqual(p['error']['code'],'SCOPE_MISMATCH')
    def test_07_legacy_mode_denied(self):
        f=make_fixture();f['pin']['mode']='LEGACY_CYCLIC';self.assertEqual(self.call('POST','/v1/calculate',f)[0],422)
    def test_08_unsigned_browser_request_denied(self):
        self.assertNotEqual(self.call('POST','/v1/calculate',make_fixture(),auth=False)[0],200)
    def test_09_replayed_nonce_rejected(self):
        n=uuid.uuid4().hex;self.assertEqual(self.call('GET','/v1/selftest',nonce=n)[0],200)
        self.assertEqual(self.call('GET','/v1/selftest',nonce=n)[1]['error']['code'],'SIGNATURE_REPLAY')
    def test_10_calibration_background_durable(self):
        observations=[{'timestampMs':i*1000,'modeled':i+1,'observed':2*(i+1)+3,'quality':'SYNTHETIC'} for i in range(25)]
        payload={'scope':{'tenantId':'tenantA','vcppsId':'vcp01'},'aasRevision':'AAS.01','modelHash':'m1','kernelVersion':'0.2.0','configurationHash':'a'*64,
           'datasets':[{'signalId':'rate','observations':observations}]}
        req={'kind':'calibration','payload':payload,'idempotencyKey':'cal-'+uuid.uuid4().hex,'deadlineSeconds':30}
        status,d=self.call('POST','/v1/jobs',req);self.assertEqual(status,202,d)
        jid=d['jobId']
        for _ in range(120):
            time.sleep(.07)
            code,v=self.call('GET','/v1/jobs/'+jid)
            if v['status'] in ('COMPLETED','FAILED'):break
        self.assertEqual(v['status'],'COMPLETED',v)
        self.assertEqual(v['result']['status'],'CALIBRATION_CANDIDATE_ONLY')
        self.assertEqual(v['result']['modelCards'][0]['validation'],'NOT_INDEPENDENTLY_VALIDATED')
        self.assertEqual(self.call('GET','/v1/jobs/'+jid,tenant='tenantB')[0],404)
        self.assertEqual(self.call('POST','/v1/jobs',req)[1]['jobId'],jid)
    def test_11_scenario_background_execution(self):
        f=make_fixture()
        req={'kind':'scenario','payload':{'baseline':f,'branches':[{'branchId':'base','demandOverrides':{}},
          {'branchId':'alt','demandOverrides':{'recipeA':2}}]},'idempotencyKey':'scn-'+uuid.uuid4().hex}
        code,res=self.call('POST','/v1/jobs',req);self.assertEqual(code,202,res)
        for _ in range(120):
            time.sleep(.07);_,r=self.call('GET','/v1/jobs/'+res['jobId'])
            if r['status'] in ('COMPLETED','FAILED'):break
        self.assertEqual(r['status'],'COMPLETED',r)
        self.assertEqual(len(r['result']['branches']),2)
        self.assertEqual(r['result']['productionWrites'],0)
    def test_12_idempotency_collision_rejected(self):
        f=make_fixture();req={'kind':'scenario','payload':{'baseline':f,'branches':[{'branchId':'base','demandOverrides':{}}]},
             'idempotencyKey':'collision-'+uuid.uuid4().hex}
        self.assertEqual(self.call('POST','/v1/jobs',req)[0],202)
        req['payload']['branches'][0]['demandOverrides']={'recipeA':1}
        self.assertEqual(self.call('POST','/v1/jobs',req)[1]['error']['code'],'IDEMPOTENCY_CONFLICT')
    def test_13_cancel(self):
        f=make_fixture();req={'kind':'scenario','payload':{'baseline':f,'branches':[{'branchId':'b','demandOverrides':{}}]},
           'idempotencyKey':'cancel-'+uuid.uuid4().hex}
        status,res=self.call('POST','/v1/jobs',req);self.assertEqual(status,202)
        code,c=self.call('POST','/v1/jobs/'+res['jobId']+'/cancel',{})
        self.assertEqual(code,200,c);self.assertIn(c['status'],('CANCELLED','CANCEL_REQUESTED','COMPLETED'))
    def test_14_health_no_production_endpoint(self):
        self.assertEqual(self.call('POST','/v1/commit',{'x':1})[0],404)
        self.assertEqual(self.call('POST','/v1/aas/write',{'x':1})[0],404)
    def test_15_queue_status_scoped(self):
        self.assertEqual(self.call('GET','/v1/jobs/summary')[0],200)
        self.assertEqual(self.call('GET','/v1/jobs/summary',tenant='tenantB')[1]['countByStatus'],{})
    def test_16_busy_rejected(self):
        self.service.slots.acquire();self.service.slots.acquire()
        try:
            code,r=self.call('POST','/v1/calculate',make_fixture())
            self.assertEqual(code,429);self.assertEqual(r['error']['code'],'INTERACTIVE_BUSY')
        finally:self.service.slots.release();self.service.slots.release()
    def test_17_protection_of_scope_on_job(self):
        f=make_fixture();f['pin']['vcppsId']='different'
        req={'kind':'scenario','payload':{'baseline':f,'branches':[{'branchId':'b','demandOverrides':{}}]},'idempotencyKey':'x'}
        self.assertEqual(self.call('POST','/v1/jobs',req)[0],403)
    def test_18_spark_optional(self):
        code,d=self.call('GET','/v1/spark/capabilities');self.assertEqual(code,200);self.assertEqual(d['status'],'OPTIONAL_DISABLED')

class StoreRestartTests(unittest.TestCase):
    def test_running_jobs_are_requeued_durably(self):
        with tempfile.TemporaryDirectory() as tmp:
            path=tmp+'/jobs.sqlite';store=JobStore(path)
            job=store.enqueue('a','b','id1','scenario',{'abc':1})
            with store.connect() as con:con.execute("UPDATE jobs SET status='RUNNING',attempts=1 WHERE job_id=?",(job['job_id'],))
            reopened=JobStore(path)
            self.assertEqual(reopened.get(job['job_id'],'a','b')['status'],'QUEUED')
    def test_cancel_pending_cannot_become_completed(self):
        with tempfile.TemporaryDirectory() as tmp:
            store=JobStore(tmp+'/q.sqlite');j=store.enqueue('a','b','id2','scenario',{'abc':2})
            self.assertEqual(store.cancel(j['job_id'],'a','b'),'CANCELLED')
            store.finish(j['job_id'],result={'bad':True})
            self.assertEqual(store.get(j['job_id'],'a','b')['status'],'CANCELLED')

if __name__=='__main__':unittest.main()
