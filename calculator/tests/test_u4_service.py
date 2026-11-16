"""Signed background worker and durable U4 model-card job isolation."""
import hashlib,hmac,json,tempfile,threading,time,unittest,urllib.error,urllib.request,uuid
from taaib_calculator.api import CalculatorHTTPServer
from taaib_calculator.service import CalculatorService
from test_u4 import fixture
SECRET=b'CP06-calibration-test-private-secret-for-worker-only'

class U4Jobs(unittest.TestCase):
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
 def call(self,method,path,payload=None,tenant='T_TEST',vcpps='V_TEST'):
  raw=json.dumps(payload,separators=(',',':')).encode() if payload is not None else b''
  t=str(int(time.time()));nonce=uuid.uuid4().hex
  msg='\n'.join((method,path,t,nonce,tenant,vcpps,hashlib.sha256(raw).hexdigest()))
  headers={'X-TAAIB-Timestamp':t,'X-TAAIB-Nonce':nonce,'X-TAAIB-Tenant':tenant,'X-TAAIB-vCPPS':vcpps,
           'X-TAAIB-Signature':hmac.new(SECRET,msg.encode(),hashlib.sha256).hexdigest()}
  if method=='POST':headers['Content-Type']='application/json'
  req=urllib.request.Request(self.url+path,data=raw if method=='POST' else None,headers=headers,method=method)
  try:
   with urllib.request.urlopen(req,timeout=20) as r:return r.status,json.load(r)
  except urllib.error.HTTPError as e:return e.code,json.load(e)
 def submit(self,f=None):
  return {'kind':'calibration','payload':f or fixture(synthetic=True),'idempotencyKey':'u4-'+uuid.uuid4().hex,'deadlineSeconds':30}
 def test_actual_worker_job_durable_and_nonpromoting(self):
  code,d=self.call('POST','/v1/jobs',self.submit());self.assertEqual(code,202,d)
  j=d['jobId']
  for _ in range(130):
   time.sleep(.07)
   _,answer=self.call('GET','/v1/jobs/'+j)
   if answer['status'] in ('COMPLETED','FAILED'):break
  self.assertEqual(answer['status'],'COMPLETED',answer)
  self.assertEqual(answer['result']['status'],'NOT_INDEPENDENTLY_VALIDATED')
  self.assertFalse(answer['result']['promotionAuthorized'])
  self.assertEqual(answer['result']['productionWrites'],0)
  # The transient historical input is scrubbed after completion: no full historian.
  self.assertEqual(self.svc.store.get(j,'T_TEST','V_TEST')['payload'],'{}')
  self.assertEqual(self.call('GET','/v1/jobs/'+j,tenant='T_OTHER')[0],404)
 def test_signed_scope_prevents_spoofed_window(self):
  p=self.submit();p['payload']['sourceManifest']['tenantId']='FORGED'
  code,result=self.call('POST','/v1/jobs',p)
  self.assertEqual(code,403 if result['error']['code']=='SCOPE_MISMATCH' else 422)
  self.assertEqual(result['error']['code'],'U4_SOURCE_SCOPE')
 def test_old_kernel_pin_rejected_from_new_u4(self):
  p=self.submit();p['payload']['kernelVersion']='0.5.0'
  code,result=self.call('POST','/v1/jobs',p)
  self.assertEqual(code,422);self.assertEqual(result['error']['code'],'U4_KERNEL_PIN')
 def test_no_calibration_commit_endpoint(self):
  self.assertEqual(self.call('POST','/v1/calibration/activate',{})[0],404)
 def test_selftest_u4_cannot_claim_independent_validity(self):
  code,r=self.call('GET','/v1/selftest')
  self.assertEqual(code,200,r)
  self.assertEqual(r['u4SyntheticHoldoutSelftest'],'PASSED_NOT_INDEPENDENTLY_VALIDATED')
 def test_capabilities_still_one_calculator_and_no_spark_dependency(self):
  code,r=self.call('GET','/v1/capabilities');self.assertEqual(code,200)
  self.assertEqual(r['kernelVersion'],'0.7.0')
  self.assertIn('taaib.u4.v1',r['schemaVersions'])
  self.assertEqual(r['authority']['productionWriter'],'NONE')
  self.assertEqual(r['spark']['status'],'OPTIONAL_DISABLED')
