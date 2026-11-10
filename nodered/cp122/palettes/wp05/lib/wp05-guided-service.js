'use strict';
/* Guided C5 Startup interface. All alias values are selected from a trusted
 * host registry. Continue saves only an inactive CAS candidate and re-probes.
 * No Spark routing, run activation or PLC writing is possible here.
 */
const ALIAS=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/;
const FIELDS=['calculatorProfile','sparkProfile'];
function denied(code){let e=Error(code);e.code=code;throw e;}
function createWp05StartupService({resolveActor,resolveTarget,store,profiles,createClient}={}){
 if(![resolveActor,resolveTarget,createClient].every(x=>typeof x==='function')||!store||!['read','atomicStage'].every(x=>typeof store[x]==='function'))denied('WP05_MISSING_TRUSTED_HOOKS');
 const options={calculatorProfile:Object.keys(profiles?.calculator||{}).filter(x=>ALIAS.test(x)),sparkProfile:Object.keys(profiles?.spark||{}).filter(x=>ALIAS.test(x))};
 async function handle(msg){
  if(msg?.topic!=='taaib.cp122.wp05.request')return null;
  const raw=msg.payload||{};
  if(typeof raw.requestId!=='string'||!/^[\w.:-]{5,100}$/.test(raw.requestId))denied('WP05_REQUEST_ID');
  if(!['discover','continue'].includes(raw.operation))denied('WP05_OPERATION_DENIED');
  const actor=await resolveActor(msg);
  if(!actor||actor.verified!==true||!actor.userId||!actor.tenantId||!actor.vcppsId||!Array.isArray(actor.permissions)||!actor.permissions.includes('smart-manufacturing:engine:configure'))denied('WP05_DENIED');
  const target=await resolveTarget(msg,actor);
  if(!target)denied('WP05_TARGET_DENIED');
  const scope={tenantId:actor.tenantId,vcppsId:actor.vcppsId};
  let saved=await store.read(scope);
  if(!saved||!Number.isSafeInteger(saved.revision)||typeof saved.candidate!=='object')denied('WP05_STORE_UNAVAILABLE');
  if(raw.operation==='continue'){
   if(raw.expectedRevision!==saved.revision)denied('WP05_STALE_CANDIDATE');
   const patch=raw.patch||{};
   if(!patch||Array.isArray(patch)||typeof patch!=='object'||Object.keys(patch).some(x=>!FIELDS.includes(x)))denied('WP05_INVALID_PATCH');
   const clean={};
   for(const [name,value] of Object.entries(patch)){
    if(typeof value!=='string'||!ALIAS.test(value)||!options[name].includes(value))denied('WP05_PROFILE_NOT_REGISTERED');
    clean[name]=value;
   }
   if(Object.keys(clean).length){
    saved=await store.atomicStage(scope,saved.revision,{...saved.candidate,...clean},{event:'WP05_INACTIVE_PROFILE_SELECTION',by:actor.userId});
    if(!saved||!Number.isSafeInteger(saved.revision))denied('WP05_CAS_UNACKNOWLEDGED');
   }
  }
  const checks=[];
  const selected=saved.candidate.calculatorProfile,profile=profiles?.calculator?.[selected];
  if(!profile)checks.push({id:'CALCULATOR_SERVICE',state:'NEEDS_INPUT',message:'Select the verified existing calculator service profile'});
  else{
   try{
    const client=createClient(profile,scope);if(!client||typeof client.capabilities!=='function'||typeof client.selftest!=='function')denied('WP05_INVALID_CLIENT');
    const [cap,self]=await Promise.all([client.capabilities(scope),client.selftest(scope)]);
    if(cap.authority?.scheduler!=='NODE_RED'||cap.authority?.productionWriter!=='NONE'||cap.authority?.physicalIO!=='NONE'||cap.kernelVersion!=='0.7.0'||!cap.schemaVersions?.includes('taaib.u5.v1')||!self||!['SELF_TEST_PASSED','PASS','PASSED','READY','OK'].includes(self.status))denied('WP05_SERVICE_CONTRACT_MISMATCH');
    checks.push({id:'CALCULATOR_SERVICE',state:'VERIFIED',message:'Signed live-process worker self-test and nonwriter contract confirmed'});
   }catch(e){checks.push({id:'CALCULATOR_SERVICE',state:'BLOCKED',message:String(e.code||'CALCULATOR_PROBE_FAILED')});}
  }
  const sparkAlias=saved.candidate.sparkProfile,spark=profiles?.spark?.[sparkAlias];
  if(!sparkAlias){checks.push({id:'EXISTING_SPARK',state:'OPTIONAL_DISABLED',message:'Python-only mode; Spark is not required for U1–U5'});}
  else if(!spark){checks.push({id:'EXISTING_SPARK',state:'NEEDS_INPUT',message:'Choose an approved existing Spark profile or clear the selection'});}
  else{
   try{
    const client=createClient(profile,scope);let res=await client.sparkCapabilities(scope);
    if(res.status==='READY_FOR_NONLIVE_PARITY'&&res.clientVerified===true&&res.newSparkContainer===false)
     checks.push({id:'EXISTING_SPARK',state:'NEEDS_HOST_PARITY',message:'Spark 3.5.1 client verified; signed nonlive parity and independent approval are mandatory'});
    else checks.push({id:'EXISTING_SPARK',state:'BLOCKED',message:res.status||'Spark cannot be qualified'});
   }catch(e){checks.push({id:'EXISTING_SPARK',state:'BLOCKED',message:String(e.code||'SPARK_PROBE_FAILED')});}
  }
  const ready=checks.find(x=>x.id==='CALCULATOR_SERVICE')?.state==='VERIFIED';
  return {target,requestId:raw.requestId,result:{schema:'taaib.cp122.wp05.startup/1',revision:saved.revision,scope,
   candidate:saved.candidate,options,checks,pythonLocalReadiness:ready?'READY_FOR_HOST_GATES':'BLOCKED',
   productionActivation:'STOP',sparkJobRouting:'DISABLED_PENDING_APPROVAL',productionWrites:0,
   instruction:'Choose an approved calculator profile and press Continue; automatic signed self-test and Spark discovery run again. Only Marek may approve a nonlive Spark parity fixture after host configuration.'}};
 }
 return Object.freeze({handle});
}
module.exports={createWp05StartupService};
