'use strict';
/** CP12.2 WP08 — source-pinned, independently attested completion evidence.
 * No method changes live simulation or activates advanced mode. A positive
 * preflight or a submitted flag can NEVER be counted as host VERIFIED.
 */
const crypto=require('node:crypto');
const DEFAULT_MAX_AGE_MS=24*60*60*1000;
const SHA=/^[a-f0-9]{64}$/;
function reject(code){const e=new Error(code);e.code=code;throw e}
function boundedId(x){return typeof x==='string'&&x.length>0&&x.length<=160&&!/[\x00-\x1f]/.test(x)}
function resolveScope(actor){
 if(!actor||!boundedId(actor.tenantId)||!boundedId(actor.vcppsId)||!boundedId(actor.userId)||actor.authorized!==true||actor.isAdmin!==true)reject('WP08_TRUSTED_ADMIN_REQUIRED');
 return {tenantId:actor.tenantId,vcppsId:actor.vcppsId};
}
function verifyStaticEvidence(e,c,scope,sourceHash,now,maxAge){
 if(!e||e.checkId!==c.id||e.scope?.tenantId!==scope.tenantId||e.scope?.vcppsId!==scope.vcppsId||e.sourceHash!==sourceHash||
    e.result!=='PASS'||e.acceptance==='FIXTURE'||e.kind!=='REAL_HOST'||e.independentApproval!==true||
    !boundedId(e.authorId)||!boundedId(e.reviewerId)||e.authorId===e.reviewerId||!SHA.test(e.evidenceHash||'')||
    !boundedId(e.attestationId)||!boundedId(e.runId)||!boundedId(e.aasRevision)||
    !boundedId(e.configHash)||!boundedId(e.kernelVersion)||!boundedId(e.releaseEpoch))return false;
 const when=Date.parse(e.issuedAt);return Number.isFinite(when)&&now>=when&&now-when<=maxAge;
}
function createFinalReadiness({catalog,sourceHash,lookupEvidence,verifyHostProof,now=()=>Date.now(),maxAgeMs=DEFAULT_MAX_AGE_MS,probeTimeoutMs=1400}={}){
 if(!Array.isArray(catalog)||catalog.length!==54||new Set(catalog.map(c=>c.id)).size!==54||
  catalog.filter(c=>c.category==='EDGE_CASE').length!==40||catalog.filter(c=>c.category==='INDUSTRY').length!==5||
  catalog.filter(c=>c.category==='HOST_GATE').length!==9||!SHA.test(sourceHash||'')||
  typeof lookupEvidence!=='function'||typeof verifyHostProof!=='function')reject('WP08_DEPENDENCY_OR_CATALOG_MISSING');
 if(!Number.isSafeInteger(probeTimeoutMs)||probeTimeoutMs<100||probeTimeoutMs>10000)reject('WP08_PROBE_DEADLINE_INVALID');
 async function bounded(promise){let timer;try{return await Promise.race([promise,new Promise((_,bad)=>{timer=setTimeout(()=>bad(Error('WP08_PROBE_TIMEOUT')),probeTimeoutMs)})]);}finally{if(timer)clearTimeout(timer);}}
 async function checkOne(c,scope){
  try{
   const evidence=await bounded(Promise.resolve().then(()=>lookupEvidence({id:c.id,category:c.category,scope,sourceHash,readOnly:true})));
   if(!verifyStaticEvidence(evidence,c,scope,sourceHash,now(),maxAgeMs))return {id:c.id,category:c.category,label:c.label,status:'BLOCKED',reason:'MISSING_OR_STALE_INDEPENDENT_HOST_EVIDENCE'};
   const ok=await bounded(Promise.resolve().then(()=>verifyHostProof(evidence,{checkId:c.id,scope,sourceHash,evidenceHash:evidence.evidenceHash})));
   if(ok!==true)return {id:c.id,category:c.category,label:c.label,status:'BLOCKED',reason:'HOST_PROOF_SIGNATURE_UNVERIFIED'};
   return {id:c.id,category:c.category,label:c.label,status:'VERIFIED',reason:'SIGNED_INDEPENDENT_SOURCE_SCOPED_HOST_PROOF'};
  }catch(err){return {id:c.id,category:c.category,label:c.label,status:'BLOCKED',reason:'HOST_PROBE_UNAVAILABLE'};}
 }
 async function inspect(actor){
  const scope=resolveScope(actor);
  // Bounded concurrency: never request all 54 host checks at once.
  const results=[];
  for(let i=0;i<catalog.length;i+=9){results.push(...await Promise.all(catalog.slice(i,i+9).map(c=>checkOne(c,scope))));}
  const count=category=>results.filter(r=>r.category===category&&r.status==='VERIFIED').length;
  const passed=count('EDGE_CASE')===40&&count('INDUSTRY')===5&&count('HOST_GATE')===9;
  return {schema:'taaib.cp122.wp08.readiness/1',scope,sourceHash,status:passed?'HOST_EVIDENCE_COMPLETE_PENDING_GOVERNED_ACTIVATION':'STOP',
    tally:{cases:count('EDGE_CASE'),caseTotal:40,industries:count('INDUSTRY'),industryTotal:5,gates:count('HOST_GATE'),gateTotal:9},
    requirements:results,productionActivationRequested:false,sourceOnlyVerificationIsHostAcceptance:false};
 }
 return Object.freeze({inspect,requirements:catalog.map(c=>({id:c.id,category:c.category,requirement:c.requirement}))});
}
module.exports={createFinalReadiness,resolveScope,verifyStaticEvidence};
