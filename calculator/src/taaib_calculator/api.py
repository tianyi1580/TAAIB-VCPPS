"""Node-RED-facing authenticated HTTP API. No browser endpoints or plant persistence."""
from __future__ import annotations
import argparse,hashlib,hmac,json,os,signal,sys,time,uuid
from http.server import ThreadingHTTPServer,BaseHTTPRequestHandler
from urllib.parse import urlsplit
from taaib_industrial_kernel import KERNEL_VERSION, IndustrialError
from taaib_industrial_kernel.contracts import require
from .service import CalculatorService

MAX_BODY=4*1024*1024
class CalculatorHTTPServer(ThreadingHTTPServer):
    daemon_threads=True
    allow_reuse_address=True
    def __init__(self,address,service):super().__init__(address,Handler);self.service=service

class Handler(BaseHTTPRequestHandler):
    server_version='TAAIB-Calculator/0.7';sys_version=''
    def log_message(self,fmt,*args):
        # Redact all headers, request bodies, credentials and tenant identifiers.
        sys.stderr.write('[calculator] request handled\n')
    def respond(self,status,payload):
        data=json.dumps(payload,allow_nan=False,separators=(',',':')).encode()
        self.send_response(status);self.send_header('Content-Type','application/json')
        self.send_header('Cache-Control','no-store');self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
    def handle_op(self):
        try:
            path=urlsplit(self.path).path
            require(path==self.path and self.path.startswith('/'),'PATH_INVALID','No query-string credentials or user-supplied URLs')
            method=self.command;raw=b''
            if method=='POST':
                length=self.headers.get('Content-Length','')
                require(length.isdigit() and 0<=int(length)<=MAX_BODY,'PAYLOAD_TOO_LARGE','Bounded content-length required')
                raw=self.rfile.read(int(length))
                require(self.headers.get('Content-Type','').split(';')[0]=='application/json','CONTENT_TYPE','application/json required')
            if method=='GET' and path=='/healthz':return self.respond(200,{'status':'UP','service':'taaib-calculator'})
            if method=='GET' and path=='/readyz':
                ok=self.server.service.ready();return self.respond(200 if ok else 503,{'status':'READY' if ok else 'BLOCKED'})
            tenant,vcpps=self.server.service.auth(method,path,self.headers,raw)
            if method=='GET' and path=='/v1/capabilities':return self.respond(200,self.server.service.capabilities())
            if method=='GET' and path=='/v1/selftest':
                return self.respond(200,self.server.service.selftest())
            if method=='GET' and path=='/v1/spark/capabilities':return self.respond(200,self.server.service.spark_capabilities())
            if method=='GET' and path=='/v1/jobs/summary':return self.respond(200,{'scopedQueue':True,'countByStatus':self.server.service.store.count(tenant,vcpps)})
            if method=='POST':
                try:body=json.loads(raw)
                except (ValueError,UnicodeError):raise IndustrialError('JSON_INVALID','Invalid JSON') from None
                require(isinstance(body,dict),'REQUEST_SHAPE','JSON object required')
                if path in ('/v1/calculate','/v1/events','/v1/assurance','/v1/hybrid','/v1/extensions/industrial'):
                    kind={'/v1/calculate':'calculate','/v1/events':'events','/v1/assurance':'assurance','/v1/hybrid':'hybrid','/v1/extensions/industrial':'cp121'}[path]
                    return self.respond(200,self.server.service.calculate(kind,body,(tenant,vcpps)))
                if path=='/v1/spark/verify':
                    return self.respond(200,self.server.service.verify_spark_fixture(body,(tenant,vcpps)))
                if path=='/v1/jobs':
                    j=self.server.service.submit_job(body.get('kind'),body.get('payload'),tenant,vcpps,body.get('idempotencyKey'),body.get('deadlineSeconds',30))
                    return self.respond(202,{'jobId':j['job_id'],'status':j['status'],'kind':j['kind'],'reused':j['attempts']>0})
            parts=path.split('/')
            if len(parts)==4 and parts[:3]==['','v1','jobs']:
                jobid=parts[3]
                try:uuid.UUID(jobid)
                except ValueError:raise IndustrialError('JOB_ID_INVALID','Job ID must be UUID') from None
                if method=='GET':
                    j=self.server.service.store.get(jobid,tenant,vcpps)
                    return self.respond(200,{'jobId':j['job_id'],'status':j['status'],'kind':j['kind'],'attempts':j['attempts'],
                                      'result':json.loads(j['result']) if j['result'] else None,'error':j['error']})
            if len(parts)==5 and parts[:3]==['','v1','jobs'] and parts[4]=='checkpoints' and method=='GET':
                try:uuid.UUID(parts[3])
                except ValueError:raise IndustrialError('JOB_ID_INVALID','Job ID must be UUID') from None
                rows=self.server.service.store.checkpoints(parts[3],tenant,vcpps)
                return self.respond(200,{'jobId':parts[3],'checkpoints':rows,'scoped':True,'productionWrites':0})
            if len(parts)==5 and parts[:3]==['','v1','jobs'] and parts[4]=='cancel' and method=='POST':
                try:uuid.UUID(parts[3])
                except ValueError:raise IndustrialError('JOB_ID_INVALID','Job ID must be UUID') from None
                new=self.server.service.store.cancel(parts[3],tenant,vcpps)
                return self.respond(200,{'jobId':parts[3],'status':new})
            self.respond(404,{'error':{'code':'NOT_FOUND','message':'Unsupported route'}})
        except IndustrialError as e:
            status=401 if e.code.startswith(('AUTH_','SIGNATURE_')) or e.code=='UNAUTHORIZED' else 403 if e.code=='SCOPE_MISMATCH' else 429 if e.code in ('JOB_QUOTA','INTERACTIVE_BUSY') else 504 if e.code=='CALCULATOR_TIMEOUT' else 404 if e.code=='JOB_NOT_FOUND' else 409 if e.code=='IDEMPOTENCY_CONFLICT' else 422
            self.respond(status,{'error':{'code':e.code,'message':str(e)[:180]},'productionWrites':0})
        except Exception as e:
            # No traceback/data leak to caller. Container logs contain only exception CLASS.
            sys.stderr.write('[calculator] internal exception '+type(e).__name__+'\n')
            self.respond(503,{'error':{'code':'UNAVAILABLE','message':'Calculator unavailable; no plant state changed'},'productionWrites':0})
    def do_GET(self):self.handle_op()
    def do_POST(self):self.handle_op()
    def do_PUT(self):self.respond(405,{'error':{'code':'METHOD_REJECTED'}})
    def do_DELETE(self):self.respond(405,{'error':{'code':'METHOD_REJECTED'}})

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--bind',default=os.getenv('TAAIB_CALC_BIND','0.0.0.0'))
    parser.add_argument('--port',type=int,default=int(os.getenv('TAAIB_CALC_PORT','8788')))
    args=parser.parse_args()
    # Keep transient signed historical-data jobs and SQLite WAL private.
    if os.name=='posix':os.umask(0o077)
    secretfile=os.getenv('TAAIB_CALC_HMAC_SECRET_FILE','')
    require(bool(secretfile) and os.path.isfile(secretfile),'SECRET_REQUIRED','Inject a private HMAC secret via Docker file reference')
    secret=open(secretfile,'rb').read().rstrip(b'\n')
    service=CalculatorService(os.getenv('TAAIB_CALC_SQLITE_PATH','/var/lib/taaib-calculator/jobs.sqlite'),secret,
             int(os.getenv('TAAIB_CALC_INTERACTIVE_WORKERS','2')),
             int(os.getenv('TAAIB_CALC_BACKGROUND_WORKERS','1')),
             int(os.getenv('TAAIB_CALC_INTERACTIVE_QUEUE','4')),
             int(os.getenv('TAAIB_CALC_SCAN_TIMEOUT_SEC','5')),
             int(os.getenv('TAAIB_CALC_WORKER_MEM_MB','0')))
    server=CalculatorHTTPServer((args.bind,args.port),service)
    def stop(*_):server.shutdown()
    # shutdown called from separate thread only; signal handler queues one.
    import threading
    signal.signal(signal.SIGTERM,lambda *_:threading.Thread(target=stop,daemon=True).start())
    signal.signal(signal.SIGINT,lambda *_:threading.Thread(target=stop,daemon=True).start())
    try:server.serve_forever(poll_interval=.2)
    finally:service.shutdown();server.server_close()
if __name__=='__main__':main()
