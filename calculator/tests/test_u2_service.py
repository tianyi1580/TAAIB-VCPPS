"""CP04 signed/tenant-scoped hybrid endpoint exercising worker process pool."""
import hashlib,hmac,json,tempfile,threading,time,unittest,urllib.request,urllib.error,uuid
from taaib_calculator.api import CalculatorHTTPServer
from taaib_calculator.service import CalculatorService
from test_u2 import hybrid_fixture
SECRET=b'CP04-service-signing-secret-test-0123456789-XYZ'
class HybridServiceTests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.tmp=tempfile.TemporaryDirectory()
  cls.svc=CalculatorService(cls.tmp.name+'/state.sqlite',SECRET,interactive_workers=1,background_workers=1,interactive_queue=2,timeout_seconds=10)
  cls.server=CalculatorHTTPServer(('127.0.0.1',0),cls.svc)
  cls.thread=threading.Thread(target=cls.server.serve_forever,daemon=True);cls.thread.start()
  cls.url=f'http://127.0.0.1:{cls.server.server_address[1]}'
 @classmethod
 def tearDownClass(cls):
  cls.server.shutdown();cls.server.server_close();cls.svc.shutdown();cls.tmp.cleanup()
 def call(self,payload,tenant='tenantA',vcpps='vcppsA',path='/v1/hybrid'):
  raw=json.dumps(payload,separators=(',',':')).encode();stamp=str(int(time.time()));nonce=uuid.uuid4().hex
  message='\n'.join(['POST',path,stamp,nonce,tenant,vcpps,hashlib.sha256(raw).hexdigest()])
  signature=hmac.new(SECRET,message.encode(),hashlib.sha256).hexdigest()
  req=urllib.request.Request(self.url+path,data=raw,headers={'X-TAAIB-Timestamp':stamp,'X-TAAIB-Nonce':nonce,
    'X-TAAIB-Tenant':tenant,'X-TAAIB-vCPPS':vcpps,'X-TAAIB-Signature':signature,'Content-Type':'application/json'},method='POST')
  try:
   with urllib.request.urlopen(req,timeout=15) as r:return r.status,json.load(r)
  except urllib.error.HTTPError as e:return e.code,json.load(e)
 def test_endpoint_signed_hybrid_one_proposal(self):
  status,res=self.call(hybrid_fixture())
  self.assertEqual(status,200,res);self.assertEqual(res['status'],'PROPOSED_NOT_COMMITTED')
  self.assertEqual(res['productionWrites'],0);self.assertEqual(res['subCalculationCount'],3)
 def test_cross_tenant_scope_denied(self):
  status,res=self.call(hybrid_fixture(),tenant='otherTenant')
  self.assertEqual(status,403,res);self.assertEqual(res['error']['code'],'SCOPE_MISMATCH')
 def test_host_must_approve_event_profile(self):
  f=hybrid_fixture();f['u2']['approval']['approved']=False
  status,res=self.call(f);self.assertEqual(status,422,res);self.assertEqual(res['error']['code'],'U2_UNAPPROVED')
 def test_no_autonomous_production_commit_url(self):
  status,res=self.call(hybrid_fixture(),path='/v1/hybrid/commit')
  self.assertEqual(status,404);self.assertEqual(res['error']['code'],'NOT_FOUND')
