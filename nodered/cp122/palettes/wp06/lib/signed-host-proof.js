'use strict';
const crypto=require('node:crypto');
const {deny,stable,checkId,SHA}=require('./contract');
/** Secrets remain in trusted server settings; NEVER exposed to UI Builder. */
function createHostProofAuthority(secret,{now=()=>Date.now(),maxTtlMs=300000}={}){
 const key=Buffer.isBuffer(secret)?secret:Buffer.from(secret||'');
 if(key.length<32)deny('WP06_SHORT_SIGNING_KEY');
 function digest(payload){return crypto.createHmac('sha256',key).update(stable(payload)).digest('hex');}
 function sign(payload){if(!payload||!['MONGO_TRANSACTION','EXISTING_WRITER','HOST_GATE'].includes(payload.type)||
    !SHA.test(payload.sourceHash||'')||!Number.isSafeInteger(payload.issuedAt)||!Number.isSafeInteger(payload.expiresAt)||
    payload.expiresAt<=payload.issuedAt||payload.expiresAt-payload.issuedAt>maxTtlMs)deny('WP06_INVALID_SIGNED_PROOF');
  return {payload:structuredClone(payload),signature:digest(payload)};}
 function verify(token,{type,sourceHash,scope}={}){
  const p=token?.payload;if(!p||typeof token.signature!=='string'||!SHA.test(token.signature)||
    p.type!==type||p.sourceHash!==sourceHash||p.scope?.tenantId!==scope?.tenantId||
    p.scope?.vcppsId!==scope?.vcppsId||!Number.isSafeInteger(p.issuedAt)||!Number.isSafeInteger(p.expiresAt)||
    now()<p.issuedAt||now()>p.expiresAt||p.expiresAt-p.issuedAt>maxTtlMs)return false;
  const actual=Buffer.from(token.signature,'hex'),expected=Buffer.from(digest(p),'hex');
  return actual.length===expected.length&&crypto.timingSafeEqual(actual,expected);
 }
 return Object.freeze({sign,verify});
}
module.exports={createHostProofAuthority};
