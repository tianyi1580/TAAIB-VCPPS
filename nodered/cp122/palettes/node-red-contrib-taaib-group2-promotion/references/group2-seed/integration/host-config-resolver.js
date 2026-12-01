'use strict';
/** Safe, explicit crosswalk from existing Smart Manufacturing stores into canonical
 * engine configuration. No invented AAS/Excel column mapping, no direct CRM/ERP SQL.
 * Both readers are provided by the existing authenticated application services.
 */
const {assert,plain,clone,safeId,digest}=require('../src/util');
const {validate}=require('../src/compiler');
const SCAFFOLD=['processAreas','machines','sensors','actuators','plcs'];
const MANUFACTURING=['rules','plcVariables','symbols','machineModels','bpProfiles','ambpProfiles','plcTimers','plcLatches','skuModels'];
const REQUIRED=['processAreas','machines','sensors','actuators','plcs','rules'];
function transformRows(group,name,mapper){
  if(group[name]===undefined)return undefined;
  if(name==='symbols')return clone(group[name]);
  assert(Array.isArray(group[name]),'HOST_MAPPING',`Host ${name} must be an array`);
  const fn=mapper[name];
  assert(fn===undefined||typeof fn==='function','HOST_MAPPING','Mapping override must be a function');
  return group[name].map((item,i)=>{
    const mapped=fn?fn(clone(item),i):clone(item);
    assert(plain(mapped),'HOST_MAPPING',`Mapped ${name}[${i}] must be a plain object`);
    return mapped;
  });
}
function canonicalizeSnapshot({scaffold,smartManufacturing,mappers={}}={}){
  assert(plain(scaffold)&&plain(smartManufacturing)&&plain(mappers),'HOST_MAPPING','Both authoritative source projections are required');
  const plantId=safeId(scaffold.plantId,'plantId');
  const modelVersion=smartManufacturing.modelVersion;
  assert(typeof modelVersion==='string'&&modelVersion.length>0,'HOST_MAPPING','Missing saved modelVersion');
  // Always require an as-built revision and Smart Manufacturing revision, so that
  // a mixed-version read is rejected before activating a model.
  assert(typeof scaffold.revision==='string'&&scaffold.revision.length>0,'HOST_REVISION','As-built scaffold revision is required');
  assert(typeof smartManufacturing.scaffoldRevision==='string'&&smartManufacturing.scaffoldRevision===scaffold.revision,
    'HOST_REVISION','Source revisions disagree; refresh the authoritative snapshot');
  assert(smartManufacturing.plantId===plantId,'HOST_PLANT','Smart Manufacturing plant and as-built scaffold disagree');
  const c={schemaVersion:'taaib.engine.config/1',plantId,modelVersion};
  for(const name of SCAFFOLD){const x=transformRows(scaffold,name,mappers);if(x!==undefined)c[name]=x;}
  for(const name of MANUFACTURING){const x=transformRows(smartManufacturing,name,mappers);if(x!==undefined)c[name]=x;}
  for(const name of REQUIRED)assert(Array.isArray(c[name]),'HOST_MAPPING',`Missing required collection ${name}`);
  const checked=validate(c);
  assert(checked.valid,'HOST_CONFIG_VALIDATION',`Host projection fails engine validation: ${checked.issues.slice(0,6).map(x=>`${x.path}: ${x.code}`).join('; ')}`);
  return {configuration:c,source:{plantId,scaffoldRevision:scaffold.revision,modelVersion,sourceFingerprint:digest([scaffold.revision,modelVersion,c])}};
}
function createHostConfigurationResolver({readScaffold,readSmartManufacturing,mappers={}}={}){
  assert(typeof readScaffold==='function'&&typeof readSmartManufacturing==='function','HOST_INVALID','Two trusted host readers required');
  return async function({tenantId,vcppsId,principalId}){
    safeId(tenantId,'tenantId');safeId(vcppsId,'vcppsId');
    const scope={tenantId,vcppsId,principalId};
    // Host must supply revisionally compatible pair; do not assume cross-store atomicity.
    const [scaffold,smartManufacturing]=await Promise.all([readScaffold(scope),readSmartManufacturing(scope)]);
    return canonicalizeSnapshot({scaffold,smartManufacturing,mappers}).configuration;
  };
}
module.exports={canonicalizeSnapshot,createHostConfigurationResolver};
