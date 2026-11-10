'use strict';
const {createFinalReadiness,resolveScope}=require('./final-readiness');
const DEFAULT_SETTINGS=['releaseProfile','industrialEvidenceProfile','recoveryProfile'];
function reject(c){const e=new Error(c);e.code=c;throw e}
function createWp08Service({catalog,sourceHash,profiles,store,resolveActor,lookupEvidence,verifyHostProof,now}={}){
 if(typeof resolveActor!=='function'||typeof store?.get!=='function'||typeof store?.compareAndSwap!=='function'||
   !profiles||!DEFAULT_SETTINGS.every(k=>Array.isArray(profiles[k]))||
   DEFAULT_SETTINGS.some(k=>profiles[k].length>100||profiles[k].some(v=>typeof v!=='string'||v.length>120)))reject('WP08_HOST_DEPENDENCIES_REQUIRED');
 const readiness=createFinalReadiness({catalog,sourceHash,lookupEvidence,verifyHostProof,now});
 async function handle(req,transport){
  if(!req||typeof req!=='object'||!['discover','continue'].includes(req.operation)||req.activate||req.verified||req.hostEvidence)reject('WP08_FORBIDDEN_OPERATION');
  const actor=await resolveActor(transport);
  const scope=resolveScope(actor);
  const key={...scope,documentType:'taaib.cp122.wp08.inactive'};
  let record=await store.get(key);
  if(!record)record={revision:0,candidate:{},active:false};
  if(record.active)reject('WP08_ACTIVE_CONFIG_NOT_SUPPORTED');
  if(req.operation==='continue'){
   if(!Number.isSafeInteger(req.expectedRevision)||req.expectedRevision!==record.revision||!req.patch||typeof req.patch!=='object'||Array.isArray(req.patch))reject('WP08_STALE_OR_INVALID_CANDIDATE');
   const fields=Object.keys(req.patch);
   if(fields.some(k=>!DEFAULT_SETTINGS.includes(k)))reject('WP08_UNKNOWN_CONFIG_FIELD');
   const candidate={...record.candidate};
   for(const k of fields){const v=req.patch[k];if(!profiles[k].includes(v))reject('WP08_UNAPPROVED_CONFIGURATION_ALIAS');candidate[k]=v;}
   await store.compareAndSwap(key,record.revision,{revision:record.revision+1,candidate,active:false,sourceHash});
   record={revision:record.revision+1,candidate,active:false};
  }
  const verdict=await readiness.inspect(actor);
  return {...verdict,revision:record.revision,candidate:record.candidate,
    approvedAliases:Object.fromEntries(DEFAULT_SETTINGS.map(k=>[k,profiles[k]])),
    manualCompletion:'Choose only approved existing profile references and press Continue; signed proof is supplied only by trusted host test adapters.',
    automaticRechecks:'All 54 evidence requirements are re-read after every Continue; no browser pass flags accepted.',
    productionActivation:'STOP'};
 }
 return Object.freeze({handle});
}
module.exports={createWp08Service};
