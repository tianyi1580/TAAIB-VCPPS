"""Signed transport, durable trial checkpoints, and restart behavior on one local service."""
import copy,hashlib,hmac,json,tempfile,threading,time,unittest,urllib.request,urllib.error,uuid
from taaib_calculator.api import CalculatorHTTPServer
from taaib_calculator.service import CalculatorService
from taaib_calculator.storage import JobStore
from taaib_industrial_kernel import IndustrialError
from test_u5 import fixture
from taaib_industrial_kernel.u5 import plan,run_trial

SECRET=b'CP07-bound-to-host-test-secret-only-not-production'
class U5Jobs(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.tmp=tempfile.TemporaryDirectory()
  cls.svc=CalculatorService(cls.tmp.name+'/jobs.sqlite',SECRET,interactive_workers=1,background_workers=1,timeout_seconds=10)
  cls.server=CalculatorHTTPServer(('127.0.0.1',0),cls.svc)
  cls.thread=threading.Thread(target=cls.server.serve_forever,daemon=True);cls.thread.start()
  cls.url='http://127.0.0.1:'+str(cls.server.server_address[1])
 @classmethod
 def tearDownClass(cls):
  cls.server.shutdown();cls.server.server_close();cls.svc.shutdown();cls.tmp.cleanup()
 def call(self,method,path,payload=None,tenant='tenantA',vcpps='vcp01',auth=True):
  raw=json.dumps(payload,separators=(',',':')).encode() if payload is not None else b''
  ts=str(int(time.time()));nonce=uuid.uuid4().hex
  sign='\n'.join((method,path,ts,nonce,tenant,vcpps,hashlib.sha256(raw).hexdigest()))
  headers={'Content-Type':'application/json'} if method=='POST' else {}
  if auth:headers.update({'X-TAAIB-Timestamp':ts,'X-TAAIB-Nonce':nonce,'X-TAAIB-Tenant':tenant,'X-TAAIB-vCPPS':vcpps,'X-TAAIB-Signature':hmac.new(SECRET,sign.encode(),hashlib.sha256).hexdigest()})
  req=urllib.request.Request(self.url+path,data=raw if method=='POST' else None,headers=headers,method=method)
  try:
   with urllib.request.urlopen(req,timeout=20) as resp:return resp.status,json.load(resp)
  except urllib.error.HTTPError as e:return e.code,json.load(e)
 def wait_job(self,jid,timeout=8):
  now=time.monotonic()
  while time.monotonic()-now<timeout:
   _,r=self.call('GET','/v1/jobs/'+jid)
   if r['status'] in ('COMPLETED','FAILED','CANCELLED'):return r
   time.sleep(.05)
  raise AssertionError('Job not terminal in bounded test')
 def test_signed_three_branch_job_durable(self):
  q=fixture();code,r=self.call('POST','/v1/jobs',{'kind':'scenario','payload':q,'idempotencyKey':'u5-'+uuid.uuid4().hex})
  self.assertEqual(code,202,r)
  terminal=self.wait_job(r['jobId']);self.assertEqual(terminal['status'],'COMPLETED',terminal)
  self.assertEqual(terminal['result']['trialsCompleted'],6)
  status,checkpoint=self.call('GET','/v1/jobs/'+r['jobId']+'/checkpoints')
  self.assertEqual(status,200);self.assertEqual(len(checkpoint['checkpoints']),6)
  self.assertEqual(terminal['result']['productionWrites'],0)
  self.assertEqual(self.call('GET','/v1/jobs/'+r['jobId'],tenant='tenantB')[0],404)
  self.assertEqual(self.call('GET','/v1/jobs/'+r['jobId']+'/checkpoints',tenant='tenantB')[0],404)
 def test_cross_tenant_submission_rejected(self):
  code,r=self.call('POST','/v1/jobs',{'kind':'scenario','payload':fixture(),'idempotencyKey':'evil-'+uuid.uuid4().hex},tenant='tenantB')
  self.assertEqual(code,403,r)
 def test_unsigned_browser_rejected(self):
  code,_=self.call('POST','/v1/jobs',{'kind':'scenario','payload':fixture(),'idempotencyKey':'anon-'+uuid.uuid4().hex},auth=False)
  self.assertNotEqual(code,202)
 def test_malformed_snap_rejected_before_queue(self):
  q=fixture();q['snapshot']['baselineSha256']='0'*64
  code,r=self.call('POST','/v1/jobs',{'kind':'scenario','payload':q,'idempotencyKey':'bad-'+uuid.uuid4().hex})
  self.assertEqual(code,422);self.assertEqual(r['error']['code'],'U5_SNAPSHOT_HASH')
 def test_repeated_idempotent_job_not_double_executed(self):
  request={'kind':'scenario','payload':fixture(),'idempotencyKey':'dedup-'+uuid.uuid4().hex}
  c,a=self.call('POST','/v1/jobs',request);self.assertEqual(c,202)
  d,b=self.call('POST','/v1/jobs',request);self.assertEqual(d,202)
  self.assertEqual(a['jobId'],b['jobId'])
  self.assertEqual(self.wait_job(a['jobId'])['status'],'COMPLETED')
 def test_invalid_inconsistent_retries(self):
  request={'kind':'scenario','payload':fixture(),'idempotencyKey':'conflict-'+uuid.uuid4().hex}
  self.assertEqual(self.call('POST','/v1/jobs',request)[0],202)
  request['payload']['branches'][1]['interventions'][0]['units']=3
  c,r=self.call('POST','/v1/jobs',request)
  self.assertEqual(c,409);self.assertEqual(r['error']['code'],'IDEMPOTENCY_CONFLICT')
 def test_cancel_no_comparison_commit(self):
  q=fixture();q['branches'][0]['trials']=40;q['branches'][1]['trials']=40;q['branches'][2]['trials']=40
  code,r=self.call('POST','/v1/jobs',{'kind':'scenario','payload':q,'idempotencyKey':'cancel-'+uuid.uuid4().hex})
  self.assertEqual(code,202,r)
  c,cancel=self.call('POST','/v1/jobs/'+r['jobId']+'/cancel',{})
  self.assertEqual(c,200)
  result=self.wait_job(r['jobId'])
  self.assertIn(result['status'],('CANCELLED','COMPLETED'))
  if result['status']=='CANCELLED':self.assertIsNone(result['result'])
 def test_no_plant_writer_or_network_route(self):
  for path in ('/v1/commit','/v1/scenario/promote','/v1/aas/write','/v1/plc/write'):
   self.assertEqual(self.call('POST',path,{'enable':True})[0],404)
 def test_spark_disabled_capability(self):
  c,r=self.call('GET','/v1/capabilities');self.assertEqual(c,200)
  self.assertEqual(r['kernelVersion'],'0.7.0')
  self.assertFalse(r['spark']['required']);self.assertEqual(r['authority']['productionWriter'],'NONE')

class JournalRecovery(unittest.TestCase):
 def test_reopen_requeues_unfinished_but_keeps_checksums(self):
  with tempfile.TemporaryDirectory() as temp:
   path=temp+'/jobs.sqlite';store=JobStore(path);q=fixture();jid=store.enqueue('tenantA','vcp01','resume-test','scenario',q,30)['job_id']
   claimed=store.claim_next();self.assertEqual(claimed['status'],'RUNNING')
   store.checkpoint(jid,'baseline/0',run_trial(q,'baseline',0))
   reopened=JobStore(path)
   self.assertEqual(reopened.state(jid),'QUEUED')
   self.assertEqual(len(reopened.checkpoints(jid,'tenantA','vcp01')),1)
   self.assertEqual(reopened.claim_next()['attempts'],2)
   self.assertEqual(len(reopened.checkpoints(jid,'tenantA','vcp01')),1)
 def test_divergent_checkpoint_detected(self):
  with tempfile.TemporaryDirectory() as temp:
   s=JobStore(temp+'/jobs.sqlite');q=fixture();jid=s.enqueue('tenantA','vcp01','cp1','scenario',q)['job_id'];s.claim_next()
   result=run_trial(q,'baseline',0);s.checkpoint(jid,'baseline/0',result)
   result['proposalHash']='tampered'
   with self.assertRaises(IndustrialError) as ctx:s.checkpoint(jid,'baseline/0',result)
   self.assertEqual(ctx.exception.code,'CHECKPOINT_DIVERGENCE')
 def test_checkpoint_retention_keeps_active_recovery(self):
  with tempfile.TemporaryDirectory() as temp:
   store=JobStore(temp+'/jobs.sqlite');q=fixture();j=store.enqueue('tenantA','vcp01','retention','scenario',q)
   store.claim_next();store.checkpoint(j['job_id'],'baseline/0',run_trial(q,'baseline',0))
   store.prune_terminal_checkpoints(days=1)
   self.assertEqual(len(store.checkpoints(j['job_id'],'tenantA','vcp01')),1)

 def test_no_cross_tenant_checkpoint_access(self):
  with tempfile.TemporaryDirectory() as temp:
   s=JobStore(temp+'/jobs.sqlite');j=s.enqueue('t1','v1','foo','scenario',fixture())
   with self.assertRaises(IndustrialError):s.checkpoints(j['job_id'],'t2','v1')

if __name__=='__main__':unittest.main()
