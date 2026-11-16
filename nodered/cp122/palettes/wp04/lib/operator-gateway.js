'use strict';
/** CP08 read-only, token-scoped UIBUILDER gateway. Calls only explicitly configured host hooks.
 * Deliberately never writes production, AAS or telemetry, and never invents evidence.
 */
const {VIEWS,OPERATIONS,validateView,validateManifest,failure,safeId}=require('./operator-projections-v2');
const MAX_PAGE=100;
function createGateway({resolveActor,readEvidence,trustedTarget,runAnalysis,authorizeAnalysis,allowSyntheticFixture=false,now=()=>Date.now(),logger}={}){
 if(typeof resolveActor!=='function'||typeof trustedTarget!=='function')failure('CP08_AUTH_HOOK','Trusted Keycloak resolver and socket router are mandatory');
 const replies=new Map();
 async function handle(msg){
  if(msg?.topic!=='taaib.operator.request')return null;
  const raw=msg.payload;
  const requestId=raw?.requestId;
  // Untrusted correlation IDs MUST be bounded; no other browser scope identifiers are accepted.
  const rid=typeof requestId==='string'&&/^[a-zA-Z0-9_.-]{5,100}$/.test(requestId)?requestId:'invalid';
  const target=trustedTarget(msg);if(typeof target!=='string'||!target) return null;
  const reply={topic:'taaib.operator.reply',_socketId:target,payload:{requestId:rid,ok:false}};
  try{
   const actor=await resolveActor(msg); // backed by Keycloak and stored vCPPS ownership, never URL claims
   if(!actor||!safeId(actor.tenantId)||!safeId(actor.vcppsId)||!actor.permissions?.includes('smart-manufacturing:engine:read'))
    failure('CP08_ACCESS_DENIED','Verified vCPPS access required');
   const scope={tenantId:actor.tenantId,vcppsId:actor.vcppsId};
   if(!OPERATIONS.includes(raw?.operation))failure('CP08_OPERATION','Operation not allowed');
   const op=raw.operation;
   const view=raw.view;
   if(op!=='manifest'&&!VIEWS.includes(view))failure('CP08_VIEW','Valid workbench required');
   const areaId=raw.areaId===undefined?undefined:raw.areaId;
   if(areaId!==undefined&&!safeId(areaId))failure('CP08_AREA','Invalid process-area selector');
   if(op==='manifest'||op==='view'||op==='detail'){
    if(typeof readEvidence!=='function')failure('CP08_NOT_MAPPED','Trusted read-only production evidence adapter not configured');
    const take=Number.isSafeInteger(raw.take)?Math.max(1,Math.min(MAX_PAGE,raw.take)):40;
    const cursor=typeof raw.cursor==='string'&&raw.cursor.length<=128?raw.cursor:null;
    const r=await readEvidence({actor,scope,operation:op,view,areaId,take,cursor,
      readOnly:true,includeRawTelemetry:false,noProductionWrites:true});
    if(op==='manifest')reply.payload.result=validateManifest(r,scope,now());
    else { if(r?.meta?.source==='NONLIVE_TEST'&&!allowSyntheticFixture)failure('CP08_NONLIVE_SOURCE','Non-live test data is not a production read model');reply.payload.result=validateView(view,r,scope,now()); }
   }else{
    // Analysis is not a PLC command. Host must independently attest permissions,
    // candidate model and a purely isolated U4/U5 worker boundary.
    if(typeof runAnalysis!=='function'||typeof authorizeAnalysis!=='function')failure('CP08_ANALYSIS_DISABLED','Approved isolated analysis adapter unavailable');
    if(!['u4','u5'].includes(view))failure('CP08_OPERATION','Only calibration/scenario analysis allowed');
    if(!await authorizeAnalysis({actor,scope,view,operation:op,readOnlyProduction:true}))failure('CP08_ANALYSIS_DENIED','Approved isolated analysis entitlement missing');
    const jobId=raw.jobId;if(op==='cancelAnalysis'&&!safeId(jobId))failure('CP08_JOB','Valid job ID required');
    if(op==='submitAnalysis'&&(!safeId(raw.candidateId)||!raw.confirmed))failure('CP08_APPROVAL','Reviewed candidate and explicit confirmation required');
    const r=await runAnalysis({actor,scope,view,operation:op,
       candidateId:op==='submitAnalysis'?raw.candidateId:undefined,jobId:op==='cancelAnalysis'?jobId:undefined,
       noProductionWrites:true,noPhysicalIO:true,noAASWrites:true});
    if(!r||r.tenantId!==scope.tenantId||r.vcppsId!==scope.vcppsId||!safeId(r.jobId)||
       !['QUEUED','RUNNING','CANCELLED','CANCELLATION_REQUESTED'].includes(r.status))failure('CP08_JOB','Invalid scoped analysis acknowledgment');
    reply.payload.result={jobId:r.jobId,status:r.status,view};
   }
   reply.payload.ok=true;
  }catch(e){reply.payload.error={code:e.code||'CP08_UNAVAILABLE',message:e.code?e.message:'Host evidence unavailable'};
    if(typeof logger?.warn==='function')logger.warn('[CP08 operator] '+(e.code||'UNKNOWN'));
  }
  return reply;
 }
 return Object.freeze({handle});
}
module.exports={createGateway};
