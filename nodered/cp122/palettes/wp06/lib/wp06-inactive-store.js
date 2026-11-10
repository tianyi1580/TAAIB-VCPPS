'use strict';
const KIND='CP122_WP06_INACTIVE_PRODUCTION_INTEGRITY';
function createStore({collection,now=()=>new Date().toISOString()}={}){
 if(!collection||['findOne','findOneAndUpdate','insertOne'].some(k=>typeof collection[k]!=='function'))throw Error('WP06_INACTIVE_MONGO_STORE_REQUIRED');
 function filter(scope){if(!scope?.tenantId||!scope?.vcppsId)throw Error('WP06_SCOPE');return {tenantId:scope.tenantId,vcppsId:scope.vcppsId,kind:KIND};}
 function normalize(doc){if(!doc||!Number.isSafeInteger(doc.revision)||doc.productionActivated!==false||!doc.candidate||Array.isArray(doc.candidate))throw Error('WP06_INACTIVE_REVISION_REQUIRED');return {revision:doc.revision,candidate:{...doc.candidate}};}
 async function read(scope){const f=filter(scope);let d=await collection.findOne(f);
  if(!d){try{await collection.insertOne({...f,revision:0,candidate:{},productionActivated:false,createdAt:now(),audit:[]});}catch(e){if(e.code!==11000)throw e;}d=await collection.findOne(f);}
  return normalize(d);
 }
 async function stage(scope,revision,candidate,actor){if(!Number.isSafeInteger(revision)||revision<0||!actor?.userId||!candidate||typeof candidate!=='object'||Array.isArray(candidate))throw Error('WP06_INVALID_STAGE');
  const result=await collection.findOneAndUpdate({...filter(scope),revision,productionActivated:false},
   {$set:{candidate,updatedAt:now()},$inc:{revision:1},$push:{audit:{$each:[{type:'INACTIVE_PROFILE_CHANGE',by:actor.userId,at:now()}],$slice:-100}}},
   {returnDocument:'after',upsert:false});return normalize(result?.value||result);
 }
 return Object.freeze({read,stage,KIND});
}
module.exports={createStore,KIND};
