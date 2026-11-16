'use strict';
/** WP05 is deliberately isolated from WP03/WP04 inactive profiles. */
const KIND='CP122_WP05_INACTIVE_CALCULATOR_PROFILES';
function createStore({collection,now=()=>new Date().toISOString()}={}){
 if(!collection||['findOne','findOneAndUpdate','insertOne'].some(k=>typeof collection[k]!=='function'))throw Error('WP05_MONGO_CAS_REQUIRED');
 function key(scope){if(!scope||!scope.tenantId||!scope.vcppsId)throw Error('WP05_SCOPE_REQUIRED');return {tenantId:scope.tenantId,vcppsId:scope.vcppsId,kind:KIND};}
 function valid(d){if(!d||!Number.isSafeInteger(d.revision)||d.revision<0||!d.candidate||d.productionActivated!==false)throw Error('WP05_INACTIVE_DOCUMENT_REQUIRED');return {revision:d.revision,candidate:{...d.candidate}};}
 async function read(scope){const k=key(scope);let d=await collection.findOne(k);
  if(!d){try{await collection.insertOne({...k,candidate:{},revision:0,journal:[],createdAt:now(),productionActivated:false});}catch(e){if(e.code!==11000)throw e;}d=await collection.findOne(k);}
  return valid(d);
 }
 async function atomicStage(scope,rev,candidate,event){
  if(!Number.isSafeInteger(rev)||rev<0||!candidate||Array.isArray(candidate)||typeof candidate!=='object'||event?.event!=='WP05_INACTIVE_PROFILE_SELECTION'||!event.by)throw Error('WP05_CHANGE_REJECTED');
  const ret=await collection.findOneAndUpdate({...key(scope),revision:rev,productionActivated:false},
   {$set:{candidate:{...candidate},updatedAt:now()},$inc:{revision:1},$push:{journal:{$each:[{event:event.event,by:event.by,at:now()}],$slice:-200}}},
   {returnDocument:'after',upsert:false});
  return valid(ret?.value||ret);
 }
 return Object.freeze({read,atomicStage});
}
module.exports={createStore,KIND};
