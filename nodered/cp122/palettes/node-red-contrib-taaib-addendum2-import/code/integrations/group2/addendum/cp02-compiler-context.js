'use strict';
// Validation-only engine context for the CP05 preview (CP12.2 rule review).
// Structure comes ONLY from the trusted as-built scaffold, restricted to workbook assets that CP02
// reconciliation matched to it. Engine typing (actuator type/range/unit, priority labels) comes ONLY
// from host records that an engineer proposed and an independent reviewer approved.
// Nothing is inferred from workbook prose, names, units or library columns.
// The context is used to validate rule ASTs; it is never a runtime or promotion configuration.
const {validate}=require('../../../../references/group2-seed/src/compiler');
const {DEFAULT_PRIORITIES}=require('./cp02-semantic');
const ID=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const UNSAFE=new Set(['__proto__','constructor','prototype']);
const ACTUATOR_TYPES=Object.freeze(['binary','percentage','analog','setpoint']);
const MAX_PRIORITY=1000000;
const clean=v=>String(v==null?'':v).trim();
const safeId=v=>ID.test(v)&&!UNSAFE.has(v);
const plain=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const finite=v=>typeof v==='number'&&Number.isFinite(v);

// One engine actuator definition from an approved typing record; null when the record is incomplete.
function typedActuator(id,machineId,t){
  if(!plain(t)||!ACTUATOR_TYPES.includes(t.type))return null;
  if(t.type==='binary')return {id,machineId,type:'binary'};
  const unit=clean(t.unit);
  if(!finite(t.min)||!finite(t.max)||t.min>=t.max||!unit||unit.length>32)return null;
  if(t.type==='percentage'&&(t.min!==0||t.max!==100))return null;
  return {id,machineId,type:t.type,min:t.min,max:t.max,unit};
}
// Shape check for one proposed typing (used before anything is stored).
function checkActuatorTyping(t){
  if(!plain(t))return 'Typing must be an object';
  for(const k of Object.keys(t))if(!['type','min','max','unit'].includes(k))return `Unsupported typing field ${k}`;
  if(!ACTUATOR_TYPES.includes(t.type))return `Actuator type must be one of ${ACTUATOR_TYPES.join(', ')}`;
  if(t.type==='binary'){if(t.min!==undefined||t.max!==undefined||t.unit!==undefined)return 'Binary actuator has no range or unit';return null;}
  if(!finite(t.min)||!finite(t.max)||t.min>=t.max)return 'min and max numbers with min < max are required';
  if(t.type==='percentage'&&(t.min!==0||t.max!==100))return 'Percentage actuator range must be 0..100';
  const unit=clean(t.unit);if(!unit||unit.length>32)return 'Engineering unit (1-32 characters) is required';
  return null;
}
function effectivePriorityMap(approved){
  const out={...DEFAULT_PRIORITIES};
  if(plain(approved))for(const [label,value]of Object.entries(approved)){
    const l=clean(label);
    if(!l||l.length>32||UNSAFE.has(l)||Object.hasOwn(DEFAULT_PRIORITIES,l))continue; // code defaults are never overridden
    if(Number.isSafeInteger(value)&&value>=0&&value<=MAX_PRIORITY)out[l]=value;
  }
  return out;
}
// Validate ONE canonical rule against the context plus proposed (not yet approved) actuator typings.
// Used only to refuse proposals the engine compiler would reject; it approves nothing.
function trialValidate(engineConfig,rule,proposedTypings={}){
  if(!plain(engineConfig))return {valid:false,issues:[{code:'COMPILER_CONTEXT_REQUIRED',path:'',message:'No engine validation context'}]};
  const hostActuators=new Map(engineConfig.actuators.map(a=>[a.id,a]));
  const actuators=[...engineConfig.actuators];
  for(const [id,t]of Object.entries(plain(proposedTypings)?proposedTypings:{})){
    if(hostActuators.has(id))continue;
    const mid=plain(t)&&typeof t.machineId==='string'?t.machineId:null;
    const def=mid?typedActuator(id,mid,t):null;
    if(def)actuators.push(def);
  }
  const res=validate({...engineConfig,actuators,rules:[rule]});
  return {valid:res.valid,issues:res.issues.slice(0,20).map(x=>({code:x.code,path:x.path,message:x.message}))};
}
function buildCompilerContext({draft,asBuilt,reconciliation,typing={}}={}){
  if(!plain(asBuilt)||!plain(reconciliation)||!Array.isArray(reconciliation.bindings)||reconciliation.fingerprint==null)
    return {context:null,reason:'SCAFFOLD_NOT_RECONCILED',summary:null};
  const actTyping=plain(typing.actuators)?typing.actuators:{};
  const areas=new Set();
  for(const a of Array.isArray(asBuilt.processAreas)?asBuilt.processAreas:[]){const id=clean(a&&a.id);if(safeId(id))areas.add(id);}
  const machines=new Map();
  for(const m of Array.isArray(asBuilt.machines)?asBuilt.machines:[]){
    const id=clean(m&&m.id),pa=clean(m&&m.processAreaId);
    if(safeId(id)&&areas.has(pa)&&!machines.has(id))machines.set(id,{id,processAreaId:pa,ratedCapacity:0});
  }
  const hostIndex=kind=>new Map((Array.isArray(asBuilt[kind])?asBuilt[kind]:[]).map(x=>[clean(x&&x.id),x]));
  const hostSensors=hostIndex('sensors'),hostActuators=hostIndex('actuators');
  const sensors=new Map(),actuators=new Map(),untyped=new Map(),conflicts=new Set(plain(typing.conflicts)?Object.keys(typing.conflicts):Array.isArray(typing.conflicts)?typing.conflicts:[]);
  for(const b of reconciliation.bindings){
    const id=clean(b&&b.sourceId);if(!safeId(id))continue;
    if(b.kind==='sensors'){
      const mid=clean(hostSensors.get(clean(b.targetId))?.machineId);
      if(machines.has(mid)&&!sensors.has(id))sensors.set(id,{id,machineId:mid,value:0});
    }else if(b.kind==='actuators'){
      const mid=clean(hostActuators.get(clean(b.targetId))?.machineId);
      if(!machines.has(mid)||actuators.has(id))continue;
      const def=conflicts.has(id)?null:typedActuator(id,mid,actTyping[id]);
      if(def)actuators.set(id,def);else untyped.set(id,mid);
    }
  }
  for(const id of actuators.keys())untyped.delete(id);
  const plcs=[];const seen=new Set();
  for(const p of Array.isArray(asBuilt.plcs)?asBuilt.plcs:[]){const id=clean(p&&p.id);if(safeId(id)&&!seen.has(id)){seen.add(id);plcs.push({id});}}
  const plantId=safeId(clean(asBuilt.vcppsId))?clean(asBuilt.vcppsId):'vcpps';
  const engineConfig={schemaVersion:'taaib.engine.config/1',plantId,modelVersion:clean(asBuilt.revision).slice(0,128)||'unrevisioned',
    processAreas:[...areas].map(id=>({id})),machines:[...machines.values()],sensors:[...sensors.values()],actuators:[...actuators.values()],plcs,rules:[]};
  const summary={processAreas:areas.size,machines:machines.size,sensors:sensors.size,typedActuators:actuators.size,untypedActuators:untyped.size,typingConflicts:conflicts.size,plcs:plcs.length};
  const base=validate(engineConfig);
  if(!base.valid)return {context:null,reason:'COMPILER_CONTEXT_INVALID',summary,issues:base.issues.slice(0,10).map(x=>`${x.code}: ${x.path}`)};
  return {reason:null,summary,context:{engineConfig,actuatorTypes:Object.fromEntries([...actuators.values()].map(a=>[a.id,a.type])),variableTypes:{},symbols:[],
    sensorTags:[...sensors.keys()],untypedActuators:[...untyped].map(([id,machineId])=>({id,machineId})).sort((a,b)=>a.id<b.id?-1:1),priorityMap:effectivePriorityMap(typing.priorities)}};
}
module.exports={buildCompilerContext,trialValidate,effectivePriorityMap,checkActuatorTyping,typedActuator,ACTUATOR_TYPES,MAX_PRIORITY};
