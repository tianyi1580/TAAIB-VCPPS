'use strict';
const {fail,clone,hash,ident}=require('../lib/contracts');
const {DOMAINS,CONFIG_REQUIREMENTS,CARRYFORWARD,SETTINGS}=require('./catalog');
const SETTING_MAP=new Map(SETTINGS.map(s=>[s.id,s]));
const APPROVERS=new Set(['super_admin','role:tenant_admin']);
const PREP_ONLY=new Set(['read','stageCandidate','runChecks','exportSanitized']);
function sanitizeValue(def,value){
 if(value===null)return null;
 if(typeof value!=='string'||value.length>180||/[\x00-\x1f]/.test(value))fail('CONFIG_VALUE','Plain-text bounded configuration alias required');
 if(/(?:password|bearer|secret|api[_-]?key|token[=:])/i.test(value))fail('SECRET_FORBIDDEN','Secrets must be backend references, never configuration values');
 if(def.type==='integer'&&!/^[0-9]{1,5}$/.test(value))fail('CONFIG_INTEGER','Bounded positive integer required');
 if(def.type==='integer'&&(Number(value)<1||Number(value)>10000))fail('CONFIG_INTEGER','Integer exceeds safe range 1..10000');
 if(def.type==='hash'&&!/^[a-f0-9]{64}$/.test(value))fail('CONFIG_HASH','Expected SHA-256 hex fingerprint');
 if(def.type==='enum'&&!['OFF','AUTO','ON'].includes(value))fail('CONFIG_ENUM','Allowed Spark modes: OFF, AUTO, ON');
 if(def.type==='collection'&&!/^[a-zA-Z][a-zA-Z0-9_]{0,79}$/.test(value))fail('CONFIG_COLLECTION','Invalid collection alias');
 if(def.type==='string'&&!/^[\w.:\-/ ]{1,180}$/.test(value))fail('CONFIG_ALIAS','Use approved aliases, not embedded credentials, query strings or raw access tokens');
 if(/(?:password|bearer|secret|api[_-]?key|token[=:])/i.test(value))fail('SECRET_FORBIDDEN','Secrets must be backend references, never configuration values');
 return value;
}
function validatePatch(patch){
 if(!patch||typeof patch!=='object'||Array.isArray(patch)||Object.keys(patch).length>SETTINGS.length)fail('CONFIG_PATCH','Typed settings patch required');
 const clean=Object.create(null);
 for(const [id,v] of Object.entries(patch)){
  const d=SETTING_MAP.get(id);if(!d)fail('SETTING_UNRECOGNIZED',`Unrecognized setting ${id}`);
  clean[id]=sanitizeValue(d,v);
 }return clean;
}
function normalizeObserved(items,scope,currentHash,now){
 if(!Array.isArray(items))return [];
 const allow=new Set([...CONFIG_REQUIREMENTS.map(x=>x.id),...CARRYFORWARD.map(x=>x.id)]);
 return items.slice(0,60).filter(x=>x&&allow.has(x.id)).map(x=>{
  const age=Date.parse(now)-Date.parse(x.observedAt);
  const fresh=Number.isFinite(age)&&age>=0&&age<=5*60*1000;
  const verified=x.status==='VERIFIED'&&x.source==='TRUSTED_HOST_PROBE'&&x.configHash===currentHash&&x.tenantId===scope.tenantId&&x.vcppsId===scope.vcppsId&&fresh;
  const status=verified?'VERIFIED':(['BLOCKED','NEEDS_MAPPING','OPTIONAL_DISABLED'].includes(x.status)?x.status:'UNKNOWN');
  return {id:x.id,status,source:x.source==='TRUSTED_HOST_PROBE'?'TRUSTED_HOST_PROBE':'UNVERIFIED',observedAt:typeof x.observedAt==='string'?x.observedAt:null,reason:String(x.reason||'No validated matching current revision').slice(0,300)};
 });
}
// Read-only host discovery (optional): typed setting values the server found itself, plus
// display-only fact lines. Values pass the same validation as typed candidates and are never
// saved unless an administrator stages them (stageCandidate, CAS + audit).
const FACT_STATUS=new Set(['VERIFIED','BLOCKED','INFO']);
const DOMAIN_IDS=new Set(DOMAINS.map(d=>d.id));
const CHECK_IDS=new Set([...CONFIG_REQUIREMENTS.map(x=>x.id),...CARRYFORWARD.map(x=>x.id)]);
const line=(v,max)=>String(v??'').replace(/[\x00-\x1f]/g,' ').slice(0,max);
function normalizeDiscovery(raw){
 if(!raw||typeof raw!=='object')return null;
 const discovered={};
 if(raw.discovered&&typeof raw.discovered==='object')for(const [id,x] of Object.entries(raw.discovered).slice(0,SETTINGS.length)){
  const d=SETTING_MAP.get(id);if(!d||!x||typeof x!=='object')continue;
  try{const value=sanitizeValue(d,typeof x.value==='string'?x.value:String(x.value??''));if(value!==null)discovered[id]={value,source:line(x.source,120)};}catch(_){/* invalid discovered value: dropped */}
 }
 const facts=Array.isArray(raw.facts)?raw.facts.slice(0,60).filter(f=>f&&DOMAIN_IDS.has(f.domain)).map(f=>({domain:f.domain,label:line(f.label,60),value:line(f.value,220),status:FACT_STATUS.has(f.status)?f.status:'INFO'})):[];
 const humanOnly=Array.isArray(raw.humanOnly)?raw.humanOnly.filter(id=>CHECK_IDS.has(id)):[];
 return {observedAt:typeof raw.observedAt==='string'?raw.observedAt.slice(0,40):null,durationMs:Number.isFinite(raw.durationMs)?raw.durationMs:null,discovered,facts,humanOnly};
}
function createStartupService({resolveActor,resolveTarget,store,probe=async()=>[],now=()=>new Date().toISOString()}={}){
 if(typeof resolveActor!=='function'||typeof resolveTarget!=='function'||!store||typeof store.read!=='function'||typeof store.casCandidate!=='function'||typeof store.audit!=='function'||typeof probe!=='function')fail('HOST_HOOKS','Trusted admin, durable store, and read-only probe callbacks required');
 async function handle(msg){
  const actor=await resolveActor(msg);
  if(!actor||!APPROVERS.has(actor.role)||!actor.verified||!actor.tenantId||!actor.vcppsId||!actor.userId||!actor.clientId)fail('FORBIDDEN','Verified platform/tenant administrator required');
  const target=await resolveTarget(msg,actor);
  if(typeof target!=='string'||!target)fail('TARGET_REQUIRED','Trusted unicast route required');
  const input=msg?.payload||{};
  const op=input.operation;
  if(!PREP_ONLY.has(op))fail('CP01_ACTION_DISABLED','CP01 cannot approve, activate, roll back or change live production');
  const scope={tenantId:actor.tenantId,vcppsId:actor.vcppsId};
  const doc=await store.read(scope);
  const candidate=doc&&doc.candidate&&typeof doc.candidate==='object'?doc.candidate:{};
  const rev=Number.isSafeInteger(doc?.revision)?doc.revision:0;
  const ch=hash({scope,candidate,revision:rev});
  if(op==='stageCandidate'){
   if(!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision!==rev)fail('CONCURRENT_CHANGE','Candidate revision changed; reload before editing');
   const safe=validatePatch(input.patch);
   const updated={...candidate};for(const [k,v] of Object.entries(safe)){if(v===null)delete updated[k];else updated[k]=v;}
   const result=await store.casCandidate(scope,rev,{candidate:updated,updatedAt:now(),updatedBy:actor.userId,status:'CANDIDATE_ONLY'});
   if(!result||result.applied!==true||result.revision!==rev+1)fail('CAS_NOT_CONFIRMED','Candidate change must be durably saved with version check');
   await store.audit({operation:'CP01_CANDIDATE_STAGED',scope,actor:actor.userId,revision:result.revision,changedKeys:Object.keys(safe)});
   return {target,requestId:input.requestId,operation:op,data:{revision:result.revision,candidate:updated,productionActivated:false}};
  }
  const source=op==='runChecks'?'RUN_CHECKS':'READ_DASHBOARD';
  const raw=await probe({scope,actor,configurationHash:ch,candidate:clone(candidate),reason:source});
  const observed=normalizeObserved(Array.isArray(raw)?raw:(raw&&Array.isArray(raw.observations)?raw.observations:[]),scope,ch,now());
  const discovery=Array.isArray(raw)?null:normalizeDiscovery(raw);
  const observations=new Map(observed.map(x=>[x.id,x]));
  const blockers=CARRYFORWARD.map(x=>({...x,status:observations.get(x.id)?.status||x.status,observation:observations.get(x.id)||null}));
  const requirements=CONFIG_REQUIREMENTS.map(x=>({...x,status:observations.get(x.id)?.status||(x.id==='CFG-07'?'OPTIONAL_DISABLED':'UNKNOWN'),observation:observations.get(x.id)||null}));
  const mandatoryUnverified=requirements.filter(x=>x.mandatory&&x.status!=='VERIFIED').length+blockers.filter(x=>x.status!=='VERIFIED').length;
  const dashboard={version:'cp01',schema:'taaib.nextgen.admin.v1',asOf:now(),scope,revision:rev,configurationHash:ch,
   candidate:clone(candidate),activeConfiguration:null,activeStatus:'NOT_MANAGED_BY_CP01',
   domains:DOMAINS,settings:SETTINGS,requirements,carryforward:blockers,
   readiness:{state:'BLOCKED',mandatoryUnverified,activationEnabled:false,reason:'CP01 is contract foundation only; G0–G8 and approvals are not qualified'},
   spipac:{clockOwner:'existing-node-red',expectedOutputPortCount:8,existingWriterPreserved:true,hostSeamApproval:'PENDING',advancedEnabled:false},
   deployment:{cp001BaselinePreserved:true,productionChangesApplied:false,pythonService:'CP02_PENDING',spark:'OPTIONAL_OFF'},
   discovery,
   nextActions:['Marek: verify running Group 2 hashes','Approve typed rule/binding mappings for a non-live fixture','Run N9, AAS sync, eight-port and rollback checks','Proceed through CP02–CP11 and gated CP12 release']};
  if(op==='runChecks')await store.audit({operation:'CP01_READ_ONLY_DIAGNOSTIC',scope,actor:actor.userId,probeCount:observed.length});
  if(op==='exportSanitized')return {target,requestId:input.requestId,operation:op,data:{...dashboard,candidate:clone(candidate),sanitized:true}};
  return {target,requestId:input.requestId,operation:op,data:dashboard};
 }
 return Object.freeze({handle});
}
module.exports={createStartupService,validatePatch,normalizeObserved,normalizeDiscovery};
