/* TAAIB Group 2 CP03 host adapter - portable Node-RED Function compatible kernel.
 * No imports, I/O, timers, global state, production accounting, or second scheduler.
 * This same source is embedded verbatim in the paste-ready Function node.
 */
const TAAIB_GROUP2_HOST_BRIDGE = (() => {
  'use strict';
  const MAX = {rules:50000,variables:50000,timers:20000,latches:20000,bindings:50000,events:200,depth:16,conditions:5000};
  const own = (o,k)=>Object.prototype.hasOwnProperty.call(o,k);
  const plain = x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)!==null || x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===null;
  const id = x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(x)&&!['__proto__','prototype','constructor'].includes(x);
  const finite = x=>typeof x==='number'&&Number.isFinite(x);
  function fail(code,message){const e=new Error(message);e.code=code;throw e;}
  function must(b,code,message){if(!b)fail(code,message);}
  function cloned(o){return JSON.parse(JSON.stringify(o));}
  function list(x,k,max){must(Array.isArray(x)&&x.length<=max,'SCHEMA',`${k} must be a bounded array`);return x;}
  function enumValue(x,allowed,label){must(allowed.includes(x),'UNSUPPORTED',`${label} unsupported`);return x;}
  function records(items,name){const m=new Map();items.forEach((x,i)=>{must(plain(x)&&id(x.id),'SCHEMA',`${name}[${i}].id invalid`);must(!m.has(x.id),'DUPLICATE_ID',`${name}: ${x.id}`);m.set(x.id,x);});return m;}
  function normalizePack(msg){
    const ctx=msg?.ctx, state=msg?.state, pack=ctx?.data?.group2ExecutionPack;
    if(!pack||pack.enabled!==true)return null;
    must(plain(ctx)&&plain(state)&&plain(ctx.data),'HOST_CONTEXT','Host msg.ctx/msg.state missing');
    must(pack.schemaVersion==='taaib.group2.host-rules/1','SCHEMA','Unknown Group2 bridge pack');
    must(pack.approved===true&&pack.semanticValidated===true,'APPROVAL_REQUIRED','Pack must be explicitly approved and semantically validated');
    must(id(ctx.vcppsId)&&ctx.vcppsId===pack.vcppsId,'SCOPE_MISMATCH','vCPPS binding mismatch');
    must(id(ctx.tenantId)&&ctx.tenantId===pack.tenantId,'SCOPE_MISMATCH','Tenant identity mismatch');
    must(typeof pack.configHash==='string'&&/^[a-f0-9]{64}$/.test(pack.configHash),'CONFIG_HASH','Expected SHA-256 config hash');
    must(ctx.data.group2ConfigHash===pack.configHash,'CONFIG_HASH','Active configuration hash differs from validated pack');
    must(typeof pack.scaffoldRevision==='string'&&pack.scaffoldRevision.length>0&&ctx.data.group2ScaffoldRevision===pack.scaffoldRevision,'REVISION_MISMATCH','As-built scaffold revision mismatch');
    const rules=records(list(pack.rules,'rules',MAX.rules),'rule');
    const variables=records(list(pack.variables||[],'variables',MAX.variables),'variable');
    const timers=records(list(pack.timers||[],'timers',MAX.timers),'timer');
    const latches=records(list(pack.latches||[],'latches',MAX.latches),'latch');
    const sensors=records(list(pack.bindings?.sensors||[],'bindings.sensors',MAX.bindings),'sensor binding');
    const actuators=records(list(pack.bindings?.actuators||[],'bindings.actuators',MAX.bindings),'actuator binding');
    must(rules.size>0,'RULES_EMPTY','Enabled pack requires at least one rule');
    for(const v of variables.values()){must(id(v.plcId)&&['boolean','number'].includes(v.type)&&((v.type==='number'&&finite(v.initial))||(v.type==='boolean'&&typeof v.initial==='boolean')),'SCHEMA',`Variable ${v.id} invalid`);}
    for(const l of latches.values()){must(id(l.plcId)&&typeof l.initial==='boolean','SCHEMA',`Latch ${l.id} invalid`);}
    for(const t of timers.values()){must(id(t.plcId)&&['ton','rto'].includes(t.mode)&&Number.isSafeInteger(t.presetMs)&&t.presetMs>0,'SCHEMA',`Timer ${t.id} invalid`);}
    for(const b of sensors.values())must(id(b.pa)&&id(b.machine)&&id(b.key),'BINDING_INVALID',`Sensor binding ${b.id} incomplete`);
    for(const a of actuators.values())must(id(a.pa)&&id(a.machine)&&id(a.key)&&['binary','analog','percentage','setpoint'].includes(a.type)&& (a.type==='binary'||(finite(a.min)&&finite(a.max)&&a.min<a.max)),'BINDING_INVALID',`Actuator binding ${a.id} invalid`);
    for(const r of rules.values())must(id(r.plcId)&&Number.isSafeInteger(r.priority)&&r.priority>=0&&r.priority<=1000000&&plain(r.when)&&Array.isArray(r.then),'SCHEMA',`Rule ${r.id} invalid`);
    return {pack,rules,variables,timers,latches,sensors,actuators};
  }
  function readHost(ctx,pa,machine,key,kind){
    const item=ctx?.[kind]?.[pa]?.[machine]?.[key];
    must(item!==undefined,'HOST_BINDING_MISSING',`Missing live ${kind} ${pa}/${machine}/${key}`);
    const value=plain(item)?item.currentValue:item;
    must(typeof value==='boolean'||finite(value),'HOST_VALUE_INVALID',`Invalid live value for ${pa}/${machine}/${key}`);
    return value;
  }
  function evaluate(msg,descriptor){
    const {pack,variables,timers,latches,sensors,actuators}=descriptor;
    const original=msg.state.group2State;
    must(original===undefined||plain(original),'STATE_INVALID','group2State must be a JSON-safe object');
    must(!original||original.configHash===pack.configHash,'CONFIG_CHANGED','Prior run state bound to a different rule version; reset/reconcile required');
    must(!original||original.tenantId===pack.tenantId&&original.vcppsId===pack.vcppsId,'SCOPE_MISMATCH','Persisted state scope differs');
    const initialVars=Object.fromEntries([...variables].map(([k,v])=>[k,v.initial]));
    const initialLatches=Object.fromEntries([...latches].map(([k,v])=>[k,v.initial]));
    const initialTimers=Object.fromEntries([...timers].map(([k])=>[k,{elapsedMs:0,done:false}]));
    const prior=original||{schemaVersion:'taaib.group2.run-state/1',tenantId:pack.tenantId,vcppsId:pack.vcppsId,configHash:pack.configHash,scan:0,variables:initialVars,latches:initialLatches,timers:initialTimers,events:[]};
    const before={variables:{...initialVars,...prior.variables},latches:{...initialLatches,...prior.latches},timers:{...initialTimers,...prior.timers}};
    must(Object.keys(before.variables).every(k=>variables.has(k))&&Object.keys(before.latches).every(k=>latches.has(k)),'STATE_INVALID','Unrecognized previous state');
    for(const [k,v] of variables){const current=before.variables[k];must((v.type==='boolean'&&typeof current==='boolean')||(v.type==='number'&&finite(current)),'STATE_INVALID',`Variable ${k} wrong type`);}
    const next=cloned(before), newIntents=[], events=[], touched=new Set();
    let count=0;
    function value(expr,depth=0){
      must(++count<MAX.conditions&&depth<MAX.depth,'LIMIT','Expression budget exceeded');
      must(plain(expr),'EXPRESSION','Typed reference required');
      if(expr.kind==='number'){must(finite(expr.value),'TYPE','Finite numeric literal required');return expr.value;}
      if(expr.kind==='boolean'){must(typeof expr.value==='boolean','TYPE','Boolean literal required');return expr.value;}
      if(expr.kind==='variable'){must(variables.has(expr.id),'REFERENCE',`Unknown variable ${expr.id}`);return before.variables[expr.id];}
      if(expr.kind==='latch'){must(latches.has(expr.id),'REFERENCE',`Unknown latch ${expr.id}`);return before.latches[expr.id];}
      if(expr.kind==='timer'){must(timers.has(expr.id)&&['done','elapsedMs'].includes(expr.property),'REFERENCE',`Unknown timer ${expr.id}`);return before.timers[expr.id][expr.property];}
      if(expr.kind==='symbol'){if(expr.sensorId){const catalog=pack.sensorThresholds||{};must(own(catalog,expr.sensorId)&&own(catalog[expr.sensorId],expr.id)&&finite(catalog[expr.sensorId][expr.id]),'REFERENCE',`Unknown sensor threshold ${expr.sensorId}.${expr.id}`);return catalog[expr.sensorId][expr.id];}must(own(pack.symbols||{},expr.id)&&finite(pack.symbols[expr.id]),'REFERENCE',`Unknown symbol ${expr.id}`);return pack.symbols[expr.id];}
      if(expr.kind==='sensor'){must(sensors.has(expr.id),'REFERENCE',`Unknown sensor ${expr.id}`);const b=sensors.get(expr.id);return readHost(msg.state,b.pa,b.machine,b.key,'sensorStates');}
      if(expr.kind==='actuator'){must(actuators.has(expr.id),'REFERENCE',`Unknown actuator ${expr.id}`);const b=actuators.get(expr.id);return readHost(msg.state,b.pa,b.machine,b.key,'actuatorStates');}
      fail('UNSUPPORTED',`Reference kind ${expr.kind} unsupported`);
    }
    function cond(node,depth=0){
      must(++count<MAX.conditions&&depth<MAX.depth,'LIMIT','Condition budget exceeded');
      must(plain(node),'EXPRESSION','Condition object required');
      if(own(node,'all'))return list(node.all,'all',1024).every(n=>cond(n,depth+1));
      if(own(node,'any'))return list(node.any,'any',1024).some(n=>cond(n,depth+1));
      if(own(node,'not'))return !cond(node.not,depth+1);
      const a=value(node.left,depth+1),b=value(node.right,depth+1);
      must(typeof a===typeof b,'TYPE','Mixed expression types');
      switch(node.op){case 'gt':must(finite(a),'TYPE','Ordering requires numeric operands');return a>b;
        case 'gte':must(finite(a),'TYPE','Ordering requires numeric operands');return a>=b;
        case 'lt':must(finite(a),'TYPE','Ordering requires numeric operands');return a<b;
        case 'lte':must(finite(a),'TYPE','Ordering requires numeric operands');return a<=b;
        case 'eq':return a===b;case 'ne':return a!==b;default:fail('UNSUPPORTED',`Unknown condition operator ${node.op}`);}
    }
    function applyAction(action,rule){
      must(plain(action),'ACTION','Action object required');
      if(action.type==='setVariable'){
        const v=variables.get(action.variableId);must(v&&v.plcId===rule.plcId,'OWNERSHIP','Only owning PLC may set variable');
        const newValue=value(action.value);must((v.type==='boolean'&&typeof newValue==='boolean')||(v.type==='number'&&finite(newValue)),'TYPE','Variable assignment type mismatch');
        must(!touched.has('V:'+v.id),'COMMAND_CONFLICT',`Duplicate variable write ${v.id}`);
        touched.add('V:'+v.id);next.variables[v.id]=newValue;events.push({type:'variable-write',ruleId:rule.id,target:v.id,value:newValue});return;
      }
      if(action.type==='setLatch'||action.type==='resetLatch'){
        const l=latches.get(action.latchId);must(l&&l.plcId===rule.plcId,'OWNERSHIP','Only owner may control latch');
        must(!touched.has('L:'+l.id),'COMMAND_CONFLICT',`Duplicate latch write ${l.id}`);
        touched.add('L:'+l.id);next.latches[l.id]=action.type==='setLatch';events.push({type:'latch-write',ruleId:rule.id,target:l.id,value:next.latches[l.id]});return;
      }
      if(action.type==='resetTimer'){
        const t=timers.get(action.timerId);must(t&&t.plcId===rule.plcId,'OWNERSHIP','Only owner may reset timer');
        next.timers[t.id]={elapsedMs:0,done:false};events.push({type:'timer-reset',ruleId:rule.id,target:t.id});return;
      }
      must(['binary','analog','percentage','setpoint'].includes(action.type),'ACTION','Unsupported action type');
      const b=actuators.get(action.actuatorId);
      must(b&&b.type===action.type,'BINDING_INVALID',`Actuator ${action.actuatorId} missing/type mismatch`);
      const newValue=plain(action.value)?value(action.value):action.value;
      must(b.type==='binary'?typeof newValue==='boolean':finite(newValue)&&newValue>=b.min&&newValue<=b.max,'RANGE',`Out-of-range command ${action.actuatorId}`);
      const key=`${b.pa}\0${b.machine}\0${b.key}`;
      must(!touched.has('A:'+key),'COMMAND_CONFLICT',`Multiple advanced rules command ${b.id}`);
      for(const it of (msg.intents||[]))if(it.kind==='SetActuator'&&it.pa===b.pa&&it.m===b.machine&&it.name===b.key)fail('COMMAND_CONFLICT',`Legacy rule also commands actuator ${b.id}`);
      // Exact physical asset and actuator must exist in the CURRENT active SKU; never create an actuator in material-flow.
      const active=msg.state.activeSku;
      const areas=msg.ctx.data.processAreas?.[active]||[];
      const area=areas.find(p=>p.id===b.pa);
      const machine=area?.machineries?.find(m=>m.name===b.machine);
      const hostAct=machine?.actuators?.find(a=>(a.id||a.name)===b.key);
      must(!!hostAct,'HOST_BINDING_MISSING',`Actuator ${b.id} absent from active SKU/host configuration`);
      must((b.type==='binary' ? (hostAct.valueType==='boolean') : (hostAct.valueType!=='boolean')),'HOST_BINDING_TYPE',`Host actuator value type mismatch for ${b.id}`);
      touched.add('A:'+key);
      newIntents.push({kind:'SetActuator',pa:b.pa,m:b.machine,name:b.key,value:newValue});
      events.push({type:'actuator-command',ruleId:rule.id,target:b.id,value:newValue});
    }
    const active=msg.state.activeSku;
    const rules=[...descriptor.rules.values()].sort((a,b)=>a.priority-b.priority||a.id.localeCompare(b.id));
    for(const r of rules){
      if(r.sku&&r.sku!==active)continue;
      let branch='else',actions=r.else||[];
      if(cond(r.when)){branch='then';actions=r.then;}
      else for(let i=0;i<(r.elseIf||[]).length;i++){if(cond(r.elseIf[i].when)){branch=`elseIf:${i}`;actions=r.elseIf[i].then;break;}}
      must(Array.isArray(actions),'SCHEMA',`Branch actions ${r.id} invalid`);
      for(const a of actions)applyAction(a,r);
      events.push({type:'rule-evaluated',ruleId:r.id,plcId:r.plcId,branch});
    }
    const dtSec=msg.ctx.cycleDurationSeconds;
    must(finite(dtSec)&&dtSec>0&&dtSec<=86400,'TIMEBASE','Valid single host cycleDurationSeconds required');
    for(const t of timers.values()){
      const enabled=cond(t.when),priorTimer=before.timers[t.id]||{elapsedMs:0,done:false};
      must(finite(priorTimer.elapsedMs)&&priorTimer.elapsedMs>=0&&typeof priorTimer.done==='boolean','STATE_INVALID',`Timer ${t.id} state invalid`);
      const elapsed=enabled?Math.min(t.presetMs,priorTimer.elapsedMs+dtSec*1000):t.mode==='rto'?priorTimer.elapsedMs:0;
      if(!events.some(e=>e.type==='timer-reset'&&e.target===t.id))next.timers[t.id]={elapsedMs:elapsed,done:elapsed>=t.presetMs};
    }
    const evidence=events.slice(-MAX.events);
    const state={schemaVersion:'taaib.group2.run-state/1',tenantId:pack.tenantId,vcppsId:pack.vcppsId,configHash:pack.configHash,scan:(prior.scan||0)+1,variables:next.variables,latches:next.latches,timers:next.timers,events:[...(prior.events||[]).slice(-(MAX.events-evidence.length)),...evidence].slice(-MAX.events)};
    return {state,intents:newIntents,evidence};
  }
  function run(msg){
    const pack=msg?.ctx?.data?.group2ExecutionPack;
    if(!pack||pack.enabled!==true)return {status:'disabled',msg};
    try{
      must(msg.stop!==true,'STOPPED','Cannot execute after host stop signal');
      const descriptor=normalizePack(msg);
      const result=evaluate(msg,descriptor);
      msg.state.group2State=result.state;
      msg.intents=[...(msg.intents||[]),...result.intents];
      msg.group2Bridge={status:'executed',configHash:descriptor.pack.configHash,scan:result.state.scan,commands:result.intents.length,evidence:result.evidence};
      return {status:'executed',msg};
    }catch(e){
      // FAIL CLOSED: stop host material-flow for this tick, retain previously committed Group2 state, no additional intents.
      msg.stop=true;
      if(plain(msg.payload))msg.payload={...msg.payload,status:'stopped',reason:`group2_block:${e.code||'EXECUTION_FAILED'}`};
      msg.group2Bridge={status:'blocked',code:e.code||'EXECUTION_FAILED',message:e.message};
      return {status:'blocked',msg};
    }
  }
  return {run};
})();
if(typeof module==='object'&&module.exports)module.exports=TAAIB_GROUP2_HOST_BRIDGE;
