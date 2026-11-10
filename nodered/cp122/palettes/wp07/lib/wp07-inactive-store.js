'use strict';
const KIND='CP122_WP07_INACTIVE_AAS_SECURITY_TELEMETRY';
function fail(code){const e=new Error(code);e.code=code;throw e;}
function createStore({collection,now=()=>new Date().toISOString()}={}){
 if(!collection||['findOne','findOneAndUpdate','insertOne'].some(k=>typeof collection[k]!=='function'))fail('WP07_MONGO_STORE_UNREGISTERED');
 const filter=scope=>{if(!scope?.tenantId||!scope.vcppsId)fail('WP07_SCOPE');return {tenantId:scope.tenantId,vcppsId:scope.vcppsId,kind:KIND};};
 const normalize=d=>{if(!d||!Number.isSafeInteger(d.revision)||d.revision<0||d.productionActivated!==false||!d.candidate||Array.isArray(d.candidate))fail('WP07_STORE_INVALID');return {revision:d.revision,candidate:{...d.candidate}};};
 async function read(scope){const f=filter(scope);let d=await collection.findOne(f);
  if(!d){try{await collection.insertOne({...f,revision:0,candidate:{},productionActivated:false,createdAt:now(),audit:[]});}catch(e){if(e.code!==11000)throw e;}d=await collection.findOne(f);}
  return normalize(d);
 }
 async function stage(scope,revision,candidate,actor){if(!Number.isSafeInteger(revision)||revision<0||!candidate||Array.isArray(candidate)||!actor?.userId)fail('WP07_STAGE_INVALID');
  const result=await collection.findOneAndUpdate({...filter(scope),revision,productionActivated:false},
   {$set:{candidate,updatedAt:now()},$inc:{revision:1},$push:{audit:{$each:[{event:'WP07_PROFILE_EDIT',userId:actor.userId,at:now()}],$slice:-100}}},
   {returnDocument:'after',upsert:false});return normalize(result?.value||result);
 }
 return Object.freeze({read,stage,KIND});
}
module.exports={createStore,KIND};
