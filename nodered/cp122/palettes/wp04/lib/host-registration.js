'use strict';
/* Direct reuse of EXISTING platform Keycloak, UIBUILDER, Mongo and evidence stores.
 * Never creates a new IAM system, new database or production writer.
 */
const {createTrustedOperatorReader}=require('./trusted-evidence-bridge');
const {createWp04CandidateStore}=require('./wp04-inactive-store');
const {VIEWS}=require('./startup-readiness');
const REQUIRED=Object.freeze({actor:'taaibWp04ResolveActor',target:'taaibWp04TrustedUiTarget',manifest:'taaibWp04ReadManifest',baseline:'taaibWp04ReadBaseline',sources:'taaibWp04ReadSourceDocuments',attest:'taaibWp04VerifyEvidenceAttestation'});
function registerWp04OnExistingSettings(settings,{profileRegistry,candidateCollection}={}){
 if(!settings||typeof settings!=='object')throw Error('TRUSTED_SETTINGS_REQUIRED');
 const missing=Object.values(REQUIRED).filter(name=>typeof settings[name]!=='function');
 if(!candidateCollection||typeof candidateCollection.findOne!=='function'||typeof candidateCollection.findOneAndUpdate!=='function'||typeof candidateCollection.insertOne!=='function')missing.push('approved WP04 inactive CAS collection');
 if(!profileRegistry||VIEWS.some(v=>!profileRegistry[v]||typeof profileRegistry[v]!=='object'))missing.push('five host-approved evidence profile alias catalogs');
 if(missing.length)return {registered:false,missingTrustedHooks:missing,productionActivation:'STOP'};
 const read=createTrustedOperatorReader({
  readManifest:settings[REQUIRED.manifest],
  readBaseline:settings[REQUIRED.baseline],
  readSourceDocuments:settings[REQUIRED.sources],
  verifyAttestation:settings[REQUIRED.attest]
 });
 settings.taaibWp04OperatorReadEvidence=read;
 settings.taaibWp04Runtime={
  resolveActor:settings[REQUIRED.actor],resolveTarget:settings[REQUIRED.target],profiles:profileRegistry,
  store:createWp04CandidateStore({collection:candidateCollection}),
  readVerifiedEvidence:async({actor,scope,view,profile})=>{
   if(!actor.permissions?.includes('smart-manufacturing:engine:read'))throw Error('WP04_READ_SCOPE_REQUIRED');
   if(!profile||typeof profile.areaId!=='string')throw Error('WP04_APPROVED_AREA_REQUIRED');
   return read({actor,scope,operation:'view',view,areaId:profile.areaId,take:40,cursor:null,readOnly:true,noProductionWrites:true,includeRawTelemetry:false});
  }
 };
 return {registered:true,profileAliases:Object.fromEntries(VIEWS.map(v=>[v,Object.keys(profileRegistry[v])])),productionActivation:'STOP',noAdditionalExecutor:true};
}
module.exports={registerWp04OnExistingSettings,REQUIRED};
