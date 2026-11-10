'use strict';
const {createStore}=require('./wp07-inactive-store');
function registerWp07(settings,{collection,profiles,sourceHash,runTrustedProbe,runAutomaticProbe,verifyHostProof}={}){
 const missing=[];
 if(typeof settings?.taaibWp07ResolveActor!=='function')missing.push('Existing Keycloak verified actor hook');
 if(typeof settings?.taaibWp07TrustedUiTarget!=='function')missing.push('Existing UI Builder per-client unicast target hook');
 if(!collection||['findOne','findOneAndUpdate','insertOne'].some(k=>typeof collection[k]!=='function'))missing.push('Existing Mongo inactive-candidate collection');
 for(const k of ['aasProfile','identityProfile','telemetryProfile','operationsProfile'])if(!profiles?.[k]||typeof profiles[k]!=='object'||!Object.keys(profiles[k]).length)missing.push('Approved '+k+' aliases');
 if(typeof runTrustedProbe!=='function')missing.push('Independently reviewed host proof lookup');
 if(typeof runAutomaticProbe!=='function')missing.push('Automatic read-only AAS/Keycloak/Timescale/operations preflight dispatcher');
 if(typeof verifyHostProof!=='function')missing.push('Independent source-scoped host-signature verification callback');
 if(!/^[a-f0-9]{64}$/.test(sourceHash||''))missing.push('Verified deployed-source fingerprint');
 if(missing.length)return {registered:false,missing,productionActivation:'STOP'};
 settings.taaibWp07Runtime={resolveActor:settings.taaibWp07ResolveActor,resolveTarget:settings.taaibWp07TrustedUiTarget,
   store:createStore({collection}),profiles,sourceHash,runTrustedProbe,runAutomaticProbe,verifyHostProof};
 return {registered:true,productionActivation:'STOP',writesToProduction:0,
  aliases:Object.fromEntries(Object.entries(profiles).map(([k,v])=>[k,Object.keys(v)]))};
}
module.exports={registerWp07};
