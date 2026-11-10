'use strict';
/** Admin-only, inactive configuration and trusted read-only probes. Nothing here
 * activates a plant, selects the writer, initiates a Mongo migration or publishes ports. */
const {deny,SHA}=require('../lib/contract');
const ALIAS=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/;
const FIELDS=['mongoProfile','writerProfile','consumerProfile','recoveryProfile'];
const CHECKS=[
 {id:'WP06-01',title:'Mongo transaction topology and unique indexes',profile:'mongoProfile'},
 {id:'WP06-02',title:'Existing Node-RED writer and both legacy branch gates',profile:'writerProfile'},
 {id:'WP06-03',title:'All eight consumer positions and reviewed projection contracts',profile:'consumerProfile'},
 {id:'WP06-04',title:'Exactly-once effect and downstream retry tests',profile:'writerProfile'},
 {id:'WP06-05',title:'Backup, transaction failure and recovery rehearsal',profile:'recoveryProfile'},
 {id:'WP06-06',title:'Physical-I/O isolation and legacy parity',profile:'consumerProfile'}];
function createGuidedService({resolveActor,resolveTarget,store,profiles,sourceHash,readMongoTopology,runTrustedProbe,now=()=>Date.now(),ttlMs=300000}={}){
 if(![resolveActor,resolveTarget,readMongoTopology,runTrustedProbe].every(f=>typeof f==='function')||
    !store||typeof store.read!=='function'||typeof store.stage!=='function'||!SHA.test(sourceHash||''))deny('WP06_STARTUP_UNMAPPED');
 const options=Object.fromEntries(FIELDS.map(field=>[field,Object.keys(profiles?.[field]||{}).filter(x=>ALIAS.test(x))]));
 async function handle(msg){
  if(msg?.topic!=='taaib.cp122.wp06.request')return null;
  const req=msg?.payload||{};if(typeof req.requestId!=='string'||!/^[A-Za-z0-9_.:-]{5,100}$/.test(req.requestId)||!['discover','continue'].includes(req.operation))deny('WP06_BAD_REQUEST');
  const actor=await resolveActor(msg);
  if(!actor?.verified||!actor.userId||!actor.tenantId||!actor.vcppsId||
     !actor.permissions?.includes('smart-manufacturing:engine:configure'))deny('WP06_ACCESS_DENIED');
  const target=await resolveTarget(msg,actor);if(!target)deny('WP06_TARGET_DENIED');
  const scope={tenantId:actor.tenantId,vcppsId:actor.vcppsId};let saved=await store.read(scope);
  if(req.operation==='continue'){
   if(req.expectedRevision!==saved.revision)deny('WP06_STALE_CANDIDATE');
   const patch=req.patch||{};if(!patch||typeof patch!=='object'||Array.isArray(patch)||Object.keys(patch).some(k=>!FIELDS.includes(k)))deny('WP06_INVALID_PATCH');
   const clean={};for(const [k,v] of Object.entries(patch)){
    if(typeof v!=='string'||!ALIAS.test(v)||!options[k].includes(v))deny('WP06_UNREGISTERED_PROFILE');clean[k]=v;
   }
   if(Object.keys(clean).length){saved=await store.stage(scope,saved.revision,{...saved.candidate,...clean},actor);}
  }
  const checks=[];
  for(const c of CHECKS){const alias=saved.candidate[c.profile];if(!alias||!profiles?.[c.profile]?.[alias]){
    checks.push({...c,state:'NEEDS_INPUT',nextAction:'Select a registered '+c.profile+' profile and Continue.'});continue;}
   try{
    const profile=profiles[c.profile][alias];let proof;
    if(c.id==='WP06-01'){
     proof=await readMongoTopology({scope,sourceHash,profile,actor,readOnly:true});
     if(!proof?.eligibleForHostTransactionRehearsal){checks.push({...c,state:'BLOCKED',nextAction:proof?.blockers?.join('; ')||'Mongo topology/index checks failed; approve replica-set migration or alternate topology.'});continue;}
    }
    proof=await runTrustedProbe({checkId:c.id,scope,sourceHash,profile,actor,readOnly:true,topology:proof});
    const t=Date.parse(proof?.observedAt||'');
    const valid=proof?.source==='TRUSTED_DEPLOYED_HOST'&&proof?.scope?.tenantId===scope.tenantId&&proof?.scope?.vcppsId===scope.vcppsId&&
     proof.sourceHash===sourceHash&&proof?.status==='VERIFIED'&&proof.fixtureOnly===false&&proof.actualHostAccepted===true&&
     proof.reviewed===true&&SHA.test(proof.evidenceHash||'')&&Number.isFinite(t)&&now()-t>=0&&now()-t<=ttlMs;
    checks.push({...c,state:valid?'VERIFIED':'BLOCKED',nextAction:valid?'Host attestation is current.':'Perform and independently approve the required nonlive host test; browser input cannot supply a verification status.'});
   }catch(e){checks.push({...c,state:'BLOCKED',nextAction:String(e.code||'TRUSTED_HOST_PROBE_MISSING').slice(0,100)});}
  }
  return {target,requestId:req.requestId,result:{schema:'taaib.cp122.wp06.startup/1',scope,revision:saved.revision,
   candidate:saved.candidate,options,checks,blockingCount:checks.filter(x=>x.state!=='VERIFIED').length,
   mongoMigrationAutomatic:false,writerActivated:false,productionActivation:'STOP',
   instruction:'Choose registered host profiles, press Continue, and review automatic read-only host findings. Transactions, eight-port publication and advanced execution require separate verified cutover approval.'}};
 }
 return Object.freeze({handle,CHECKS});
}
module.exports={createGuidedService,CHECKS};
