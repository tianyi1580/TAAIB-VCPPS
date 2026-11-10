"""End-to-end signed HTTP and persisted job tests for CP12.1 extensions.

Exercises the actual HTTP listener, HMAC verification, scoped queue and worker pool.
No production writer, ERP, AAS, or physical-I/O interface is used.
"""
import hashlib,hmac,json,tempfile,threading,time,unittest,urllib.error,urllib.request,uuid
from taaib_calculator.api import CalculatorHTTPServer
from taaib_calculator.service import CalculatorService
from test_cp121_extensions import CP121Extensions

SECRET=b'CP12.1-TEST-ONLY-NEVER-PRODUCTION-SECRET'

class CP121RealHTTP(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.tmp=tempfile.TemporaryDirectory()
  cls.service=CalculatorService(cls.tmp.name+'/jobs.sqlite',SECRET,interactive_workers=1,background_workers=1,timeout_seconds=10)
  cls.server=CalculatorHTTPServer(('127.0.0.1',0),cls.service)
  cls.thread=threading.Thread(target=cls.server.serve_forever,daemon=True);cls.thread.start()
  cls.url='http://127.0.0.1:'+str(cls.server.server_address[1])
 @classmethod
 def tearDownClass(cls):
  cls.server.shutdown();cls.server.server_close();cls.service.shutdown();cls.tmp.cleanup()
 def call(self,method,path,payload=None,tenant='tenantA',vcpps='plantA',auth=True):
  body=json.dumps(payload,separators=(',',':')).encode() if payload is not None else b''
  stamp=str(int(time.time()));nonce=uuid.uuid4().hex
  material='\n'.join((method,path,stamp,nonce,tenant,vcpps,hashlib.sha256(body).hexdigest()))
  headers={'Content-Type':'application/json'} if method=='POST' else {}
  if auth:headers.update({'X-TAAIB-Timestamp':stamp,'X-TAAIB-Nonce':nonce,'X-TAAIB-Tenant':tenant,'X-TAAIB-vCPPS':vcpps,
                          'X-TAAIB-Signature':hmac.new(SECRET,material.encode(),hashlib.sha256).hexdigest()})
  req=urllib.request.Request(self.url+path,data=body if method=='POST' else None,headers=headers,method=method)
  try:
   with urllib.request.urlopen(req,timeout=20) as resp:return resp.status,json.load(resp)
  except urllib.error.HTTPError as e:return e.code,json.load(e)
 def wait_job(self,jobid):
  until=time.monotonic()+15
  while time.monotonic()<until:
   status,j=self.call('GET','/v1/jobs/'+jobid)
   self.assertEqual(status,200,j)
   if j['status'] in ('COMPLETED','FAILED','CANCELLED'):return j
   time.sleep(.06)
  self.fail('CP12.1 scoped worker job did not complete')
 def test_signed_joint_material_ledger_through_process(self):
  payload=CP121Extensions().audit()
  code,r=self.call('POST','/v1/extensions/industrial',payload)
  self.assertEqual(code,200,r);self.assertEqual(r['operation'],'plant_ledger_audit')
  self.assertEqual(r['productionWrites'],0);self.assertEqual(len(r['accounts']),2)
 def test_signed_temporal_assurance_is_not_physical_certification(self):
  c,r=self.call('POST','/v1/extensions/industrial',CP121Extensions().assure())
  self.assertEqual(c,200,r);self.assertEqual(r['certification'],'NOT_A_FUNCTIONAL_SAFETY_CERTIFICATION')
 def test_unsigned_rejected(self):
  c,r=self.call('POST','/v1/extensions/industrial',CP121Extensions().audit(),auth=False)
  self.assertNotEqual(c,200,r)
 def test_cross_tenant_rejected(self):
  c,r=self.call('POST','/v1/extensions/industrial',CP121Extensions().audit(),tenant='other')
  self.assertEqual(c,403,r)
 def test_fail_closed_for_invalid_calculator_request(self):
  p=CP121Extensions().audit();p['resources'][0]['claims'][1]['quantity']=99
  c,r=self.call('POST','/v1/extensions/industrial',p)
  self.assertEqual(c,422,r);self.assertEqual(r['error']['code'],'CP121_CAPACITY')
 def test_nonlinear_calibration_durable_job(self):
  p=CP121Extensions().nonlinear();idempotency='u121-cal-'+uuid.uuid4().hex
  c,r=self.call('POST','/v1/jobs',{'kind':'cp121_calibration','payload':p,'idempotencyKey':idempotency})
  self.assertEqual(c,202,r)
  result=self.wait_job(r['jobId']);self.assertEqual(result['status'],'COMPLETED',result)
  self.assertEqual(result['result']['productionWrites'],0)
  self.assertEqual(result['result']['modelCard']['credibility'],'VALIDATION_CANDIDATE')
  self.assertEqual(self.call('GET','/v1/jobs/'+r['jobId'],tenant='other')[0],404)
 def test_scenario_risk_durable_job(self):
  p=CP121Extensions().risk()
  c,r=self.call('POST','/v1/jobs',{'kind':'cp121_risk','payload':p,'idempotencyKey':'u121-risk-'+uuid.uuid4().hex})
  self.assertEqual(c,202,r)
  out=self.wait_job(r['jobId']);self.assertEqual(out['status'],'COMPLETED',out)
  self.assertEqual(out['result']['scenarios'][0]['p50'],110)
  self.assertEqual(out['result']['erpWrites'],0)
 def test_reject_unsigned_bypass_of_plant_commit(self):
  for path in ('/v1/commit','/v1/aas/write','/v1/plc/write','/v1/scenario/promote','/v1/cp121/activate'):
   code,_=self.call('POST',path,{'enabled':True});self.assertEqual(code,404,path)
 def test_original_071_kernel_pins_preserved(self):
  c,r=self.call('GET','/v1/capabilities')
  self.assertEqual(c,200);self.assertEqual(r['kernelVersion'],'0.7.0')
  self.assertIn('taaib.cp121.v1',r['schemaVersions'])
  self.assertEqual(r['authority']['productionWriter'],'NONE')

if __name__=='__main__':unittest.main()
