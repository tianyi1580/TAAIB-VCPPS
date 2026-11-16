'use strict';
const {createStore}=require('./wp06-inactive-store'),{createGuidedService}=require('./wp06-guided-service');
function registerWp06(settings,{collection,profiles,sourceHash,readMongoTopology,runTrustedProbe}={}){
 const missing=[];if(typeof settings?.taaibWp06ResolveActor!=='function')missing.push('Trusted existing Keycloak actor hook');
 if(typeof settings?.taaibWp06TrustedUiTarget!=='function')missing.push('Existing UI Builder scoped session hook');
 if(!collection||['findOne','findOneAndUpdate','insertOne'].some(k=>typeof collection[k]!=='function'))missing.push('Approved existing Mongo inactive-candidate collection');
 for(const k of ['mongoProfile','writerProfile','consumerProfile','recoveryProfile'])if(!profiles?.[k]||typeof profiles[k]!=='object')missing.push('Registered '+k+' aliases');
 if(typeof readMongoTopology!=='function')missing.push('Read-only live Mongo topology/index probe');
 if(typeof runTrustedProbe!=='function')missing.push('Trusted source/consumer/transaction/recovery host probe');
 if(!/^[a-f0-9]{64}$/.test(sourceHash||''))missing.push('Current source hash');
 if(missing.length)return {registered:false,missing,productionActivation:'STOP'};
 const runtime={resolveActor:settings.taaibWp06ResolveActor,resolveTarget:settings.taaibWp06TrustedUiTarget,
   store:createStore({collection}),profiles,sourceHash,readMongoTopology,runTrustedProbe};
 settings.taaibWp06Runtime=runtime;
 // No authorizing commit/outbox objects are installed by this dashboard registration.
 return {registered:true,productionActivation:'STOP',productionWrites:0,configuredAliases:Object.fromEntries(Object.entries(profiles).map(([k,v])=>[k,Object.keys(v)]))};
}
module.exports={registerWp06};
