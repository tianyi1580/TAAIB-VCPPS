/* CP04 operation adapter: one host scan, no I/O, no production writer, no scheduler.
 * This pure portable kernel is embedded in the paste-ready Node-RED Function.
 */
const TAAIB_GROUP2_OPERATIONAL = (() => {
  'use strict';
  const own=(x,k)=>Object.prototype.hasOwnProperty.call(x,k);
  const validId=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(x)&&!['constructor','__proto__','prototype'].includes(x);
  const finite=x=>typeof x==='number'&&Number.isFinite(x);
  const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
  const copy=x=>JSON.parse(JSON.stringify(x));
  const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
  function error(code,detail){const e=new Error(detail);e.code=code;throw e;}
  function ensure(ok,code,detail){if(!ok)error(code,detail);}
  // Stable, bounded, stateless per-asset uniform draws (no global Math.random).
  function uniform(seed,asset,sequence){let h=(seed>>>0)||1;const s=`${asset}:${sequence}`;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)>>>0;}return Math.max(1e-12,Math.min(1-1e-12,(h+0.5)/4294967296));}
  const keyOf=(pa,m)=>`${pa}|${m}`;
  const hostLabel=x=>typeof x==='string'&&x.length>0&&x.length<=256&&!/[\x00-\x1f|]/.test(x);
  function validate(msg){
    const data=msg?.ctx?.data, p=data?.group2OperationalPack, rules=data?.group2ExecutionPack;
    if(!p||p.enabled!==true)return null;
    ensure(msg.stop!==true,'STOPPED','Cannot apply operations to stopped host scan');
    ensure(plain(msg.state)&&plain(msg.ctx),'HOST_CONTEXT','Missing host ctx/state');
    ensure(rules?.enabled===true&&msg.group2Bridge?.status==='executed','RULE_BINDING','Operational pack requires successful advanced PLC bridge on same scan');
    ensure(p.schemaVersion==='taaib.group2.host-operations/1'&&p.approved===true&&p.semanticValidated===true,'APPROVAL','An approved typed operational package is required');
    ensure(validId(p.tenantId)&&p.tenantId===msg.ctx.tenantId&&validId(p.vcppsId)&&p.vcppsId===msg.ctx.vcppsId,'SCOPE','Operational pack scope differs from host');
    ensure(/^[a-f0-9]{64}$/.test(p.configHash||'')&&p.configHash===rules.configHash&&p.configHash===data.group2ConfigHash,'CONFIG_HASH','Operation/configuration version mismatch');
    ensure(typeof p.scaffoldRevision==='string'&&p.scaffoldRevision.length>0&&p.scaffoldRevision===data.group2ScaffoldRevision&&p.scaffoldRevision===rules.scaffoldRevision,'REVISION','As-built revision mismatch');
    ensure(Number.isSafeInteger(p.seed)&&p.seed>0&&p.seed<=4294967295,'SEED','Bounded simulation RNG seed required');
    ensure(Array.isArray(p.machines)&&p.machines.length>0&&p.machines.length<=10000,'MACHINES','Bounded machine list required');
    const dt=msg.ctx.cycleDurationSeconds;
    ensure(finite(dt)&&dt>0&&dt<=86400,'TIMEBASE','Host model seconds must be positive');
    const active=msg.state.activeSku;
    ensure(hostLabel(active),'SKU','Active SKU identity missing');
    const areas=data.processAreas?.[active];ensure(Array.isArray(areas),'SKU','Active SKU process areas absent');
    const result=[],ids=new Set();
    for(const m of p.machines){
      ensure(plain(m)&&validId(m.processAreaId)&&hostLabel(m.machineName),'BINDING','Machine binding missing');
      ensure(hostLabel(m.sku),'BINDING','Every physical operational model requires a SKU scope');
      // Unrelated SKU entries remain dormant, but their own source structures have to exist.
      const sourceArea=data.processAreas?.[m.sku]?.find(pa=>pa.id===m.processAreaId);
      const sourceMachine=sourceArea?.machineries?.find(item=>item.name===m.machineName);
      ensure(!!sourceMachine,'BINDING',`Unresolved ${m.sku}/${m.processAreaId}/${m.machineName}`);
      const id=`${m.sku}|${m.processAreaId}|${m.machineName}`;
      ensure(!ids.has(id),'DUPLICATE',`Duplicate physical model ${id}`);ids.add(id);
      const reliability=m.reliability||{mode:'none'};
      ensure(['none','fixed','weibull'].includes(reliability.mode),'RELIABILITY','Unknown reliability mode');
      if(reliability.mode!=='none'){
        ensure(finite(reliability.repairSeconds)&&reliability.repairSeconds>0,'RELIABILITY','Repair seconds required');
        if(reliability.mode==='fixed')ensure(finite(reliability.failureAfterSeconds)&&reliability.failureAfterSeconds>0,'RELIABILITY','Failure interval required');
        else ensure(finite(reliability.scaleSeconds)&&reliability.scaleSeconds>0&&finite(reliability.shape)&&reliability.shape>0,'RELIABILITY','Weibull scale/shape required');
      }
      ensure(m.baseAvailability===undefined||(finite(m.baseAvailability)&&m.baseAvailability>=0&&m.baseAvailability<=1),'CAPACITY','Availability fraction out of range');
      ensure(m.derateFraction===undefined||(finite(m.derateFraction)&&m.derateFraction>=0&&m.derateFraction<=1),'CAPACITY','Derate fraction out of range');
      if(m.control){
        const c=m.control;
        ensure(['gate','linear','power'].includes(c.mode),'CONTROL','Unknown response model');
        ensure(validId(c.actuatorId)&&finite(c.min)&&finite(c.max)&&c.min<c.max,'CONTROL','Typed control range required');
        if(c.mode==='power')ensure(finite(c.exponent)&&c.exponent>0&&c.exponent<=8,'CONTROL','Valid exponent required');
        ensure(!!sourceMachine.actuators?.find(a=>(a.id||a.name)===c.actuatorId),'CONTROL',`Missing host actuator ${c.actuatorId}`);
      }
      if(m.sensorGuard){
        const g=m.sensorGuard;
        ensure(validId(g.sensorId)&&['above','below'].includes(g.when)&&finite(g.threshold)&&finite(g.capacityFactor)&&g.capacityFactor>=0&&g.capacityFactor<=1,'BP','Invalid BP sensor guard');
        ensure(!!sourceMachine.sensors?.find(s=>(s.id||s.name)===g.sensorId),'BP','BP sensor not in machine scaffold');
      }
      if(m.sku===active)result.push({m,reliability,sourceMachine});
    }
    const previous=msg.state.group2OperationalState;
    if(previous!==undefined){
      ensure(plain(previous)&&previous.schemaVersion==='taaib.group2.operational-state/1'&&previous.configHash===p.configHash&&previous.tenantId===p.tenantId&&previous.vcppsId===p.vcppsId,'STATE','Persisted operational state mismatch');
      ensure(Number.isSafeInteger(previous.scan)&&previous.scan>=0&&previous.scan+1===msg.state.group2State.scan,'SCAN','Operational state cannot skip or duplicate scan');
    }else ensure(msg.state.group2State.scan===1,'STATE','Missing operational state mid-run; recovery required');
    return {pack:p,active,models:result,previous,dt};
  }
  function threshold(model,seed,id,seq){
    if(model.mode==='none')return Infinity;
    if(model.mode==='fixed')return model.failureAfterSeconds;
    return model.scaleSeconds*Math.pow(-Math.log(1-uniform(seed,id,seq)),1/model.shape);
  }
  function apply(msg,validated){
    const {pack:p,active,models,previous,dt}=validated;
    const next=previous?copy(previous):{schemaVersion:'taaib.group2.operational-state/1',tenantId:p.tenantId,vcppsId:p.vcppsId,configHash:p.configHash,scan:0,machines:{},events:[],lastSkuImpact:null};
    const evidence=[];
    const activeModels=new Set();
    for(const {m,reliability} of models){
      const id=keyOf(m.processAreaId,m.machineName);activeModels.add(id);
      const prior=next.machines[id];
      let age=prior?.ageSeconds??0, repairLeft=prior?.repairRemainingSeconds??0, failures=prior?.failureCount??0;
      ensure(finite(age)&&age>=0&&finite(repairLeft)&&repairLeft>=0&&Number.isSafeInteger(failures)&&failures>=0,'STATE','Invalid machine memory');
      const limit=threshold(reliability,p.seed,`${active}:${id}`,failures);
      let available=true;
      if(repairLeft>0){
        repairLeft=Math.max(0,repairLeft-dt);
        if(repairLeft===0){age=0;evidence.push({type:'ambp-repaired',machine:id,sku:active});}
        else available=false;
      }else if(reliability.mode!=='none'){
        age+=dt;
        if(age>=limit){available=false;repairLeft=reliability.repairSeconds;failures++;age=0;evidence.push({type:'ambp-failed',machine:id,sku:active,repairSeconds:repairLeft});}
      }
      let controlFactor=1;
      if(m.control){
        const c=m.control;
        const pending=(msg.intents||[]).filter(x=>x.kind==='SetActuator'&&x.pa===m.processAreaId&&x.m===m.machineName&&x.name===c.actuatorId);
        ensure(pending.length<=1,'COMMAND_CONFLICT','Conflicting control intents');
        const current=pending.length?pending[0].value:msg.state.actuatorStates?.[m.processAreaId]?.[m.machineName]?.[c.actuatorId]?.currentValue;
        ensure(current!==undefined,'CONTROL','Missing live actuator reading');
        const numeric=typeof current==='boolean'?(current?c.max:c.min):current;
        ensure(finite(numeric),'CONTROL','Control input must be numeric or boolean');
        controlFactor=clamp((numeric-c.min)/(c.max-c.min),0,1);
        if(c.mode==='gate')controlFactor=numeric>c.min?1:0;
        if(c.mode==='power')controlFactor=Math.pow(controlFactor,c.exponent);
      }
      let bpFactor=1;
      if(m.sensorGuard){
        const g=m.sensorGuard,reading=msg.state.sensorStates?.[m.processAreaId]?.[m.machineName]?.[g.sensorId]?.currentValue;
        ensure(finite(reading),'BP','Expected existing host BP sensor value');
        if(g.when==='above'?reading>g.threshold:reading<g.threshold){bpFactor=g.capacityFactor;evidence.push({type:'bp-operating-limit',machine:id,sku:active,sensor:g.sensorId,reading,threshold:g.threshold,capacityFactor:bpFactor});}
      }
      const factor=available?clamp((m.baseAvailability??1)*(m.derateFraction??1)*controlFactor*bpFactor,0,1):0;
      next.machines[id]={sku:active,ageSeconds:age,repairRemainingSeconds:repairLeft,failureCount:failures,available,capacityFactor:factor,controlFactor,bpFactor,nominalCapacityPerHour:null};
      if(!prior||prior.capacityFactor!==factor)evidence.push({type:'machine-capacity-resolved',machine:id,sku:active,available,capacityFactor:factor,controlFactor,bpFactor});
    }
    // Retain per-physical-machine reliability memory across active-SKU switches.
    // Output capacity is consumed only when op.activeSku matches the running SKU.
    next.scan=msg.state.group2State.scan;
    next.events=[...(next.events||[]),...evidence].slice(-500);
    next.activeSku=active;
    next.productionBefore=Number(msg.state.skuProduction?.[active]?.total||0);
    ensure(finite(next.productionBefore),'SKU','Invalid existing SKU total');
    return {state:next,evidence};
  }
  function run(msg){
    const p=msg?.ctx?.data?.group2OperationalPack;
    if(!p||p.enabled!==true)return {status:'disabled',msg};
    // Existing scheduler/PLC stop is authoritative; do not mask the original failure reason.
    if(msg.stop===true)return {status:'skipped-stopped',msg};
    try{
      const valid=validate(msg);
      const result=apply(msg,valid);
      msg.state.group2OperationalState=result.state;
      msg.group2Operational={status:'executed',scan:result.state.scan,activeSku:valid.active,modelCount:valid.models.length,evidence:result.evidence};
      delete msg.group2PreOperational;
      return {status:'executed',msg};
    }catch(e){
      // Roll back the earlier advanced-PLC scan and intents because operations must commit as a unit.
      if(msg.group2PreOperational){
        const snap=msg.group2PreOperational;
        if(snap.priorState===undefined)delete msg.state.group2State;
        else msg.state.group2State=snap.priorState;
        if(Array.isArray(msg.intents))msg.intents.length=snap.legacyIntentsLength;
        delete msg.group2PreOperational;
      }
      msg.stop=true;
      if(plain(msg.payload))msg.payload={...msg.payload,status:'stopped',reason:`group2_operations_block:${e.code||'INVALID'}`};
      msg.group2Operational={status:'blocked',code:e.code||'INVALID',message:e.message};
      return {status:'blocked',msg};
    }
  }
  return {run,validate,apply};
})();
