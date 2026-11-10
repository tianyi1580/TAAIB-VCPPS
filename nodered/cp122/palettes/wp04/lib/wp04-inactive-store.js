'use strict';
/** Dedicated WP04 inactive candidate document in an approved EXISTING MongoDB database.
 * Uses one single-document CAS. Does not create a database, writer or authority.
 * Required unique index: {tenantId:1,vcppsId:1,kind:1}.
 */
const KIND='CP122_WP04_INACTIVE_EVIDENCE_PROFILES';
function createWp04CandidateStore({collection,now=()=>new Date().toISOString()}={}){
 if(!collection||['findOne','findOneAndUpdate','insertOne'].some(k=>typeof collection[k]!=='function'))
  throw Error('WP04_APPROVED_MONGO_COLLECTION_REQUIRED');
 function scopeKey(scope){
  if(!scope||!scope.tenantId||!scope.vcppsId||typeof scope.tenantId!=='string'||typeof scope.vcppsId!=='string')throw Error('WP04_VERIFIED_SCOPE_REQUIRED');
  return {tenantId:scope.tenantId,vcppsId:scope.vcppsId,kind:KIND};
 }
 function response(d){if(!d||!Number.isSafeInteger(d.revision)||d.revision<0||d.productionActivated!==false||!d.candidate||typeof d.candidate!=='object'||Array.isArray(d.candidate))throw Error('WP04_INVALID_INACTIVE_STORE');
  return {revision:d.revision,candidate:{...d.candidate},productionActivated:false};}
 async function read(scope){const key=scopeKey(scope);let d=await collection.findOne(key);
  if(!d){const created={...key,revision:0,candidate:{},journal:[],productionActivated:false,createdAt:now()};
   try{await collection.insertOne(created);}catch(e){if(e?.code!==11000)throw e;}
   d=await collection.findOne(key);
  }
  return response(d);
 }
 async function atomicStage(scope,revision,candidate,event){
  if(!Number.isSafeInteger(revision)||revision<0||!candidate||typeof candidate!=='object'||Array.isArray(candidate)||!event||!event.by||event.event!=='WP04_INACTIVE_PROFILE_SELECTION')throw Error('WP04_INVALID_CANDIDATE_CHANGE');
  const journal={event:event.event,by:event.by,changedFields:event.fields||[],at:event.at};
  const ret=await collection.findOneAndUpdate({...scopeKey(scope),revision,productionActivated:false},
   {$set:{candidate:{...candidate},updatedAt:now()},$inc:{revision:1},$push:{journal:{$each:[journal],$slice:-200}}},
   {returnDocument:'after',upsert:false});
  return response(ret?.value||ret);
 }
 return Object.freeze({read,atomicStage});
}
module.exports={createWp04CandidateStore,KIND};
