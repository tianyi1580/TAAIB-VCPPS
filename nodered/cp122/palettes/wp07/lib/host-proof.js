'use strict';
/** Verify independently recorded host acceptance, HMAC signed by protected
 * existing platform review service. It does NOT issue approval or signatures. */
const crypto=require('node:crypto');
function invalid(code){const e=new Error(code);e.code=code;throw e;}
function canon(v){if(Array.isArray(v))return '['+v.map(canon).join(',')+']';if(v&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canon(v[k])).join(',')+'}';return JSON.stringify(v);}
function createHostProofVerifier({getSecret,now=()=>Date.now(),maxAgeMs=300000}={}){
 if(typeof getSecret!=='function')invalid('HOST_PROOF_VERIFIER_MISSING_SECRET_STORE');
 return async function verifyHostProof({proof,scope,sourceHash,checkId}={}){
  if(!proof||typeof proof!=='object'||!proof.seal||typeof proof.seal!=='object')return false;
  const p=proof.seal;
  if(proof.evidenceHash!==p.evidenceHash||proof.sourceHash!==p.sourceHash||proof.status!==p.status||
     proof.scope?.tenantId!==p.tenantId||proof.scope?.vcppsId!==p.vcppsId||
     proof.source!=='TRUSTED_DEPLOYED_HOST'||proof.fixtureOnly!==false||proof.actualHostAccepted!==true||
     proof.reviewed!==true||proof.independentReviewer!==true||
     !Number.isFinite(Date.parse(proof.observedAt||''))||Math.abs(Date.parse(proof.observedAt)-p.issuedAt)>30000)return false;
  if(p.checkId!==checkId||p.tenantId!==scope?.tenantId||p.vcppsId!==scope?.vcppsId||p.sourceHash!==sourceHash||
     p.status!=='VERIFIED'||p.environment!=='DEPLOYED_HOST'||p.fixtureOnly!==false||
     typeof p.reviewerId!=='string'||!p.reviewerId||p.reviewerId===p.authorId||!p.reviewerRole?.includes('independent-acceptance')||
     !/^[a-f0-9]{64}$/.test(p.evidenceHash||'')||!Number.isSafeInteger(p.issuedAt)||p.issuedAt>now()||now()-p.issuedAt>maxAgeMs)return false;
  const key=await getSecret({checkId,readOnly:true});
  if(!Buffer.isBuffer(key)||key.length<32)return false;
  const expected=crypto.createHmac('sha256',key).update(canon(p)).digest('hex');
  if(!/^[a-f0-9]{64}$/.test(proof.signature||''))return false;
  return crypto.timingSafeEqual(Buffer.from(proof.signature,'hex'),Buffer.from(expected,'hex'));
 };
}
module.exports={createHostProofVerifier};
