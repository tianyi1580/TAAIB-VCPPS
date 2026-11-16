'use strict';
/** Integration Dashboard WP07: trusted read-only host assessments and inactive
 * candidate profiles; never applies AAS, IAM, Timescale or physical-I/O writes. */
const {withDeadline}=require('./deadline');
const SHA=/^[a-f0-9]{64}$/;const ALIAS=/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,95}$/;
const FIELDS=['aasProfile','identityProfile','telemetryProfile','operationsProfile'];
const CHECKS=[
 {id:'WP07-01',title:'Scaffolding copy/save-as-new and Smart Manufacturing authorized correction',profile:'aasProfile',action:'Verify both existing edit paths against deployed revisions and approval evidence.'},
 {id:'WP07-02',title:'BaSyx AAS model/submodel and physical binding integrity',profile:'aasProfile',action:'Confirm latest approved AAS revision, asset bindings and no shadow physical assets.'},
 {id:'WP07-03',title:'Run revision pins, stale-async blocking and calculator/scenario cache invalidation',profile:'aasProfile',action:'Exercise stale-result rejection, cache invalidation, eight-output rebinding and safe run pause.'},
 {id:'WP07-04',title:'Keycloak JWT issuer/audience/JWKS/roles and scoped gateway identity',profile:'identityProfile',action:'Register trusted Keycloak JWKS validation; test invalid signature, expired token and scope.'},
 {id:'WP07-05',title:'N9 expired-session, JWKS outage, role revocation and cross-tenant negatives',profile:'identityProfile',action:'Run real Keycloak N9 and failed JWKS/revocation tests, collect independently approved results.'},
 {id:'WP07-06',title:'Timescale bounded tenant-scoped telemetry windows and quality',profile:'telemetryProfile',action:'Select approved Timescale reader and real signal mappings; verify source/units/quality, p95 and no Influx fallback.'},
 {id:'WP07-07',title:'Audit/diagnostic provenance, redaction, evidence freshness and retention',profile:'operationsProfile',action:'Run sanitized diagnostic export and signature/replay test with approved retention policy.'},
 {id:'WP07-08',title:'Multi-tenant isolation, resource contention, outages and rollback readiness',profile:'operationsProfile',action:'Test cross-tenant negatives, bounded overload, recovery and independently signed backups.'}
];
function fail(code){const e=new Error(code);e.code=code;throw e;}
function createGuidedService({resolveActor,resolveTarget,store,profiles,sourceHash,runTrustedProbe,runAutomaticProbe,verifyHostProof,now=()=>Date.now(),maxProofAgeMs=300000,probeTimeoutMs=5000}={}){
 if([resolveActor,resolveTarget,runTrustedProbe].some(x=>typeof x!=='function')||
  !store||typeof store.read!=='function'||typeof store.stage!=='function'||!SHA.test(sourceHash||''))fail('WP07_UNREGISTERED');
 const options=Object.fromEntries(FIELDS.map(x=>[x,Object.keys(profiles?.[x]||{}).filter(a=>ALIAS.test(a))]));
 async function handle(msg){
  if(msg?.topic!=='taaib.cp122.wp07.request')return null;
  const req=msg.payload||{};
  if(!/^[A-Za-z0-9_.:-]{5,100}$/.test(req.requestId||'')||!['discover','continue'].includes(req.operation))fail('WP07_BAD_REQUEST');
  const actor=await resolveActor(msg);
  if(actor?.verified!==true||!actor.userId||!actor.tenantId||!actor.vcppsId||!actor.permissions?.includes('smart-manufacturing:engine:configure'))fail('WP07_ACCESS_DENIED');
  const target=await resolveTarget(msg,actor);if(!target)fail('WP07_TARGET_DENIED');
  const scope={tenantId:actor.tenantId,vcppsId:actor.vcppsId};let saved=await store.read(scope);
  if(req.operation==='continue'){
   if(req.expectedRevision!==saved.revision)fail('WP07_STALE_CANDIDATE');
   const patch=req.patch||{};
   if(!patch||typeof patch!=='object'||Array.isArray(patch)||Object.keys(patch).some(k=>!FIELDS.includes(k)))fail('WP07_INVALID_PATCH');
   const clean={};for(const [k,v] of Object.entries(patch)){
    if(typeof v!=='string'||!ALIAS.test(v)||!options[k].includes(v))fail('WP07_UNREGISTERED_PROFILE');clean[k]=v;
   }
   if(Object.keys(clean).length)saved=await store.stage(scope,saved.revision,{...saved.candidate,...clean},actor);
  }
  const checks=[];
  for(const c of CHECKS){const alias=saved.candidate[c.profile];const profile=profiles?.[c.profile]?.[alias];
   if(!profile){checks.push({...c,state:'NEEDS_INPUT',nextAction:'Choose a registered '+c.profile+' alias and Continue.'});continue;}
   try{
    const preliminary=typeof runAutomaticProbe==='function'?await withDeadline(signal=>runAutomaticProbe({checkId:c.id,scope,actor,sourceHash,profile,readOnly:true,signal}),probeTimeoutMs,'WP07_AUTOPROBE_TIMEOUT'):null;
    const autoOk=preliminary?.preliminaryStatus==='PREFLIGHT_OK_NOT_ACCEPTED'&&
      preliminary?.scope?.tenantId===scope.tenantId&&preliminary?.scope?.vcppsId===scope.vcppsId&&preliminary?.sourceHash===sourceHash;
    if(!autoOk){checks.push({...c,state:'BLOCKED',preflight:'UNVERIFIED',nextAction:c.action+' Register/repair trusted automatic read-only preflight before independent acceptance.'});continue;}

    // The host callback MUST independently observe an existing service. A
    // browser value, fixture result or unreviewed raw status is never proof.
    const proof=await withDeadline(signal=>runTrustedProbe({checkId:c.id,scope,actor,sourceHash,profile,readOnly:true,strictScope:true,signal}),probeTimeoutMs,'WP07_HOST_PROBE_TIMEOUT');
    const ts=Date.parse(proof?.observedAt||'');
    const signatureValid=typeof verifyHostProof==='function'&&await withDeadline(signal=>verifyHostProof({proof,scope,sourceHash,checkId:c.id,signal}),probeTimeoutMs,'WP07_HOST_SIGNATURE_TIMEOUT')===true;
    const valid=signatureValid&&proof?.source==='TRUSTED_DEPLOYED_HOST'&&proof?.fixtureOnly===false&&proof?.reviewed===true&&
      proof?.actualHostAccepted===true&&proof?.status==='VERIFIED'&&proof?.sourceHash===sourceHash&&
      proof?.scope?.tenantId===scope.tenantId&&proof?.scope?.vcppsId===scope.vcppsId&&
      SHA.test(proof.evidenceHash||'')&&Number.isFinite(ts)&&ts<=now()&&now()-ts<=maxProofAgeMs&&
      proof?.independentReviewer===true;
    checks.push({...c,state:valid?'VERIFIED':'BLOCKED',preflight:'PREFLIGHT_OK',nextAction:valid?'Fresh independently reviewed host proof accepted.':c.action});
   }catch(e){checks.push({...c,state:'BLOCKED',nextAction:c.action+' Probe error '+String(e.code||'HOST_UNAVAILABLE').slice(0,70)});}
  }
  return {target,requestId:req.requestId,result:{schema:'taaib.cp122.wp07.startup/1',sourceHash,scope,revision:saved.revision,
   candidate:saved.candidate,options,checks,blockingCount:checks.filter(c=>c.state!=='VERIFIED').length,
   productionActivation:'STOP',automaticProductionChange:false,physicalIOChanged:false,
   instruction:'Select only trusted registered host aliases. Continue saves inactive references and reruns read-only checks. No browser-supplied VERIFIED or automatic AAS/Keycloak/Timescale mutation is accepted.'}};
 }
 return Object.freeze({handle,CHECKS});
}
module.exports={createGuidedService,CHECKS};
