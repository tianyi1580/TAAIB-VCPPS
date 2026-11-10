"""End-to-end signed HTTP U3 control assurance exercised in a worker process."""
import hashlib,hmac,json,tempfile,threading,time,unittest,urllib.request,urllib.error,uuid
from taaib_calculator.api import CalculatorHTTPServer
from taaib_calculator.service import CalculatorService
from test_u3 import fixture
SECRET=b'CP05-private-service-signing-test-secret-0123456789'
class ControlServiceTests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.tmp=tempfile.TemporaryDirectory()
  cls.svc=CalculatorService(cls.tmp.name+'/jobs.sqlite',SECRET,interactive_workers=1,
      background_workers=1,interactive_queue=2,timeout_seconds=10)
  cls.server=CalculatorHTTPServer(('127.0.0.1',0),cls.svc)
  cls.thread=threading.Thread(target=cls.server.serve_forever,daemon=True);cls.thread.start()
  cls.url=f'http://127.0.0.1:{cls.server.server_address[1]}'
 @classmethod
 def tearDownClass(cls):cls.server.shutdown();cls.server.server_close();cls.svc.shutdown();cls.tmp.cleanup()
 def post(self,payload,tenant='tenantA',vcpps='vcppsA',route='/v1/assurance'):
  raw=json.dumps(payload,separators=(',',':')).encode();t=str(int(time.time()));nonce=uuid.uuid4().hex
  data='\n'.join(['POST',route,t,nonce,tenant,vcpps,hashlib.sha256(raw).hexdigest()])
  sign=hmac.new(SECRET,data.encode(),hashlib.sha256).hexdigest()
  req=urllib.request.Request(self.url+route,raw,{'X-TAAIB-Timestamp':t,'X-TAAIB-Nonce':nonce,
    'X-TAAIB-Tenant':tenant,'X-TAAIB-vCPPS':vcpps,'X-TAAIB-Signature':sign,'Content-Type':'application/json'},method='POST')
  try:
   with urllib.request.urlopen(req,timeout=20) as r:return r.status,json.load(r)
  except urllib.error.HTTPError as e:return e.code,json.load(e)
 def test_signed_worker_pool_u3(self):
  code,body=self.post(fixture());self.assertEqual(code,200,body)
  self.assertEqual(body['status'],'PROPOSED_ASSURANCE_NOT_COMMITTED');self.assertEqual(body['productionWrites'],0)
  self.assertEqual(body['proposal']['recipePermissives']['R2'],True)
 def test_signed_cross_tenant_denied(self):
  code,body=self.post(fixture(),'notTenant');self.assertEqual(code,403);self.assertEqual(body['error']['code'],'SCOPE_MISMATCH')
 def test_no_physical_io_route(self):
  code,body=self.post(fixture(),route='/v1/assurance/physical-write');self.assertEqual(code,404)
 def test_worker_selftest_covers_virtual_u3(self):
  d=self.svc.selftest();self.assertEqual(d['u3VirtualAssuranceSelftest'],'PASSED')
 def test_missing_approval_denied(self):
  r=fixture();r['u3']['approval']['approved']=False
  code,body=self.post(r);self.assertEqual(code,422);self.assertEqual(body['error']['code'],'U3_UNAPPROVED')
