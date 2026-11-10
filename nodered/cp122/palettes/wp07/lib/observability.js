'use strict';
const crypto=require('node:crypto');
const KEY_RE=/password|secret|private|token|authorization|cookie|apiKey|rawPayload|sensitive|credential/i;
function fail(code){const e=new Error(code);e.code=code;throw e;}
function sanitize(src,level=0){
 if(level>8)return '[DEPTH_LIMIT]';
 if(src===null||['boolean','number','string'].includes(typeof src))return typeof src==='string'?src.slice(0,1000).replace(/Bearer\s+[A-Za-z0-9_.-]+/gi,'Bearer [REDACTED]').replace(/(password|secret|token|api[_-]?key)\s*[=:]\s*[^\s;,]+/gi,'$1=[REDACTED]'):src;
 if(Array.isArray(src))return src.slice(0,100).map(x=>sanitize(x,level+1));
 if(typeof src!=='object')return '[OMITTED]';
 return Object.fromEntries(Object.entries(src).slice(0,100).map(([k,v])=>[k,KEY_RE.test(k)?'[REDACTED]':sanitize(v,level+1)]));
}
function stable(v){if(Array.isArray(v))return '['+v.map(stable).join(',')+']';if(v&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stable(v[k])).join(',')+'}';return JSON.stringify(v);}
function createEvidence({secret,sourceHash,now=()=>Date.now(),ttlMs=300000}={}){
 if(!Buffer.isBuffer(secret)||secret.length<32||!/^[0-9a-f]{64}$/.test(sourceHash||''))fail('AUDIT_CONFIG_UNVERIFIED');
 const sign=p=>crypto.createHmac('sha256',secret).update(stable(p)).digest('hex');
 function issue({scope,actor,event,details}={}){
  if(!actor?.verified||actor.tenantId!==scope?.tenantId||actor.vcppsId!==scope?.vcppsId||
    !/^[A-Z][A-Z0-9_.:-]{4,90}$/.test(event||''))fail('AUDIT_ACCESS_OR_EVENT');
  const envelope={schema:'taaib.cp122.wp07.evidence/1',sourceHash,scope:{tenantId:scope.tenantId,vcppsId:scope.vcppsId},
    actorHash:crypto.createHash('sha256').update(String(actor.userId)).digest('hex'),event,issuedAt:now(),details:sanitize(details)};
  return {envelope,signature:sign(envelope)};
 }
 function verify(sealed,{scope}={}){
  if(!sealed||typeof sealed.signature!=='string'||!/^[a-f0-9]{64}$/.test(sealed.signature)||
    sealed.envelope?.sourceHash!==sourceHash||sealed.envelope?.scope?.tenantId!==scope?.tenantId||sealed.envelope?.scope?.vcppsId!==scope?.vcppsId||
    !Number.isSafeInteger(sealed.envelope?.issuedAt)||sealed.envelope.issuedAt>now()||now()-sealed.envelope.issuedAt>ttlMs)fail('AUDIT_EXPIRED_SCOPE_OR_SOURCE');
  const a=Buffer.from(sign(sealed.envelope),'hex'),b=Buffer.from(sealed.signature,'hex');
  if(!crypto.timingSafeEqual(a,b))fail('AUDIT_SIGNATURE_INVALID');return true;
 }
 return Object.freeze({issue,verify});
}
module.exports={createEvidence,sanitize};
