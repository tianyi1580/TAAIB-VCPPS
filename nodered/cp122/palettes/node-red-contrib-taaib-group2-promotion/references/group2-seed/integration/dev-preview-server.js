'use strict';
// CP05 local-only sandbox harness: NOT a deployment endpoint or production auth alternative.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {performance}=require('node:perf_hooks');
const {Engine}=require('../src');const {UiProjection}=require('../src/cp05-ui-projection');
const engine=new Engine(),projection=new UiProjection();
const context={tenantId:'demo-tenant',vcppsId:'grain-demo',runId:'demo-run'};
const configuration=JSON.parse(fs.readFileSync(path.join(__dirname,'../examples/config/cp04-multi-sku-grain.json')));
engine.execute({operation:'load',...context,configuration});engine.execute({operation:'activate',...context});
const created=engine.execute({operation:'createRun',...context});projection.record({operation:'createRun',...context},created,0);
const started=engine.execute({operation:'start',...context});projection.record({operation:'start',...context},started,0);
for(let i=0;i<4;i++){const result=engine.execute({operation:'step',...context,count:1});projection.record({operation:'step',...context},result,1.4+i*.2);}
const root=path.resolve(__dirname,'..');const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json'};
const server=http.createServer(async(req,res)=>{
 const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'"};
 const respond=(code,body,type='application/json')=>{res.writeHead(code,{...headers,'Content-Type':type});res.end(body);};
 if(req.method==='POST'&&req.url==='/api'){
  let body='';for await(const chunk of req){body+=chunk;if(body.length>128000){respond(413,JSON.stringify({error:'oversize'}));return;}}
  try{const raw=JSON.parse(body);if(!raw||typeof raw.operation!=='string')throw Error('Missing operation');
   // This is a fixture-only process bound to loopback. Browser cannot change scope.
   const request={...raw,...context};delete request.configuration;
   let result;const t=performance.now();
   if(request.operation==='uiQuery')result=projection.query(engine,request);
   else if(request.operation==='uiValidateCurrent')result=engine.execute({operation:'load',...context,configuration});
   else result=engine.execute(request);
   projection.record(request,result,performance.now()-t);respond(200,JSON.stringify({ok:true,result}));
  }catch(e){respond(400,JSON.stringify({ok:false,error:{code:e.code||'PREVIEW_ERROR',message:e.message}}));}
  return;
 }
 if(req.method!=='GET'){respond(405,'Method not allowed','text/plain');return;}
 const requested=req.url==='/'?'ui-builder/preview/index.html':decodeURIComponent(req.url.slice(1).split('?')[0]);
 const filepath=path.resolve(root,requested);
 if(!filepath.startsWith(root+path.sep)||!fs.existsSync(filepath)||!fs.statSync(filepath).isFile()){
   respond(404,'Not found','text/plain');return;
 }
 respond(200,fs.readFileSync(filepath),types[path.extname(filepath)]||'application/octet-stream');
});
const port=Number(process.env.TAAIB_PREVIEW_PORT||38917);
server.listen(port,'127.0.0.1',()=>console.log(`CP05 loopback sandbox http://127.0.0.1:${port} (not for production)`));
