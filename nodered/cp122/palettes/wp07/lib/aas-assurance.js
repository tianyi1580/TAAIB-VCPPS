'use strict';
/** Read-only revision- and source-scoped AAS rebind assurance. It does NOT
 * perform the structural change, create assets, or resume the Node-RED run. */
const crypto = require('node:crypto');
const {withDeadline}=require('./deadline');
const sha = v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
function invalid(code){const e=new Error(code);e.code=code;throw e;}
const PATHS=new Set(['FRONTEND_COPY_SAVE_AS_NEW','SMART_MANUFACTURING_CORRECTION']);
const ID=/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,150}$/;
function assertScope(scope){if(!scope||!ID.test(scope.tenantId||'')||!ID.test(scope.vcppsId||''))invalid('AAS_SCOPE_INVALID');}
function validateBindings(bindings,{limit=20000}={}){
 if(!Array.isArray(bindings)||bindings.length===0||bindings.length>limit)invalid('AAS_BINDING_COUNT');
 const names=new Set();
 for(const x of bindings){
  if(!x||typeof x!=='object'||!ID.test(x.assetId||'')||!ID.test(x.submodelId||'')||
    !ID.test(x.bindingId||'')||!['machine','sensor','actuator','plc','processArea','stream','group','bp','ambp'].includes(x.kind)||
    typeof x.deleted!=='boolean')invalid('AAS_BINDING_INVALID');
  const id=x.kind+'|'+x.assetId+'|'+x.submodelId+'|'+x.bindingId;
  if(names.has(id))invalid('AAS_DUPLICATE_BINDING');names.add(id);
 }
 return {count:bindings.length,sha256:sha(bindings)};
}
function createAssurance({readCommitted,readBaSyx,readModelBindings,checkRunPin,checkCacheState,checkDownstreamRebind,checkEditWorkflow,now=()=>Date.now(),maxAgeMs=300000,timeoutMs=5000}={}){
 const all=[readCommitted,readBaSyx,readModelBindings,checkRunPin,checkCacheState,checkDownstreamRebind,checkEditWorkflow];
 if(all.some(x=>typeof x!=='function'))invalid('AAS_HOST_HOOKS_UNREGISTERED');
 async function inspect({scope,actor,sourceHash,expected,readOnly=true}){
  assertScope(scope);
  if(readOnly!==true||!actor?.verified||actor.tenantId!==scope.tenantId||actor.vcppsId!==scope.vcppsId||
      !actor.permissions?.includes('smart-manufacturing:engine:configure'))invalid('AAS_ACCESS_DENIED');
  if(!/^[a-f0-9]{64}$/.test(sourceHash||''))invalid('AAS_SOURCE_HASH');
  if(!expected||!PATHS.has(expected.path)||!ID.test(expected.scaffoldRevision||'')||
    !ID.test(expected.operationalRevision||'')||!ID.test(expected.modelRevision||''))invalid('AAS_EXPECTED_REVISION');
  const [committed,basxy,bindings,pin,cache,consumer,edit]=await withDeadline(signal=>Promise.all([
    readCommitted({scope,actor,readOnly:true,signal}),readBaSyx({scope,actor,readOnly:true,signal}),
    readModelBindings({scope,actor,readOnly:true,signal}),checkRunPin({scope,actor,readOnly:true,signal}),
    checkCacheState({scope,actor,readOnly:true,signal}),checkDownstreamRebind({scope,actor,readOnly:true,signal}),
    checkEditWorkflow({scope,actor,path:expected.path,readOnly:true,signal})]),timeoutMs,'AAS_PROBE_TIMEOUT');
  const details=[];
  if(committed?.source!=='TRUSTED_HOST'||committed.scaffoldRevision!==expected.scaffoldRevision||committed.operationalRevision!==expected.operationalRevision)details.push('AAS_COMMITTED_REVISION_MISMATCH');
  if(basxy?.source!=='APPROVED_BASYX'||basxy.modelRevision!==expected.modelRevision||basxy.submodelsSynchronized!==true)details.push('AAS_BASYX_SYNC_UNVERIFIED');
  let digest;try{digest=validateBindings(bindings?.items);}catch(e){details.push(e.code||'AAS_BINDINGS_INVALID');}
  if(!bindings?.allResolved||!bindings?.noShadowAssets||bindings?.modelRevision!==expected.modelRevision)details.push('AAS_BINDINGS_STALE_OR_SHADOW');
  if(pin?.source!=='TRUSTED_NODE_RED'||pin?.scaffoldRevision!==expected.scaffoldRevision||pin?.operationalRevision!==expected.operationalRevision||pin?.inflightStaleAccepted!==false)details.push('AAS_RUN_REVISION_NOT_PINNED');
  if(cache?.calculatorRevision!==expected.operationalRevision||cache?.invalidatedOldRevisions!==true||cache?.scenarioInvalidationVerified!==true)details.push('AAS_CALCULATOR_CACHE_UNVERIFIED');
  if(consumer?.allEightReviewed!==true||consumer?.sourceHash!==sourceHash)details.push('AAS_DOWNSTREAM_BINDING_UNVERIFIED');
  if(edit?.path!==expected.path||edit?.approvedWorkflow!==true||edit?.structuralEditWasGoverned!==true)details.push('AAS_EDIT_WORKFLOW_UNVERIFIED');
  const proofs=[committed,basxy,bindings,pin,cache,consumer,edit];
  for(const proof of proofs){const t=Date.parse(proof?.observedAt||'');if(!Number.isFinite(t)||t>now()||now()-t>maxAgeMs){details.push('AAS_HOST_EVIDENCE_STALE');break;}}
  return {status:details.length?'BLOCKED':'READY_FOR_INDEPENDENT_HOST_ACCEPTANCE',sourceHash,scope,
    bindingCount:digest?.count??null,bindingsSha256:digest?.sha256??null,checks:details,readOnly:true,
    runResumed:false,configurationWritten:false,aasWritten:false,physicalIOWritten:false};
 }
 return Object.freeze({inspect});
}
module.exports={createAssurance,validateBindings};
