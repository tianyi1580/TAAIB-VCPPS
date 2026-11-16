'use strict';
/** CP06: read-only host evidence projection and strictly scoped UI commands.
 * Exactly ONE Marek cyclic scheduler and ONE material-flow writer remain authoritative.
 * Never passes UI-supplied simulation data into PLC or runtime state.
 */
const crypto=require('node:crypto');
const err=(code,message)=>Object.assign(new Error(message),{code});
const copy=x=>JSON.parse(JSON.stringify(x));
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const clean=x=>typeof x==='string'?x.trim():'';
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const capped=(x,max=120)=>Array.isArray(x)?x.slice(-max):[];
const BOUND=3500;const MAX_SCOPES=256;
const KEY=(t,v)=>`${t}\u0000${v}`;
const FILTER=/^[a-zA-Z0-9_.:|-]{1,128}$/;
const ACTIONS=new Set(['uiQuery','uiValidateCurrent','createRun','start','pause','resume','stop','step','activate','checkpoint','replay']);
const CONTROL=new Set(['createRun','start','pause','resume','stop','step','activate','checkpoint']);
const QUERIES=new Set(['overview','validation','live','trace','replay']);
function normalizeEvidence(e,scan,index){
 const type=clean(e?.type)||'event';const sourceScan=Number.isSafeInteger(e?.scanId)?e.scanId:Number.isSafeInteger(e?.scan)?e.scan:null;const id=crypto.createHash('sha256').update(JSON.stringify([index,e])).digest('hex').slice(0,16);
 return {id,scanId:sourceScan,observedAtScan:scan,type,simTimeMs:finite(e?.simTimeMs)?e.simTimeMs:null,ruleId:clean(e?.ruleId||e?.rule),plcId:clean(e?.plcId),machineId:clean(e?.machine||e?.machineId),sensorId:clean(e?.sensor||e?.sensorId),actuatorId:clean(e?.actuatorId),skuId:clean(e?.sku||e?.skuId),status:clean(e?.status||e?.reason),value:finite(e?.value)?e.value:null,capacityFactor:finite(e?.capacityFactor)?e.capacityFactor:null,quantity:finite(e?.quantity)?e.quantity:null,reading:finite(e?.reading)?e.reading:null,trigger:clean(e?.trigger),source:'host-committed',details:copy(e||{})};
}
function projectSnapshot(base,scope){
 if(!obj(base))throw err('SNAPSHOT_INVALID','Verified host base payload must be an object');
 const version=base.group2State,operational=base.group2OperationalState;
 const sc=finite(version?.scan)?version.scan:finite(operational?.scan)?operational.scan:0;
 const machineRows=Object.entries(obj(operational?.machines)?operational.machines:{}).slice(0,BOUND).map(([id,m])=>({machineId:id,status:m.available===false?'UNAVAILABLE':finite(m.capacityFactor)&&m.capacityFactor<1?'DERATED':'RUNNING',capacityFactor:finite(m.capacityFactor)?m.capacityFactor:null,available:m.available===true,controlFactor:finite(m.controlFactor)?m.controlFactor:null,bpFactor:finite(m.bpFactor)?m.bpFactor:null,failures:Number.isSafeInteger(m.failureCount)?m.failureCount:0,ageSeconds:finite(m.ageSeconds)?m.ageSeconds:null}));
 const sku=Object.entries(obj(base.skuProduction)?base.skuProduction:{}).slice(0,BOUND).map(([id,v])=>({id,kind:'productive',cumulative:finite(v?.total)?v.total:finite(v)?v:null,value:finite(v?.total)?v.total:finite(v)?v:null,unit:clean(v?.unit)||'configured output unit'}));
 const raw=[...capped(version?.events,250),...capped(operational?.events,250)];
 const events=raw.slice(-400).map((e,i)=>normalizeEvidence(e,sc,i));
 const data=obj(base.data)?base.data:{};
 const areas=obj(data.processAreas)?Object.values(data.processAreas).flatMap(v=>Array.isArray(v)?v:[]):Array.isArray(data.processAreas)?data.processAreas:[];
 const countMachines=new Set(),sensor=new Set(),actuator=new Set(),plc=new Set();
 for(const a of areas.slice(0,500))for(const m of (a?.machineries||a?.machines||[]).slice(0,1000)){
  const mi=clean(m.id||m.name);if(mi)countMachines.add(mi);
  for(const se of (m.sensors||[]))sensor.add(mi+'|'+(se.id||se.name));
  for(const ac of (m.actuators||[]))actuator.add(mi+'|'+(ac.id||ac.name));
 }
 for(const r of (data.plcLogic||[]))if(clean(r.plc||r.plcId))plc.add(r.plc||r.plcId);
 // CP12.1: never equate sensors to BP definitions, or machines to AMBP
 // models. Only an explicit approved host data source can establish these KPIs.
 const bpModels=Array.isArray(data.bpProfiles)?data.bpProfiles:Array.isArray(data.behaviorProfiles)?data.behaviorProfiles:null;
 const ambpModels=Array.isArray(data.ambpProfiles)?data.ambpProfiles:Array.isArray(data.advancedMachineBehaviorProfiles)?data.advancedMachineBehaviorProfiles:null;
 const derived=Array.isArray(base.derivedSkus)?base.derivedSkus:Array.isArray(data.derivedSkus)?data.derivedSkus:null;
 const plcRules=Array.isArray(data.plcLogic)?data.plcLogic:null;
 const counts={plcs:plc.size,processAreas:new Set(areas.map(a=>a?.id||a?.name)).size,machines:countMachines.size||machineRows.length,sensors:sensor.size,actuators:actuator.size,bps:bpModels?bpModels.length:null,ambps:ambpModels?ambpModels.length:null,productiveSkus:sku.length,derivedSkus:derived?derived.length:null,rules:plcRules?plcRules.length:null};
 const missingBindings=['BP_PROFILE_COUNT','AMBP_PROFILE_COUNT','DERIVED_SKU_COUNT'].filter((_,i)=>[bpModels,ambpModels,derived][i]===null);
 const metricsSource={bpCount:bpModels?'HOST_CONFIG':'UNMAPPED',ambpCount:ambpModels?'HOST_CONFIG':'UNMAPPED',derivedSkuCount:derived?'HOST_CONFIG':'UNMAPPED'};
 const simSeconds=finite(base.simulationTime)?base.simulationTime:0;
 const model={scope,configHash:clean(version?.configHash||operational?.configHash),modelVersion:clean(data?.group2ModelVersion||'Host configuration'),capabilityVersion:'Host Group 2 (CP03/04)',run:{runId:`host-${scope.vcppsId}`,status:clean(base.status||'UNKNOWN').toUpperCase(),scanId:sc,simulationTimeMs:simSeconds*1000,journalLength:0,telemetry:{pending:null}},counts,machines:machineRows,sku,events,ruleState:{variables:copy(version?.variables||{}),latches:copy(version?.latches||{}),timers:copy(version?.timers||{})},validation:{latestValidationPassed:false,draftReady:false,issues:[]},points:[],capturedAt:Date.now(),stage:'Host cyclic execution',missingBindings,metricsSource,lastProduction:finite(base.lastProductionUnits)?base.lastProductionUnits:null,scanLatencyMs:finite(base.scanLatencyMs)?base.scanLatencyMs:null};
 return model;
}
class HostEvidenceStore{
 constructor({limit=120,now=()=>Date.now(),ttlMs=3*60*60*1000}={}){this.records=new Map();this.limit=Math.min(240,Math.max(5,limit));this.now=now;this.ttlMs=ttlMs;}
 record(base,scope){
  if(!scope||![scope.tenantId,scope.vcppsId].every(x=>FILTER.test(clean(x))))throw err('SNAPSHOT_SCOPE','Trusted scope must identify tenant and vCPPS');
  if(base.tenantId&&base.tenantId!==scope.tenantId)throw err('SNAPSHOT_TENANT_MISMATCH','Host base tenant differs from trusted scope');
  if(base.vcppsId&&base.vcppsId!==scope.vcppsId)throw err('SNAPSHOT_VCPPS_MISMATCH','Host base vCPPS differs from trusted scope');
  const now=this.now();for(const [k,v] of this.records)if(now-v.at>this.ttlMs)this.records.delete(k);
  const snapshot=projectSnapshot(base,{tenantId:scope.tenantId,vcppsId:scope.vcppsId});
  const key=KEY(scope.tenantId,scope.vcppsId),prior=this.records.get(key);
  const epoch=clean(scope.runEpoch)||'legacy-host-run';
  if(prior&&snapshot.run.scanId<prior.snapshot.run.scanId&&epoch===prior.epoch)throw err('SNAPSHOT_OUT_OF_ORDER','Read-only snapshot cannot move scan backward within the same verified run');
  if(prior&&epoch!==prior.epoch&&scope.runEpoch===undefined)throw err('SNAPSHOT_EPOCH','Verified host run identifier required for restart');
  const points=prior?.epoch===epoch?prior.points:[];const old=points.at(-1); const p={scanId:snapshot.run.scanId,throughput:snapshot.lastProduction,latencyMs:snapshot.scanLatencyMs,eventCount:snapshot.events.length};
  if(old?.scanId===p.scanId)points[points.length-1]=p;else points.push(p);
  while(points.length>this.limit)points.shift();if(!this.records.has(key)&&this.records.size>=MAX_SCOPES){const oldest=[...this.records].sort((a,b)=>a[1].at-b[1].at)[0];if(oldest)this.records.delete(oldest[0]);}this.records.set(key,{snapshot,points,at:now,epoch});
  return {scanId:snapshot.run.scanId,at:now};
 }
 get(scope){const x=this.records.get(KEY(scope.tenantId,scope.vcppsId));if(!x||this.now()-x.at>this.ttlMs)return null;return {...copy(x.snapshot),points:copy(x.points)};}
}
function viewModel(snapshot,query,request={}){
 const s=snapshot||{scope:{},run:{status:'NO HOST SNAPSHOT',scanId:0},counts:{},machines:[],sku:[],events:[],points:[],validation:{latestValidationPassed:false,draftReady:false,issues:[]},configHash:'',capabilityVersion:'Host Group 2 (CP03/04)',modelVersion:'Host configuration'};
 const run=s.run,events=s.events||[],points=s.points||[];
 if(query==='overview')return {scope:s.scope,run,capabilityVersion:s.capabilityVersion,stage:snapshot?'Host snapshot':'Awaiting verified host snapshot',modelVersion:s.modelVersion,configHash:s.configHash,counts:s.counts,metricsSource:s.metricsSource,missingBindings:s.missingBindings,machines:s.machines,sku:s.sku,latestEvents:events.slice(-25),capabilities:{runControl:false,replay:false}};
 if(query==='validation')return {scope:s.scope,run,configHash:s.configHash,counts:s.counts,validation:s.validation,bindings:{total:0,items:[]},issues:[],source:'host validation requires trusted configuration callback'};
 if(query==='live')return {scope:s.scope,run,machines:s.machines,sku:s.sku,points,ruleEvaluations:events.filter(e=>/rule|plc/i.test(e.type)).slice(-100).map(x=>({ruleId:x.ruleId,plcId:x.plcId,branch:x.type,matched:typeof x.details?.matched==='boolean'?x.details.matched:null,verified:typeof x.details?.matched==='boolean',sourceScan:x.scanId})),ruleState:s.ruleState};
 if(query==='trace'){
  const eventType=clean(request.eventType);const list=eventType?events.filter(x=>x.type===eventType):events;
  const offset=Number.isSafeInteger(request.offset)&&request.offset>=0?Math.min(request.offset,10000):0;
  return {scope:s.scope,run,events:{total:list.length,offset,limit:100,items:list.slice(offset,offset+100)},eventTypes:[...new Set(events.map(x=>x.type))],points};
 }
 if(query==='replay')return {scope:s.scope,run,modelVersion:s.modelVersion,configHash:s.configHash,points,runA:{sku:s.sku},runB:null,journal:{total:0,items:[]},replaySupported:false,checkpointSupported:false};
 throw err('QUERY_INVALID','Unknown view');
}
class HostEngineUiService{
 constructor({resolveActor,resolveTarget,store,validateCurrent,control,replay,readHistory,audit}={}){
  if(typeof resolveActor!=='function'||typeof resolveTarget!=='function'||!(store instanceof HostEvidenceStore))throw err('HOST_CALLBACK_REQUIRED','Trusted actor, target, and read-only store are mandatory');
  this.host={resolveActor,resolveTarget,validateCurrent,control,replay,readHistory,audit};this.store=store;
 }
 async handle(req,transport){
  if(!obj(req)||!ACTIONS.has(req.operation))throw err('ACTION_INVALID','Unsupported engine operation');
  if(!FILTER.test(clean(req.correlationId)))throw err('CORRELATION','Request correlation required');
  const actor=await this.host.resolveActor(transport,req.operation);
  if(!actor||![actor.tenantId,actor.vcppsId,actor.userId,actor.clientId].every(x=>FILTER.test(clean(x))))throw err('UNAUTHORIZED','Host-verified identity and scope required');
  if(!actor.permissions?.includes('smart-manufacturing:engine:read'))throw err('FORBIDDEN','Missing execution read permission');
  const target=await this.host.resolveTarget(transport,actor);
  if(clean(target)!==actor.clientId)throw err('TARGET_MISMATCH','Trusted browser recipient must match verified identity');
  if(req.tenantId&&req.tenantId!==actor.tenantId||req.vcppsId&&req.vcppsId!==actor.vcppsId)throw err('SCOPE_MISMATCH','Browser requested a different tenant/vCPPS');
  const scope={tenantId:actor.tenantId,vcppsId:actor.vcppsId};
  if(req.operation==='uiQuery'){
   if(!QUERIES.has(req.query))throw err('QUERY_INVALID','Invalid engine view');
   let snap=this.store.get(scope);
   if(req.query==='validation'&&typeof this.host.validateCurrent==='function'){
    const validation=await this.host.validateCurrent(actor);
    if(!obj(validation)||validation.tenantId!==scope.tenantId||validation.vcppsId!==scope.vcppsId)throw err('VALIDATION_SCOPE','Host validation response must be scoped');
    if(!snap)snap={scope,run:{status:'NO HOST SNAPSHOT',scanId:0},counts:{},machines:[],sku:[],events:[],points:[],configHash:''};
    snap.validation=copy(validation.validation||{});snap.bindings=copy(validation.bindings||{total:0,items:[]});snap.configHash=validation.configHash||snap.configHash;
   }
   const out=viewModel(snap,req.query,req);
   if(req.query==='validation'&&snap?.bindings)out.bindings=snap.bindings;
   out.capabilities={control:typeof this.host.control==='function'&&actor.permissions.includes('smart-manufacturing:engine:control'),replay:typeof this.host.replay==='function'&&actor.permissions.includes('smart-manufacturing:engine:replay'),validation:typeof this.host.validateCurrent==='function'};
   return {target,correlationId:req.correlationId,result:out};
  }
  if(req.operation==='uiValidateCurrent'){
   if(typeof this.host.validateCurrent!=='function')throw err('VALIDATION_UNAVAILABLE','No trusted host validation adapter configured');
   const v=await this.host.validateCurrent(actor);if(v?.tenantId!==scope.tenantId||v?.vcppsId!==scope.vcppsId)throw err('VALIDATION_SCOPE','Untrusted validation scope');
   return {target,correlationId:req.correlationId,result:copy(v)};
  }
  if(req.operation==='replay'){
   if(!actor.permissions.includes('smart-manufacturing:engine:replay')||typeof this.host.replay!=='function')throw err('REPLAY_UNAVAILABLE','Trusted replay writer and permission required');
   const result=await this.host.replay(actor,{toScan:req.toScan});
   if(result?.tenantId!==scope.tenantId||result?.vcppsId!==scope.vcppsId)throw err('REPLAY_SCOPE','Replay scope mismatch');
   return {target,correlationId:req.correlationId,result:copy(result)};
  }
  if(CONTROL.has(req.operation)){
   if(!actor.permissions.includes('smart-manufacturing:engine:control')||typeof this.host.control!=='function')throw err('CONTROL_UNAVAILABLE','Existing scheduler control callback and permission required');
   const run=this.store.get(scope);
   const result=await this.host.control(actor,{operation:req.operation,expectedConfigHash:clean(req.expectedConfigHash),scan:run?.run?.scanId||0});
   if(result?.tenantId!==scope.tenantId||result?.vcppsId!==scope.vcppsId)throw err('CONTROL_SCOPE','Control response scope mismatch');
   if(typeof this.host.audit==='function')await this.host.audit({actor,operation:req.operation,result});
   return {target,correlationId:req.correlationId,result:copy(result)};
  }
  throw err('ACTION_INVALID','Unsupported engine operation');
 }
}
module.exports={HostEvidenceStore,HostEngineUiService,viewModel,projectSnapshot,normalizeEvidence};
