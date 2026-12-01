'use strict';
const { EngineError, plain, clone, digest, safeId } = require('./util');
const {validateExtensions} = require('./cp03-schema');
const {validateSkuModels}=require('./cp04-sku');

const VERSION = '0.2.0-cp02';
const SUPPORTED_OPS = new Set(['gt','gte','lt','lte','eq','ne']);
const ACTIONS = new Set(['binary','analog','percentage','setpoint','setVariable','setLatch','resetLatch','resetTimer']);
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const MAX = Object.freeze({areas:2000,machines:10000,sensors:50000,actuators:50000,plcs:10000,rules:50000,variables:50000,conditions:1024,depth:16,issues:500});
function issue(issues,code,path,message,severity='error') {
  if(issues.length<MAX.issues) issues.push({severity,code,path,message});
}
function fields(obj, allowed, issues, path) { if(!plain(obj)) return; for(const k of Object.keys(obj)) if(!allowed.includes(k)) issue(issues,'UNSUPPORTED',path?`${path}.${k}`:k,'Unknown or unsupported field (fail closed)'); }
function idOK(v) {return typeof v==='string'&&IDENTIFIER.test(v)&&!['__proto__','prototype','constructor'].includes(v);}
function requireId(value,issues,path) {if(!idOK(value)) issue(issues,'IDENTIFIER_INVALID',path,'Safe 1–128 character identifier required');}
function list(config,k,issues,cap){
  if(config[k]===undefined && ['plcVariables'].includes(k))return [];
  if(!Array.isArray(config[k])){issue(issues,'SCHEMA',k,`${k} must be an array`);return [];}
  if(config[k].length>cap){issue(issues,'LIMIT',k,`Too many records; maximum ${cap}`);return [];}return config[k];
}
function unique(items,k,issues){const map=new Map();for(let i=0;i<items.length;i++){
  const item=items[i];if(!plain(item)){issue(issues,'SCHEMA',`${k}[${i}]`,'Object required');continue;}
  if(!idOK(item.id)){issue(issues,'IDENTIFIER_INVALID',`${k}[${i}].id`,'Safe id required');continue;}
  if(map.has(item.id))issue(issues,'DUPLICATE_ID',`${k}[${i}]`,`Duplicate ${item.id}`);
  else map.set(item.id,item);
}return map;}
function num(v) {return typeof v==='number'&&Number.isFinite(v);}
function typeOfRef(ref, ctx, issues, path){
  if(!plain(ref)){issue(issues,'SCHEMA',path,'Typed reference object required');return null;}
  if(ref.kind==='number'){fields(ref,['kind','value'],issues,path);if(!num(ref.value))issue(issues,'TYPE',path,'Finite numeric literal required');return 'number';}
  if(ref.kind==='boolean'){fields(ref,['kind','value'],issues,path);if(typeof ref.value!=='boolean')issue(issues,'TYPE',path,'Boolean literal required');return 'boolean';}
  if(ref.kind==='sensor'){fields(ref,['kind','id'],issues,path);if(!ctx.sensors.has(ref.id))issue(issues,'REF',path,`Unknown sensor ${ref.id}`);return 'number';}
  if(ref.kind==='actuator'){fields(ref,['kind','id'],issues,path);const a=ctx.actuators.get(ref.id);if(!a)issue(issues,'REF',path,`Unknown actuator ${ref.id}`);return a?.type==='binary'?'boolean':'number';}
  if(ref.kind==='variable'){fields(ref,['kind','id'],issues,path);const v=ctx.variables.get(ref.id);if(!v)issue(issues,'REF',path,`Unknown PLC variable ${ref.id}`);return v?.type??null;}
  if(ref.kind==='latch'){fields(ref,['kind','id'],issues,path);if(!ctx.latches?.has(ref.id))issue(issues,'REF',path,`Unknown PLC latch ${ref.id}`);return 'boolean';}
  if(ref.kind==='timer'){fields(ref,['kind','id','property'],issues,path);if(!ctx.timers?.has(ref.id))issue(issues,'REF',path,`Unknown PLC timer ${ref.id}`);if(!['done','elapsedMs'].includes(ref.property))issue(issues,'UNSUPPORTED',path,'Timer property must be done or elapsedMs');return ref.property==='done'?'boolean':'number';}
  if(ref.kind==='symbol'){
    fields(ref,['kind','id','sensorId'],issues,path);
    if(!idOK(ref.id))issue(issues,'IDENTIFIER_INVALID',`${path}.id`,'Symbol name invalid');
    if(ref.sensorId!==undefined){
      const sensor=ctx.sensors.get(ref.sensorId);
      if(!sensor)issue(issues,'REF',`${path}.sensorId`,'Sensor for symbolic threshold not found');
      else if(!plain(sensor.thresholds)||!Object.hasOwn(sensor.thresholds,ref.id))issue(issues,'SYMBOL_UNRESOLVED',path,`Symbol '${ref.id}' is not bound on sensor '${ref.sensorId}'`);
    } else if(!Object.hasOwn(ctx.symbols,ref.id)) issue(issues,'SYMBOL_UNRESOLVED',path,`Global symbol '${ref.id}' not defined`);
    return 'number';
  }
  issue(issues,'UNSUPPORTED',`${path}.kind`,'Unsupported operand/reference kind');return null;
}
function validateCondition(node,ctx,issues,path,depth,counter){
  if(depth>MAX.depth || ++counter.n>MAX.conditions){issue(issues,'LIMIT',path,'Condition nesting or node limit exceeded');return;}
  if(!plain(node)){issue(issues,'SCHEMA',path,'Condition must be object');return;}
  if(Object.hasOwn(node,'all')||Object.hasOwn(node,'any')){
    const key=Object.hasOwn(node,'all')?'all':'any';fields(node,[key],issues,path);
    const arr=node[key];if(!Array.isArray(arr)||arr.length<1||arr.length>128){issue(issues,'SCHEMA',`${path}.${key}`,'Nonempty bounded condition list required');return;}
    arr.forEach((v,i)=>validateCondition(v,ctx,issues,`${path}.${key}[${i}]`,depth+1,counter));return;
  }
  if(Object.hasOwn(node,'not')){fields(node,['not'],issues,path);validateCondition(node.not,ctx,issues,`${path}.not`,depth+1,counter);return;}
  fields(node,['op','left','right'],issues,path);
  if(!SUPPORTED_OPS.has(node.op))issue(issues,'UNSUPPORTED',`${path}.op`,'Unsupported comparison operator');
  const lt=typeOfRef(node.left,ctx,issues,`${path}.left`);
  const rt=typeOfRef(node.right,ctx,issues,`${path}.right`);
  if(lt && rt && (lt!==rt || (lt==='boolean'&&!['eq','ne'].includes(node.op))))issue(issues,'TYPE',path,'Operands have incompatible types or Boolean is used in ordering comparison');
}
function validateActions(arr,ctx,issues,path,rule){
  if(!Array.isArray(arr)){issue(issues,'SCHEMA',path,'Action array required');return;}
  if(arr.length>256){issue(issues,'LIMIT',path,'Too many actions');return;}
  for(let i=0;i<arr.length;i++){
    const a=arr[i], p=`${path}[${i}]`;
    if(!plain(a)){issue(issues,'SCHEMA',p,'Action object required');continue;}
    if(!ACTIONS.has(a.type)){issue(issues,'UNSUPPORTED',p,'Unsupported action type');continue;}
    if(a.type==='setLatch'||a.type==='resetLatch'||a.type==='resetTimer'){
      const isTimer=a.type==='resetTimer';fields(a,['type',isTimer?'timerId':'latchId'],issues,p);
      const target=isTimer?ctx.timers?.get(a.timerId):ctx.latches?.get(a.latchId);
      if(!target)issue(issues,'REF',p,isTimer?'Unknown PLC timer':'Unknown PLC latch');
      else if(target.plcId!==rule.plcId)issue(issues,'OWNERSHIP',p,'Only owning PLC may control its timer/latch');
      continue;
    }
    if(a.type==='setVariable'){
      fields(a,['type','variableId','value'],issues,p);
      const v=ctx.variables.get(a.variableId);
      if(!v) issue(issues,'REF',`${p}.variableId`,'Unknown PLC variable');
      else if(v.plcId!==rule.plcId)issue(issues,'OWNERSHIP',`${p}.variableId`,'Only owning PLC may write this variable; cross-PLC reads are allowed');
      const vt=typeOfRef(a.value,ctx,issues,`${p}.value`);
      if(v&&vt&&v.type!==vt)issue(issues,'TYPE',p,'Variable assignment type mismatch');
      continue;
    }
    fields(a,['type','actuatorId','value'],issues,p);
    const actuator=ctx.actuators.get(a.actuatorId);
    if(!actuator){issue(issues,'REF',`${p}.actuatorId`,'Unknown actuator');continue;}
    if(actuator.type!==a.type)issue(issues,'UNSUPPORTED',p,`Actuator type '${actuator.type}' incompatible with action '${a.type}'`);
    const vt=typeOfRef(a.value&&typeof a.value==='object'?a.value:typeof a.value==='boolean'?{kind:'boolean',value:a.value}:{kind:'number',value:a.value},ctx,issues,`${p}.value`);
    if(vt!==(a.type==='binary'?'boolean':'number'))issue(issues,'TYPE',p,'Actuator command value type mismatch');
    if(num(a.value)&&actuator.type!=='binary'&&(a.value<actuator.min||a.value>actuator.max))issue(issues,'RANGE',p,'Command outside configured actuator range');
  }
}
function validate(config){
 const issues=[];
 if(!plain(config))return {valid:false,issues:[{severity:'error',code:'SCHEMA',path:'',message:'Configuration must be an object'}],ruleCoverage:{received:0,supported:0,rejected:0}};
 if(config.schemaVersion!=='taaib.engine.config/1')issue(issues,'SCHEMA','schemaVersion','Expected taaib.engine.config/1');
 if(!idOK(config.plantId))issue(issues,'SCHEMA','plantId','Safe plantId required');
 if(typeof config.modelVersion!=='string'||!config.modelVersion.trim()||config.modelVersion.length>128)issue(issues,'SCHEMA','modelVersion','Nonempty <=128-character version required');
 fields(config,['schemaVersion','plantId','modelVersion','description','processAreas','machines','sensors','actuators','plcs','rules','plcVariables','symbols','machineModels','bpProfiles','ambpProfiles','plcTimers','plcLatches','skuModels'],issues,'');
 if(config.description!==undefined&&typeof config.description!=='string')issue(issues,'TYPE','description','Description must be string');
 const areas=unique(list(config,'processAreas',issues,MAX.areas),'processAreas',issues);
 const machines=unique(list(config,'machines',issues,MAX.machines),'machines',issues);
 const sensors=unique(list(config,'sensors',issues,MAX.sensors),'sensors',issues);
 const actuators=unique(list(config,'actuators',issues,MAX.actuators),'actuators',issues);
 const plcs=unique(list(config,'plcs',issues,MAX.plcs),'plcs',issues);
 const variables=unique(list(config,'plcVariables',issues,MAX.variables),'plcVariables',issues);
 const rulesList=list(config,'rules',issues,MAX.rules);
 const rules=unique(rulesList,'rules',issues);
 let symbols={};
 if(config.symbols!==undefined){if(!plain(config.symbols))issue(issues,'SCHEMA','symbols','Symbol table must be an object');else{
   symbols=config.symbols;
   if(Object.keys(symbols).length>50000)issue(issues,'LIMIT','symbols','Too many symbols');
   for(const [k,v] of Object.entries(symbols)){requireId(k,issues,`symbols.${k}`);if(!num(v))issue(issues,'TYPE',`symbols.${k}`,'Finite numeric symbol value required');}
 }}
 for(const [id,a]of areas) fields(a,['id','description'],issues,`processAreas.${id}`);
 for(const [id,m]of machines){
   fields(m,['id','processAreaId','ratedCapacity','capacityUnit'],issues,`machines.${id}`);
   if(!areas.has(m.processAreaId))issue(issues,'REF',`machines.${id}.processAreaId`,'Unknown process area');
   if(!num(m.ratedCapacity)||m.ratedCapacity<0)issue(issues,'TYPE',`machines.${id}.ratedCapacity`,'Finite nonnegative capacity required');
   if(m.capacityUnit!==undefined&&(typeof m.capacityUnit!=='string'||m.capacityUnit.length>32||!m.capacityUnit))issue(issues,'TYPE',`machines.${id}.capacityUnit`,'Nonempty unit <=32 chars required');
 }
 for(const [id,p]of plcs){fields(p,['id','processAreaId'],issues,`plcs.${id}`);if(p.processAreaId!==undefined&&!areas.has(p.processAreaId))issue(issues,'REF',`plcs.${id}.processAreaId`,'Unknown PLC process area');}
 for(const [id,s]of sensors){
   fields(s,['id','machineId','value','thresholds'],issues,`sensors.${id}`);
   if(!machines.has(s.machineId))issue(issues,'REF',`sensors.${id}.machineId`,'Unknown machine');
   if(!num(s.value))issue(issues,'TYPE',`sensors.${id}.value`,'Finite initial sensor value required');
   if(s.thresholds!==undefined){
     if(!plain(s.thresholds))issue(issues,'SCHEMA',`sensors.${id}.thresholds`,'Threshold map required');
     else for(const [name,v]of Object.entries(s.thresholds)){requireId(name,issues,`sensors.${id}.thresholds.${name}`);if(!num(v))issue(issues,'TYPE',`sensors.${id}.thresholds.${name}`,'Finite number required');}
   }
 }
 for(const [id,a]of actuators){
   fields(a,['id','machineId','type','min','max','initial','unit'],issues,`actuators.${id}`);
   if(!machines.has(a.machineId))issue(issues,'REF',`actuators.${id}.machineId`,'Unknown machine');
   if(!['binary','analog','percentage','setpoint'].includes(a.type)){issue(issues,'UNSUPPORTED',`actuators.${id}.type`,'Supported actuator types: binary, analog, percentage, setpoint');continue;}
   if(a.type==='binary'){
     for(const k of ['min','max','unit']) if(a[k]!==undefined)issue(issues,'UNSUPPORTED',`actuators.${id}.${k}`,'Binary actuator has no numeric range or unit');
     if(a.initial!==undefined&&typeof a.initial!=='boolean')issue(issues,'TYPE',`actuators.${id}.initial`,'Binary initial must be Boolean');
   }else{
     if(!num(a.min)||!num(a.max)||a.min>=a.max)issue(issues,'RANGE',`actuators.${id}`,'min and max required with min < max');
     if(a.type==='percentage'&&(a.min!==0||a.max!==100))issue(issues,'RANGE',`actuators.${id}`,'Percentage actuator must have 0..100 range');
     if(a.initial!==undefined&&(!num(a.initial)||a.initial<a.min||a.initial>a.max))issue(issues,'RANGE',`actuators.${id}.initial`,'Initial must be in configured range');
     if(typeof a.unit!=='string'||!a.unit||a.unit.length>32)issue(issues,'TYPE',`actuators.${id}.unit`,'Typed actuator requires engineering unit <=32 chars');
   }
 }
 for(const [id,v]of variables){
   fields(v,['id','plcId','type','initial'],issues,`plcVariables.${id}`);
   if(!plcs.has(v.plcId))issue(issues,'REF',`plcVariables.${id}.plcId`,'Unknown variable owner PLC');
   if(!['boolean','number'].includes(v.type))issue(issues,'TYPE',`plcVariables.${id}.type`,'Variable must be Boolean or number');
   if(v.type==='boolean'&&typeof v.initial!=='boolean'||v.type==='number'&&!num(v.initial))issue(issues,'TYPE',`plcVariables.${id}.initial`,'Initial value type mismatch');
 }
 const ctx={areas,machines,sensors,actuators,plcs,variables,symbols};
 const dynamics=validateExtensions(config,ctx,issues,issue,validateCondition);
 const skuAccounting=validateSkuModels(config,ctx,issues,issue);
 for(const [id,r]of rules){
   const p=`rules.${id}`;
   fields(r,['id','plcId','processAreaId','priority','when','then','else','elseIf','description'],issues,p);
   if(!plcs.has(r.plcId))issue(issues,'REF',`${p}.plcId`,'Unknown PLC');
   if(r.processAreaId!==undefined&&!areas.has(r.processAreaId))issue(issues,'REF',`${p}.processAreaId`,'Unknown rule process area');
   if(!Number.isSafeInteger(r.priority)||r.priority<0||r.priority>1000000)issue(issues,'TYPE',`${p}.priority`,'Priority must be integer 0..1,000,000');
   validateCondition(r.when,ctx,issues,`${p}.when`,0,{n:0});
   validateActions(r.then,ctx,issues,`${p}.then`,r);
   validateActions(r.else,ctx,issues,`${p}.else`,r);
   if(r.elseIf!==undefined){
     if(!Array.isArray(r.elseIf)||r.elseIf.length>128)issue(issues,'SCHEMA',`${p}.elseIf`,'elseIf must be bounded list');
     else r.elseIf.forEach((v,i)=>{
       const ep=`${p}.elseIf[${i}]`;if(!plain(v)){issue(issues,'SCHEMA',ep,'elseIf branch object required');return;}
       fields(v,['when','then'],issues,ep);
       validateCondition(v.when,ctx,issues,`${ep}.when`,0,{n:0});validateActions(v.then,ctx,issues,`${ep}.then`,r);
     });
   }
 }
 const rejected=new Set();
 for(const entry of issues.filter(x=>x.severity==='error')){
   const m=entry.path.match(/^rules\.([^.[\]]+)/);
   if(m)rejected.add(m[1]);
 }
 // Model-level errors render activation blocked even when all individual rules are syntactically acceptable.
 const ruleCoverage={received:rulesList.length,supported:Math.max(0,rules.size-rejected.size),rejected:rejected.size};
 const valid=issues.every(x=>x.severity!=='error');
 const graph=valid?bindingGraphFor(config):[];
 const crossAreaReadCount=graph.reduce((n,g)=>n+g.reads.filter(x=>x.crossArea).length,0);
 const crossPlcReadCount=graph.reduce((n,g)=>n+g.reads.filter(x=>x.crossPlc).length,0);
 return {valid,issues,ruleCoverage,semanticSummary:{rules:rules.size,plcs:plcs.size,variables:variables.size,symbols:Object.keys(symbols).length,actuatorTypes:[...new Set([...actuators.values()].map(a=>a.type))].sort(),crossAreaReadCount,crossPlcReadCount,crossAreaRuleCount:graph.filter(g=>g.reads.some(r=>r.crossArea)).length,dynamics,skuAccounting}};
}
function bindingGraphFor(config) {
 const sensorById=new Map(config.sensors.map(s=>[s.id,s]));
 const machineById=new Map(config.machines.map(m=>[m.id,m]));
 const plcById=new Map(config.plcs.map(p=>[p.id,p]));
 const variableById=new Map((config.plcVariables||[]).map(v=>[v.id,v]));
 function readRefs(node,refs){
   if(!node||typeof node!=='object')return;
   if(Object.hasOwn(node,'all'))return node.all.forEach(x=>readRefs(x,refs));
   if(Object.hasOwn(node,'any'))return node.any.forEach(x=>readRefs(x,refs));
   if(Object.hasOwn(node,'not'))return readRefs(node.not,refs);
   for(const x of [node.left,node.right])if(x&&['sensor','actuator','variable','symbol','timer','latch'].includes(x.kind))refs.push({kind:x.kind,id:x.id,sensorId:x.sensorId,property:x.property});
 }
 return config.rules.map(r=>{
   const home=r.processAreaId||plcById.get(r.plcId)?.processAreaId||null, refs=[];
   readRefs(r.when,refs);
   for(const b of r.elseIf||[])readRefs(b.when,refs);
   for(const a of [...r.then,...r.else,...(r.elseIf||[]).flatMap(b=>b.then)])if(a.value&&typeof a.value==='object'){
     const x=a.value;if(['sensor','actuator','variable','symbol','timer','latch'].includes(x.kind))refs.push({kind:x.kind,id:x.id,sensorId:x.sensorId,property:x.property});
   }
   const outputs=[...r.then,...r.else,...(r.elseIf||[]).flatMap(b=>b.then)].map(a=>({kind:a.type==='setVariable'?'variable':a.type==='setLatch'||a.type==='resetLatch'?'latch':a.type==='resetTimer'?'timer':'actuator',id:a.variableId||a.latchId||a.timerId||a.actuatorId}));
   const reads=refs.map(x=>{
     let toArea=null,ownerPlcId=null;
     if(x.kind==='sensor')toArea=machineById.get(sensorById.get(x.id)?.machineId)?.processAreaId||null;
     if(x.kind==='variable'){ownerPlcId=variableById.get(x.id)?.plcId||null;toArea=plcById.get(ownerPlcId)?.processAreaId||null;}
     if(x.kind==='timer'){ownerPlcId=(config.plcTimers||[]).find(t=>t.id===x.id)?.plcId||null;toArea=plcById.get(ownerPlcId)?.processAreaId||null;}
     if(x.kind==='latch'){ownerPlcId=(config.plcLatches||[]).find(t=>t.id===x.id)?.plcId||null;toArea=plcById.get(ownerPlcId)?.processAreaId||null;}
     return {...x,toArea,ownerPlcId,crossArea:Boolean(home&&toArea&&home!==toArea),crossPlc:Boolean(ownerPlcId&&ownerPlcId!==r.plcId)};
   });
   return {ruleId:r.id,plcId:r.plcId,processAreaId:home,reads,outputs};
 });
}
function compile(config){
 const check=validate(config);
 if(!check.valid)throw new EngineError('VALIDATION_FAILED','Configuration cannot be compiled',check);
 const normalized=clone(config), configHash=digest(normalized);
 const rules=[...normalized.rules].sort((a,b)=>b.priority-a.priority||a.id.localeCompare(b.id));
 return {engineVersion:VERSION,schemaVersion:normalized.schemaVersion,modelVersion:normalized.modelVersion,plantId:normalized.plantId,configHash,config:normalized,rules,semanticSummary:check.semanticSummary,bindingGraph:bindingGraphFor(normalized)};
}
module.exports={VERSION,validate,compile,MAX};
