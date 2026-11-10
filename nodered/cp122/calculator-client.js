'use strict';
/* CP12.2 C5: Node-RED -> ONE existing calculator container. Only safe
 * read-only qualification or explicitly typed proposal/job endpoints.
 * The returned calculation is NEVER committed here. No arbitrary HTTP URLs.
 */
const http=require('node:http'),https=require('node:https'),crypto=require('node:crypto');
const GET=new Set(['/v1/capabilities','/v1/selftest','/v1/spark/capabilities','/v1/jobs/summary']);
const POST=new Set(['/v1/calculate','/v1/events','/v1/assurance','/v1/hybrid','/v1/extensions/industrial','/v1/jobs','/v1/spark/verify']);
const IDENT=/^[A-Za-z0-9][A-Za-z0-9_.:\/-]{0,127}$/;
function fail(code){const e=new Error(code);e.code=code;throw e;}
function createCalculatorClient({endpoint,secret,allowedHostname,timeoutMs=4000,maxBytes=2_000_000,transport=null}={}){
 if(!Buffer.isBuffer(secret)||secret.length<32)fail('SECRET_REQUIRED');
 if(typeof endpoint!=='string'||typeof allowedHostname!=='string')fail('HOST_ENDPOINT_REQUIRED');
 let url;try{url=new URL(endpoint);}catch(_){fail('UNSAFE_URL');}
 if(!['http:','https:'].includes(url.protocol)||url.hostname!==allowedHostname||url.username||url.password||url.search||url.hash||url.pathname!=='/'||!url.port&&!url.hostname)fail('UNSAFE_URL');
 if(!Number.isInteger(timeoutMs)||timeoutMs<200||timeoutMs>30000)fail('DEADLINE_POLICY');
 if(!Number.isInteger(maxBytes)||maxBytes<1024||maxBytes>4_000_000)fail('BODY_POLICY');
 const agent=url.protocol==='https:'?https:http;
 async function call(method,path,scope,payload){
  if((method==='GET'&&!GET.has(path))||(method==='POST'&&!POST.has(path)))fail('PATH_DENIED');
  if(!scope||!IDENT.test(scope.tenantId||'')||!IDENT.test(scope.vcppsId||''))fail('SCOPE_REQUIRED');
  if(method==='POST'&&(!payload||typeof payload!=='object'||Array.isArray(payload)))fail('BODY_REQUIRED');
  if(method==='POST'&&path!=='/v1/jobs'&&path!=='/v1/spark/verify'){
   const pin=payload.pin||payload.baseline?.pin;
   if(!pin||pin.tenantId!==scope.tenantId||pin.vcppsId!==scope.vcppsId)fail('SIGNED_SCOPE_PIN_MISMATCH');
  }
  if(method==='POST'&&path==='/v1/spark/verify'){
   const pin=payload.baseline?.pin;
   if(!pin||pin.tenantId!==scope.tenantId||pin.vcppsId!==scope.vcppsId||payload.executionPreference!=='SPARK_ELIGIBLE')fail('SPARK_NONLIVE_PIN_REQUIRED');
  }
  if(method==='POST'&&path==='/v1/jobs'){
   if(!payload.payload||!['calibration','scenario','cp121_calibration','cp121_risk'].includes(payload.kind))fail('BACKGROUND_KIND_DENIED');
  }
  const body=method==='POST'?Buffer.from(JSON.stringify(payload)) : Buffer.alloc(0);
  if(body.length>maxBytes)fail('BODY_TOO_LARGE');
  const timestamp=String(Math.floor(Date.now()/1000)),nonce=crypto.randomBytes(16).toString('hex');
  const signature=crypto.createHmac('sha256',secret).update([method,path,timestamp,nonce,scope.tenantId,scope.vcppsId,crypto.createHash('sha256').update(body).digest('hex')].join('\n')).digest('hex');
  const reqParams={protocol:url.protocol,hostname:url.hostname,port:url.port||undefined,path,method,headers:{
   'X-TAAIB-Timestamp':timestamp,'X-TAAIB-Nonce':nonce,'X-TAAIB-Tenant':scope.tenantId,'X-TAAIB-vCPPS':scope.vcppsId,'X-TAAIB-Signature':signature,
   ...(method==='POST'?{'Content-Type':'application/json','Content-Length':body.length}:{})}};
  const result=await new Promise((resolve,reject)=>{
   let done=false,size=0,chunks=[];const once=err=>{if(!done){done=true;reject(err);}};
   const request=(transport||agent).request(reqParams,response=>{
    response.on('data',buf=>{size+=buf.length;if(size>maxBytes){request.destroy(Error('RESPONSE_TOO_LARGE'));return;}chunks.push(buf)});
    response.on('end',()=>{if(done)return;done=true;
     let json;try{json=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch(_){return reject(Error('INVALID_CALCULATOR_JSON'));}
     if(response.statusCode<200||response.statusCode>299)return reject(Object.assign(Error('CALCULATOR_HTTP_'+response.statusCode),{code:json?.error?.code||'CALCULATOR_HTTP_ERROR'}));
     resolve(json);
    });
   });
   request.setTimeout(timeoutMs,()=>request.destroy(Error('CALCULATOR_TIMEOUT')));
   request.on('error',once);request.end(body);
  });
  return result;
 }
 return Object.freeze({call,
  capabilities:scope=>call('GET','/v1/capabilities',scope),
  selftest:scope=>call('GET','/v1/selftest',scope),
  sparkCapabilities:scope=>call('GET','/v1/spark/capabilities',scope),
  verifySparkFixture:(scope,fixture)=>call('POST','/v1/spark/verify',scope,fixture),
  propose:(scope,path,request)=>call('POST',path,scope,request),
  submitJob:(scope,job)=>call('POST','/v1/jobs',scope,job)});
}
function secretFromCalculatorHmacEnv(){
 if(typeof process.env.CALCULATOR_HMAC!=='string'||process.env.CALCULATOR_HMAC.length<32)fail('SECRET_REQUIRED');
 return Buffer.from(process.env.CALCULATOR_HMAC,'utf8');
}
function createHostCalculatorClient(opts={}){
 const secret=Buffer.isBuffer(opts.secret)?opts.secret:secretFromCalculatorHmacEnv();
 const endpoint=opts.endpoint||process.env.TAAIB_CALC_URL||'http://taaib-calculator:8788/';
 const url=endpoint.endsWith('/')?endpoint:endpoint+'/';
 const allowedHostname=opts.allowedHostname||process.env.TAAIB_CALC_ALLOWED_HOSTNAME||'taaib-calculator';
 return createCalculatorClient({...opts,secret,endpoint:url,allowedHostname});
}
module.exports={createCalculatorClient,createHostCalculatorClient,secretFromCalculatorHmacEnv};
