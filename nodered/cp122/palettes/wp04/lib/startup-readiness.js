'use strict';
/** WP04 — guided discovery -> selected verified host profile -> Continue/recheck.
 * Only an inactive candidate document may be staged; no production/PLC/AAS/IO calls.
 */
const {validateView}=require('./operator-projections-v2');
const {inspect}=require('./industrial-evidence-integrity');
const VIEWS=['u1','u2','u3','u4','u5'];
const KEY=Object.freeze(Object.fromEntries(VIEWS.map(v=>[v,v+'EvidenceAlias'])));
const ALIAS=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/;
function denied(code,message){const e=new Error(message);e.code=code;throw e;}
function normalizeOptions(profileRegistry){const options={};for(const v of VIEWS){const raw=Object.keys(profileRegistry?.[v]||{});options[KEY[v]]=raw.filter(x=>ALIAS.test(x)).slice(0,40);}return options;}
function patchCandidate(x,options){
 if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).length>5)denied('WP04_PATCH','Only five approved profile selectors are accepted');
 const clean={};for(const [k,val] of Object.entries(x)){
  if(!Object.values(KEY).includes(k)||typeof val!=='string'||!ALIAS.test(val)||!(options[k]||[]).includes(val))
   denied('WP04_UNAPPROVED_ALIAS','Select only a host-registered evidence profile');
  clean[k]=val;
 }return clean;
}
function createWp04StartupService({resolveActor,resolveTarget,store,profiles,readVerifiedEvidence,clock=()=>Date.now()}={}){
 if([resolveActor,resolveTarget,readVerifiedEvidence].some(x=>typeof x!=='function')||!store||typeof store.read!=='function'||typeof store.atomicStage!=='function')
  denied('WP04_HOST_HOOKS','Trusted identity, routing, read-only evidence, and inactive CAS store required');
 const options=normalizeOptions(profiles||{});
 async function handle(msg){
  if(msg?.topic!=='taaib.cp122.wp04.request')return null;
  const raw=msg.payload||{},requestId=raw.requestId;
  if(typeof requestId!=='string'||!/^[\w.:-]{5,100}$/.test(requestId))denied('WP04_REQUEST','Invalid request identity');
  const actor=await resolveActor(msg);
  if(!actor||actor.verified!==true||!actor.userId||!actor.tenantId||!actor.vcppsId||!Array.isArray(actor.permissions)||!actor.permissions.includes('smart-manufacturing:engine:configure'))denied('WP04_AUTH','Verified tenant/vCPPS administrator required');
  const target=await resolveTarget(msg,actor);if(typeof target!=='string'||!target)denied('WP04_TARGET','Trusted session unicast required');
  const scope={tenantId:actor.tenantId,vcppsId:actor.vcppsId};
  if(!['discover','continue'].includes(raw.operation))denied('WP04_OPERATION','Only nonlive discovery or inactive Continue supported');
  let saved=await store.read(scope);if(!saved||!Number.isSafeInteger(saved.revision))denied('WP04_STORE','Candidate storage unavailable');
  if(raw.operation==='continue'){
   if(raw.expectedRevision!==saved.revision)denied('WP04_CAS','Candidate revision changed; rediscover');
   const patch=patchCandidate(raw.patch||{},options);
   if(Object.keys(patch).length){
    const updated={...saved.candidate,...patch};
    saved=await store.atomicStage(scope,saved.revision,updated,{event:'WP04_INACTIVE_PROFILE_SELECTION',by:actor.userId,at:new Date(clock()).toISOString(),fields:Object.keys(patch)});
    if(!saved||!Number.isSafeInteger(saved.revision))denied('WP04_STORE','Unconfirmed candidate update');
   }
  }
  const checks=[];
  for(const view of VIEWS){
   const selected=saved.candidate?.[KEY[view]],profile=profiles?.[view]?.[selected];
   if(!profile){checks.push({view,state:'NEEDS_INPUT',reason:'Select host-registered '+view.toUpperCase()+' evidence profile',field:KEY[view]});continue;}
   try{
    const observation=await readVerifiedEvidence({actor,scope,view,profile,readOnly:true,noProductionWrites:true,noPhysicalIO:true});
    const out=validateView(view,observation,scope,clock());
    if(out.record.meta.source==='NONLIVE_TEST')denied('WP04_NONLIVE','Synthetic source cannot qualify real plant');
    const audit=inspect(view,out.record.data);
    if(audit.critical||audit.issues.length)checks.push({view,state:'BLOCKED',reason:'Source-qualified observation has unresolved industrial integrity warnings; see host logs',issueCodes:audit.issues.map(x=>x.code),field:KEY[view]});
    else checks.push({view,state:'VERIFIED',reason:'Trusted scoped source read and industrial integrity checks pass',field:KEY[view],source:out.record.meta.source,commitId:out.record.meta.commitId,aasRevision:out.record.meta.aasRevision,stale:out.meta.stale});
   }catch(e){checks.push({view,state:'BLOCKED',reason:String(e.code||'NO_TRUSTED_EVIDENCE'),field:KEY[view]});}
  }
  const blocked=checks.filter(c=>c.state!=='VERIFIED').length;
  return {target,requestId,result:{schema:'taaib.cp122.wp04.startup/1',scope,revision:saved.revision,
   candidate:saved.candidate||{},options,checks,total:5,verified:5-blocked,readiness:blocked?'BLOCKED':'READY_FOR_REAL_HOST_GATE_REVIEW',
   nextAction:blocked?'Choose a registered evidence profile for each blocked U1–U5 view, then press Continue. Backend rechecks.':'All five read-only views verified against supplied host evidence; G0–G8 and production remain STOP.',
   productionActivation:'STOP',productionWrites:false,physicalIO:false,aasWrites:false,automaticActivation:false}};
 }
 return Object.freeze({handle});
}
module.exports={createWp04StartupService,normalizeOptions,patchCandidate,KEY,VIEWS};
