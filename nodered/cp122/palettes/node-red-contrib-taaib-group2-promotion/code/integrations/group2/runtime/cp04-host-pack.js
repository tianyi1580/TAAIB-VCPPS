'use strict';
// Trusted server-side pack preparation, NOT a browser API. Typed approved inputs ONLY.
const {createHash}=require('node:crypto');
const clone=x=>JSON.parse(JSON.stringify(x));
function bad(code,text){let e=new Error(text);e.code=code;throw e;}
function ensure(ok,code,text){if(!ok)bad(code,text);}
function createOperationalPack({hostConfig,executionPack,tenantId,vcppsId,scaffoldRevision,models,seed,approvedBy,provenance}){
  ensure(hostConfig?.processAreas&&typeof hostConfig.processAreas==='object','HOST','As-built host processAreas required');
  ensure(executionPack?.schemaVersion==='taaib.group2.host-rules/1'&&executionPack.approved===true&&executionPack.semanticValidated===true,'RULES','Matching approved Group2 rule pack required');
  ensure(tenantId===executionPack.tenantId&&vcppsId===executionPack.vcppsId&&scaffoldRevision===executionPack.scaffoldRevision,'SCOPE','Approved scope/revision must match Group2 rules');
  ensure(approvedBy&&provenance?.approved===true&&provenance?.sourceHash&&/^[a-f0-9]{64}$/.test(provenance.sourceHash),'APPROVAL','Human-approved typed source revision/hash required');
  ensure(Array.isArray(models)&&models.length>0&&models.length<=10000,'MODELS','Typed nonempty bounded machine models required');
  ensure(Number.isSafeInteger(seed)&&seed>0&&seed<=4294967295,'SEED','Fixed positive seed required');
  const ids=new Set(),physical=new Map();
  for(const m of models){
    ensure(m&&typeof m==='object'&&!Array.isArray(m)&&typeof m.sku==='string'&&typeof m.processAreaId==='string'&&typeof m.machineName==='string','MODEL','Incomplete model');
    const hostMachine=hostConfig.processAreas[m.sku]?.find(pa=>pa.id===m.processAreaId)?.machineries?.find(x=>x.name===m.machineName);
    ensure(!!hostMachine,'HOST',`Unresolved machine ${m.sku}/${m.processAreaId}/${m.machineName}`);
    const id=`${m.sku}|${m.processAreaId}|${m.machineName}`;ensure(!ids.has(id),'DUPLICATE','Duplicate machine model');ids.add(id);
    const physicalId=`${m.processAreaId}|${m.machineName}`;
    // Shared physical machine across SKUs must use identical AMBP reliability distribution, avoiding a hidden reset/duplicated asset.
    const signature=JSON.stringify(m.reliability||{mode:'none'});
    ensure(!physical.has(physicalId)||physical.get(physicalId)===signature,'SHARED_ASSET','Shared machine reliability profile differs across SKUs');physical.set(physicalId,signature);
    if(m.control)ensure(hostMachine.actuators?.some(a=>(a.id||a.name)===m.control.actuatorId),'CONTROL','Missing bound actuator');
    if(m.sensorGuard)ensure(hostMachine.sensors?.some(s=>(s.id||s.name)===m.sensorGuard.sensorId),'BP','Missing bound sensor');
  }
  const pack={schemaVersion:'taaib.group2.host-operations/1',enabled:false,approved:true,semanticValidated:true,tenantId,vcppsId,configHash:executionPack.configHash,scaffoldRevision,seed,machines:clone(models),provenance:{approvedBy:String(approvedBy),sourceHash:provenance.sourceHash,sourceRevision:String(provenance.revision||'')}};
  return {pack,fingerprint:createHash('sha256').update(JSON.stringify(pack)).digest('hex'),hostConfigurationFields:{group2OperationalPack:pack}};
}
module.exports={createOperationalPack};
