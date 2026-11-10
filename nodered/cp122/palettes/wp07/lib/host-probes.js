'use strict';
/** Built-in read-only probes that produce PRELIMINARY diagnostics.
 * Only a separate, signed, independently approved deployed-host acceptance
 * record can turn them into VERIFIED in the dashboard. This prevents a probe
 * success from being confused with live industrial acceptance. */
function fail(code){const e=new Error(code);e.code=code;throw e;}
function createAutoProbes({readExpectedAas,identityTests,readTelemetryWindow,auditSelfTest,operationsTests,sourceHash,now=()=>Date.now()}={}){
 if(!/^[a-f0-9]{64}$/.test(sourceHash||''))fail('WP07_PROBES_SOURCE');
 const hooks=[readExpectedAas,identityTests,readTelemetryWindow,auditSelfTest,operationsTests];
 if(hooks.some(h=>typeof h!=='function'))fail('WP07_PROBES_UNREGISTERED');
 async function inspect({checkId,scope,actor,profile,readOnly}){
  if(readOnly!==true||actor?.verified!==true||actor.tenantId!==scope?.tenantId||actor.vcppsId!==scope?.vcppsId)fail('WP07_PROBE_SCOPE');
  let res;
  if(['WP07-01','WP07-02','WP07-03'].includes(checkId))res=await readExpectedAas({checkId,scope,actor,profile,readOnly:true});
  else if(['WP07-04','WP07-05'].includes(checkId))res=await identityTests({checkId,scope,actor,profile,readOnly:true});
  else if(checkId==='WP07-06')res=await readTelemetryWindow({checkId,scope,actor,profile,readOnly:true});
  else if(checkId==='WP07-07')res=await auditSelfTest({checkId,scope,actor,profile,readOnly:true});
  else if(checkId==='WP07-08')res=await operationsTests({checkId,scope,actor,profile,readOnly:true});
  else fail('WP07_UNSUPPORTED_GATE');
  if(!res||typeof res!=='object'||res.scope?.tenantId!==scope.tenantId||res.scope?.vcppsId!==scope.vcppsId||res.sourceHash!==sourceHash||res.fixtureOnly===true)
   fail('WP07_UNTRUSTED_PROBE_RESULT');
  return {checkId,scope,sourceHash,observedAt:new Date(now()).toISOString(),
   preliminaryStatus:res.ok===true?'PREFLIGHT_OK_NOT_ACCEPTED':'BLOCKED',
   blockerCodes:Array.isArray(res.blockerCodes)?res.blockerCodes.slice(0,24):[],
   liveHostAcceptanceRequired:true,autoObserved:true,fixtureOnly:false};
 }
 return Object.freeze({inspect});
}
module.exports={createAutoProbes};
