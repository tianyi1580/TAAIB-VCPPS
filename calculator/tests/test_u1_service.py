"""Authenticated HTTP worker tests for U1, exercising the real process pool."""
import copy,hashlib,hmac,json,os,tempfile,threading,time,unittest,urllib.request,urllib.error,uuid
from taaib_industrial_kernel import KERNEL_VERSION
from taaib_calculator.api import CalculatorHTTPServer
from taaib_calculator.service import CalculatorService
from test_u1 import request
SECRET=b'3'*40
class U1ServiceTests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.tmp=tempfile.TemporaryDirectory();cls.service=CalculatorService(cls.tmp.name+'/db.sqlite',SECRET,
   interactive_workers=1,background_workers=1,interactive_queue=2,timeout_seconds=5,mem_mb=0)
  cls.server=CalculatorHTTPServer(('127.0.0.1',0),cls.service)
  cls.thread=threading.Thread(target=cls.server.serve_forever,daemon=True);cls.thread.start()
  cls.url=f'http://127.0.0.1:{cls.server.server_address[1]}'
 @classmethod
 def tearDownClass(cls):
  cls.server.shutdown();cls.server.server_close();cls.service.shutdown();cls.tmp.cleanup()
 def call(self,path,payload=None,tenant='tenantA',vcpps='vcppsA'):
  method='POST' if payload is not None else 'GET'
  raw=json.dumps(payload,separators=(',',':')).encode() if payload is not None else b''
  stamp=str(int(time.time()));nonce=uuid.uuid4().hex
  canonical='\n'.join([method,path,stamp,nonce,tenant,vcpps,hashlib.sha256(raw).hexdigest()]);signature=hmac.new(SECRET,canonical.encode(),hashlib.sha256).hexdigest()
  heads={'X-TAAIB-Timestamp':stamp,'X-TAAIB-Nonce':nonce,'X-TAAIB-Tenant':tenant,'X-TAAIB-vCPPS':vcpps,
         'X-TAAIB-Signature':signature}
  if payload is not None:heads['Content-Type']='application/json'
  req=urllib.request.Request(self.url+path,data=raw if payload is not None else None,headers=heads,method=method)
  try:
   with urllib.request.urlopen(req,timeout=15) as res:return res.status,json.load(res)
  except urllib.error.HTTPError as e:return e.code,json.load(e)
 def test_capabilities_include_latest_and_pinned_compat(self):
  status,data=self.call('/v1/capabilities');self.assertEqual(status,200)
  self.assertEqual(data['latestKernelVersion'],KERNEL_VERSION);self.assertIn('0.2.0',data['compatibleKernelPins'])
  self.assertEqual(data['authority']['productionWriter'],'NONE')
 def test_signed_u1_endpoint_calculates_in_worker(self):
  status,data=self.call('/v1/calculate',request());self.assertEqual(status,200,data)
  self.assertEqual(data['kernelVersion'],request()['pin']['kernelVersion']);self.assertEqual(data['productionWrites'],0)
  self.assertEqual(len(data['proposal']['ledger']['entries']),8)
 def test_cross_tenant_signature_scope_denied(self):
  status,data=self.call('/v1/calculate',request(),tenant='otherTenant')
  self.assertEqual(status,403,data);self.assertEqual(data['error']['code'],'SCOPE_MISMATCH')
 def test_unreviewed_rules_rejected_by_worker(self):
  r=request();r['u1']['modelApproval']['approved']=False
  status,data=self.call('/v1/calculate',r);self.assertEqual(status,422,data)
  self.assertEqual(data['error']['code'],'MODEL_NOT_APPROVED')
 def test_revoked_aas_binding_cannot_run(self):
  r=request();r['pin']['aasRevision']='a-new-revision'
  status,data=self.call('/v1/calculate',r);self.assertEqual(status,422,data)
  self.assertEqual(data['error']['code'],'AAS_REVISION_STALE')
 def test_no_commit_route_exists(self):
  status,data=self.call('/v1/commit',request());self.assertEqual(status,404)
if __name__=='__main__':unittest.main()
