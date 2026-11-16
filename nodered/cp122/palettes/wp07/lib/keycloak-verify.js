'use strict';
/** JWT verification using Node built-in crypto; no unsigned decode fallback.
 * JWKS supplied by a trusted server-side resolver, not from browser tokens. */
const crypto=require('node:crypto');
function deny(code){const e=new Error(code);e.code=code;throw e;}
const base64url = v => {if(typeof v!=='string'||!/^[\w-]+$/.test(v)||v.length>100000)deny('JWT_ENCODING');return Buffer.from(v,'base64url');};
function json(b){try{return JSON.parse(b.toString('utf8'));}catch(_){deny('JWT_JSON');}}
function exactScope(v){return typeof v==='string'&&v.length>0&&v.length<=150&&!/[\s\u0000-\u001f]/.test(v);}
function createVerifier({issuer,audience,resolveKeys,isSessionActive,now=()=>Date.now(),clockSkewSec=30,allowedAlgorithms=['RS256','ES256'],maxTokenBytes=16384}={}){
 if(typeof issuer!=='string'||!issuer.startsWith('https://')||typeof audience!=='string'||!audience||
   typeof resolveKeys!=='function'||typeof isSessionActive!=='function'||clockSkewSec<0||clockSkewSec>120)deny('JWT_VERIFIER_CONFIG');
 const allowed=new Set(allowedAlgorithms);
 async function verify(token,{tenantId,vcppsId,requiredRole='smart-manufacturing:engine:configure'}={}){
  if(typeof token!=='string'||Buffer.byteLength(token)>maxTokenBytes)deny('JWT_SIZE');
  const parts=token.split('.');if(parts.length!==3)deny('JWT_STRUCTURE');
  const [head,payload,sig]=parts;const h=json(base64url(head)),p=json(base64url(payload));
  if(!h||h.typ&&h.typ!=='JWT'||!allowed.has(h.alg)||typeof h.kid!=='string'||!h.kid||h.crit||h.jku||h.jwk||h.x5u)deny('JWT_UNAPPROVED_HEADER');
  if(!exactScope(p.sub)||p.iss!==issuer||!(p.aud===audience||(Array.isArray(p.aud)&&p.aud.includes(audience))))deny('JWT_ISSUER_AUDIENCE');
  const n=Math.floor(now()/1000);if(!Number.isSafeInteger(p.exp)||p.exp<=n-clockSkewSec||
      !Number.isSafeInteger(p.iat)||p.iat>n+clockSkewSec||
      p.nbf!==undefined&&(!Number.isSafeInteger(p.nbf)||p.nbf>n+clockSkewSec))deny('JWT_EXPIRED_OR_TIME_INVALID');
  const jwks=await resolveKeys({issuer,kid:h.kid,readOnly:true});
  if(!Array.isArray(jwks)||jwks.length===0)deny('JWKS_UNAVAILABLE');
  const key=jwks.find(k=>k.kid===h.kid&&k.use!=='enc'&&(!k.alg||k.alg===h.alg));
  if(!key||key.kty!==(h.alg==='RS256'?'RSA':'EC'))deny('JWKS_KID_OR_ALG_MISMATCH');
  let pub;try{pub=crypto.createPublicKey({key,format:'jwk'});}catch(_){deny('JWKS_INVALID_PUBLIC_KEY');}
  const signature=base64url(sig);
  const ok=crypto.verify(h.alg==='RS256'?'RSA-SHA256':'sha256',Buffer.from(head+'.'+payload),
    h.alg==='ES256'?{key:pub,dsaEncoding:'ieee-p1363'}:pub,signature);
  if(!ok)deny('JWT_SIGNATURE_INVALID');
  if(!exactScope(tenantId)||!exactScope(vcppsId)||p.tenantId!==tenantId||
     !(Array.isArray(p.vcppsIds)&&p.vcppsIds.includes(vcppsId)))deny('JWT_SCOPE_DENIED');
  const roles=Array.isArray(p.roles)?p.roles:[];
  if(!roles.includes(requiredRole))deny('JWT_ROLE_DENIED');
  if(p.azp!==undefined&&typeof p.azp!=='string')deny('JWT_CLIENT_INVALID');
  const sessionId=p.sid||p.jti;if(!exactScope(sessionId))deny('JWT_SESSION_ID_REQUIRED');
  let isActive=false;try{isActive=await isSessionActive({issuer,subject:p.sub,sessionId,tenantId,vcppsId,readOnly:true});}catch(_){deny('KEYCLOAK_SESSION_CHECK_UNAVAILABLE');}
  if(isActive!==true)deny('KEYCLOAK_SESSION_REVOKED');
  return Object.freeze({verified:true,userId:p.sub,tenantId,vcppsId,permissions:[...roles],authMethod:'KEYCLOAK_JWKS_VERIFIED',
     issuedAt:p.iat,expiresAt:p.exp,tokenPresent:false});
 }
 return Object.freeze({verify});
}
module.exports={createVerifier};
