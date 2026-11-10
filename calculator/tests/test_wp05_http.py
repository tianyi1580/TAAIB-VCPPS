"""Real in-process signed HTTP listener: no Spark configured; no activation."""
import hashlib,hmac,json,os,tempfile,threading,time,unittest,urllib.error,urllib.request,uuid
from unittest.mock import patch
from taaib_calculator.api import CalculatorHTTPServer
from taaib_calculator.service import CalculatorService
from test_u5 import fixture
SECRET=b'CP122-TEST-ONLY-DO-NOT-USE-ON-HOST-SECRET'
class TestWp05HTTP(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.tmp=tempfile.TemporaryDirectory()
  cls.service=CalculatorService(cls.tmp.name+'/jobs.sqlite',SECRET,interactive_workers=1,background_workers=1,timeout_seconds=12)
  cls.server=CalculatorHTTPServer(('127.0.0.1',0),cls.service)
  cls.thread=threading.Thread(target=cls.server.serve_forever,daemon=True);cls.thread.start()
  cls.url='http://127.0.0.1:'+str(cls.server.server_address[1])
 @classmethod
 def tearDownClass(cls):
  cls.server.shutdown();cls.server.server_close();cls.service.shutdown();cls.tmp.cleanup()
 def call(self,method,path,payload=None,tenant='T',vcpps='V',signed=True):
  body=json.dumps(payload,separators=(',',':')).encode() if payload is not None else b''
  stamp=str(int(time.time()));nonce=uuid.uuid4().hex
  msg='\n'.join((method,path,stamp,nonce,tenant,vcpps,hashlib.sha256(body).hexdigest()))
  hdr={'Content-Type':'application/json'} if method=='POST' else {}
  if signed:hdr.update({'X-TAAIB-Timestamp':stamp,'X-TAAIB-Nonce':nonce,'X-TAAIB-Tenant':tenant,'X-TAAIB-vCPPS':vcpps,'X-TAAIB-Signature':hmac.new(SECRET,msg.encode(),hashlib.sha256).hexdigest()})
  req=urllib.request.Request(self.url+path,data=body if method=='POST' else None,headers=hdr,method=method)
  try:
   with urllib.request.urlopen(req,timeout=20) as r:return r.status,json.load(r)
  except urllib.error.HTTPError as e:return e.code,json.load(e)
 def test_signed_caps_reports_single_nonwriter_service(self):
  status,d=self.call('GET','/v1/capabilities')
  self.assertEqual(status,200);self.assertEqual(d['authority']['scheduler'],'NODE_RED');self.assertEqual(d['authority']['productionWriter'],'NONE')
  self.assertFalse(d['spark']['hostWideSparkApproved'])
 def test_signed_spark_capabilities_disabled_by_default(self):
  with patch.dict(os.environ,{'TAAIB_SPARK_ENABLED':'false'}):
   status,d=self.call('GET','/v1/spark/capabilities')
  self.assertEqual(status,200);self.assertEqual(d['status'],'OPTIONAL_DISABLED');self.assertEqual(d['productionActivation'],'STOP')
 def test_signed_nonlive_spark_verify_blocked_without_host(self):
  q=fixture();q['executionPreference']='SPARK_ELIGIBLE';q['baseline']['pin']['tenantId']='T';q['baseline']['pin']['vcppsId']='V'
  with patch.dict(os.environ,{'TAAIB_SPARK_ENABLED':'false'}):status,d=self.call('POST','/v1/spark/verify',q)
  self.assertEqual(status,422);self.assertEqual(d['error']['code'],'SPARK_UNQUALIFIED');self.assertEqual(d['productionWrites'],0)
 def test_unsigned_spark_read_refused(self):
  status,_=self.call('GET','/v1/spark/capabilities',signed=False)
  self.assertNotEqual(status,200)
 def test_production_activation_unavailable(self):
  for path in ('/v1/spark/activate','/v1/commit','/v1/physical-io'):
   st,_=self.call('POST',path,{'enabled':True});self.assertEqual(st,404)
if __name__=='__main__':unittest.main()
