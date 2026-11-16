'use strict';
// Host-side preparation only. Not run inside a Node-RED Function or on each PLC scan.
const {compile}=require('../../../../references/group2-seed/src/compiler');
// The prepared pack must not alias caller-owned canonical inputs.
const deepClone=value=>JSON.parse(JSON.stringify(value));
function invalid(code,msg){const e=new Error(msg);e.code=code;throw e;}
function assert(x,c,m){if(!x)invalid(c,m);}
function createHostPack({engineConfig,hostConfig,bindings,tenantId,vcppsId,scaffoldRevision,approvedBy,configurationProvenance}){
  assert(typeof tenantId==='string'&&tenantId&&typeof vcppsId==='string'&&vcppsId,'SCOPE','Verified scope required');
  assert(typeof scaffoldRevision==='string'&&scaffoldRevision&&approvedBy&&configurationProvenance?.approved===true,'APPROVAL','Explicit approval and as-built revision required');
  // The complete Group 2 compiler checks rule AST, references, type/range, branch and PLC ownership.
  const compiled=compile(engineConfig);
  const hostAreas=hostConfig?.processAreas;
  assert(hostAreas&&typeof hostAreas==='object'&&!Array.isArray(hostAreas),'HOST_CONFIG','Live host processAreas map required');
  const sensorHost=new Map(), actuatorHost=new Map(), byMachine=new Map();
  for(const [sku,areas] of Object.entries(hostAreas)){
    assert(Array.isArray(areas),'HOST_CONFIG','SKU process areas must be arrays');
    for(const pa of areas)for(const m of pa.machineries||[]){
      const key=`${pa.id}|${m.name}`;if(!byMachine.has(key))byMachine.set(key,[]);byMachine.get(key).push(sku);
      for(const s of m.sensors||[])sensorHost.set(`${key}|${s.id||s.name}`,s);
      for(const a of m.actuators||[])actuatorHost.set(`${key}|${a.id||a.name}`,a);
    }
  }
  function collect(list,kind,catalog){
    assert(Array.isArray(list),'BINDING','Explicit host binding array required');
    const ids=new Set();
    return list.map(b=>{
      assert(b&&typeof b==='object'&&b.id&&b.pa&&b.machine&&b.key,'BINDING','Complete binding required');
      assert(!ids.has(b.id),'DUPLICATE_ID',`Duplicate binding ${b.id}`);ids.add(b.id);
      const source=catalog.get(b.id);assert(source,'BINDING',`Unrecognized canonical ${kind} ${b.id}`);
      const hostMap=kind==='actuator'?actuatorHost:sensorHost;
      const host=hostMap.get(`${b.pa}|${b.machine}|${b.key}`);
      assert(host,'HOST_BINDING',`Missing host binding ${b.pa}/${b.machine}/${b.key}`);
      assert(!Array.isArray(b.skus)||b.skus.every(sku=>byMachine.get(`${b.pa}|${b.machine}`)?.includes(sku)),'HOST_BINDING','SKU binding mismatch');
      if(kind==='actuator'){
        assert(source.type===b.type,'BINDING_TYPE','Canonical actuator type mismatch');
        assert((source.type==='binary')===(host.valueType==='boolean'),'HOST_BINDING_TYPE','Host actuator type mismatch');
        if(source.type!=='binary'){
          assert(source.min===b.min&&source.max===b.max,'BINDING_RANGE','Actuator limits differ from canonical configuration');
          if(host.minValue!==undefined)assert(Number(host.minValue)<=b.min,'HOST_BINDING_RANGE','Host minimum exceeds advanced permitted minimum');
          if(host.maxValue!==undefined)assert(Number(host.maxValue)>=b.max,'HOST_BINDING_RANGE','Host maximum below advanced permitted maximum');
        }
      }
      return {...b};
    });
  }
  const sensors=collect(bindings?.sensors,'sensor',new Map(engineConfig.sensors.map(x=>[x.id,x])));
  const actuators=collect(bindings?.actuators,'actuator',new Map(engineConfig.actuators.map(x=>[x.id,x])));
  // All physical references occurring in an approved canonical pack must have explicit bindings.
  assert(sensors.length===engineConfig.sensors.length&&actuators.length===engineConfig.actuators.length,'BINDING','All canonical sensors and actuators must be bound before activation');
  const pack={schemaVersion:'taaib.group2.host-rules/1',enabled:false,approved:true,semanticValidated:true,
    vcppsId,tenantId,configHash:compiled.configHash,scaffoldRevision,
    rules:deepClone(engineConfig.rules),variables:deepClone(engineConfig.plcVariables||[]),timers:deepClone(engineConfig.plcTimers||[]),latches:deepClone(engineConfig.plcLatches||[]),symbols:deepClone(engineConfig.symbols||{}),
    sensorThresholds:deepClone(Object.fromEntries(engineConfig.sensors.map(s=>[s.id,s.thresholds||{}]))),bindings:deepClone({sensors,actuators}),
    provenance:{approvedBy:String(approvedBy),source:String(configurationProvenance.source||'approved-canonical-draft'),sourceRevision:String(configurationProvenance.revision||'')}
  };
  // Server-side host must persist pack, validated hash and scaffold revision as one authorized configuration change.
  return {pack,hostConfigurationFields:{group2ConfigHash:compiled.configHash,group2ScaffoldRevision:scaffoldRevision},compilerSummary:compiled.semanticSummary,bindingGraph:compiled.bindingGraph};
}
module.exports={createHostPack};
