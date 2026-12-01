'use strict';
/**
 * Fail-closed bridge to Marek's EXISTING server-authenticated Node-RED host.
 * verifyAuthenticatedSession MUST read only server-trusted session data; it MUST NOT
 * accept browser-supplied msg.payload.user/role, unsigned JWTs, or _uib.clientId.
 * Host deployer is responsible for binding authenticated sessions to socket/client IDs.
 */
const {assert,safeId,plain,EngineError}=require('../src/util');
const PERMISSION={
 health:'engine.read',snapshot:'engine.read',inspect:'engine.read',uiQuery:'engine.read',readTelemetry:'engine.storage',
 validate:'engine.configure',load:'engine.configure',uiValidateCurrent:'engine.configure',activate:'engine.activate',
 createRun:'engine.control',start:'engine.control',pause:'engine.control',resume:'engine.control',stop:'engine.control',step:'engine.control',
 replay:'engine.replay',checkpoint:'engine.recovery',restore:'engine.recovery',
 ackTelemetry:'engine.storage',telemetryPublish:'engine.storage'
};
function createHostHooks({verifyAuthenticatedSession,checkPermission,readCurrentConfiguration}={}){
 assert(typeof verifyAuthenticatedSession==='function','HOST_INVALID','Trusted server-side session verifier is required');
 assert(typeof checkPermission==='function','HOST_INVALID','Server-side permission evaluator is required');
 assert(typeof readCurrentConfiguration==='function','HOST_INVALID','Authoritative configuration reader is required');
 async function scopeSession(msg,operation){
   assert(plain(msg)&&plain(msg.payload),'HOST_REQUEST','Engine request required');
   assert(Object.hasOwn(PERMISSION,operation),'HOST_OPERATION','Unrecognized operation');
   // Callback MUST verify evidence independent of browser-provided msg fields.
   const s=await verifyAuthenticatedSession({msg,operation});
   assert(plain(s)&&typeof s.principalId==='string'&&s.principalId.length>0,'HOST_AUTH','Unverified host principal');
   // Require a strongly scoped session from existing host authority.
   assert(typeof s.tenantId==='string'&&Array.isArray(s.vcppsIds),'HOST_SCOPE','Host session missing authorized scope');
   const tenantId=safeId(s.tenantId,'host.tenantId');
   const vcppsId=safeId(msg.payload.vcppsId,'vcppsId');
   if(msg.payload.tenantId!==tenantId||!s.vcppsIds.includes(vcppsId))
     throw new EngineError('HOST_SCOPE_DENIED','Requested tenant/vCPPS outside authenticated membership');
   const allowed=await checkPermission({principalId:s.principalId,tenantId,vcppsId,operation,permission:PERMISSION[operation],session:s});
   assert(allowed===true,'HOST_PERMISSION_DENIED','Operation not permitted by existing host RBAC');
   return {session:s,tenantId,vcppsId};
 }
 return {
   taaibEngineAuthorize:async ({msg,operation})=>{try{await scopeSession(msg,operation);return true;}catch(_){return false;}},
   taaibEngineUiRoute:async ({msg,operation})=>{
     try {
       const {session}=await scopeSession(msg,operation);
       if(msg.topic!=='taaib.engine.ui.request')return null;
       // Authenticated server registry is the source of the recipient; never _uib from request.
       const clientId=session.verifiedClientId;
       if(typeof clientId!=='string'||!(/^[A-Za-z0-9_-]{1,128}$/).test(clientId))return null;
       return {clientId};
     }catch(_){return null;}
   },
   taaibEngineResolveConfiguration:async ({msg,tenantId,vcppsId})=>{
     const ctx=await scopeSession(msg,'uiValidateCurrent');
     assert(ctx.tenantId===tenantId&&ctx.vcppsId===vcppsId,'HOST_SCOPE_DENIED','Mismatched configuration scope');
     const result=await readCurrentConfiguration({tenantId,vcppsId,principalId:ctx.session.principalId});
     assert(plain(result),'HOST_CONFIG_INVALID','Trusted configuration source returned no model');
     return result;
   }
 };
}
module.exports={PERMISSION,createHostHooks};
