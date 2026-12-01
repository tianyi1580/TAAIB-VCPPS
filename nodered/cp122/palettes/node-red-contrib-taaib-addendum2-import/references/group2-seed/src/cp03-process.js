'use strict';
// Explicitly configured physical-response model. No implicit physics or reliability effects.
const {assert,finiteNumber}=require('./util');
const clamp=(x,low,high)=>Math.min(high,Math.max(low,x));
function nextUniform(state){
  let x=state.rngState>>>0;
  x^=(x<<13)>>>0;x^=x>>>17;x^=(x<<5)>>>0;
  state.rngState=x>>>0;
  return (state.rngState+0.5)/4294967296;
}
function timeToFailure(profile,state){
  const d=profile.distribution;
  if(d.kind==='fixed')return d.failureAfterMs;
  const u=nextUniform(state);
  const result=d.scaleMs*Math.pow(-Math.log(1-u),1/d.shape);
  return !Number.isFinite(result)||result>Number.MAX_SAFE_INTEGER-1?Number.MAX_SAFE_INTEGER-1:Math.max(1,Math.ceil(result));
}
function initializeState(config,state){
  state.rngState=state.rngState>>>0;
  state.bpSources={};state.machineStates={};state.ambpStates={};state.plcTimers={};state.plcLatches={};
  // Only ramp-configured models carry applied command dynamics. Unchanged CP01-CP05
  // configurations retain byte-identical initial state and replay hashes.
  const ramps=(config.machineModels||[]).flatMap(m=>(m.controls||[]).filter(c=>c.rampPerSecond!==undefined));
  if(ramps.length)state.controlDynamics=Object.fromEntries(ramps.map(c=>[c.actuatorId,state.actuators[c.actuatorId]]));
  for(const latch of config.plcLatches||[])state.plcLatches[latch.id]=latch.initial;
  for(const timer of config.plcTimers||[])state.plcTimers[timer.id]={elapsedMs:0,done:false};
  for(const a of config.ambpProfiles||[]){
    if(a.enabled===false)continue;
    state.ambpStates[a.id]={machineId:a.machineId,failed:false,ageMs:0,repairElapsedMs:0,
      failureThresholdMs:timeToFailure(a,state),failures:0,recoveries:0};
  }
  for(const model of config.machineModels||[]){
    state.machineStates[model.machineId]={machineId:model.machineId,status:'UNINITIALIZED',achievableRate:0,
      ratedCapacity:config.machines.find(m=>m.id===model.machineId).ratedCapacity,
      capacityUnit:config.machines.find(m=>m.id===model.machineId).capacityUnit||'',
      causes:[]};
  }
}
function applyBP(config,next,override,simTimeMs,scanId,emit){
  const overridden=new Set(Object.keys(override||{}));
  for(const bp of config.bpProfiles||[]){
    if(overridden.has(bp.sensorId)){
      next.bpSources[bp.sensorId]={kind:'external-override',bpId:bp.id,scanId};continue;
    }
    let value=bp.base;
    if(bp.kind==='sine')value+= (bp.amplitude||0)*Math.sin(2*Math.PI*simTimeMs/bp.periodMs+(bp.phaseRad||0));
    if(bp.kind==='uniform')value+=(2*nextUniform(next)-1)*(bp.amplitude||0);
    if(bp.min!==undefined)value=Math.max(bp.min,value);
    if(bp.max!==undefined)value=Math.min(bp.max,value);
    assert(Number.isFinite(value),'BP_NONFINITE',`Non-finite BP ${bp.id}`);
    const prior=next.sensors[bp.sensorId];next.sensors[bp.sensorId]=value;
    next.bpSources[bp.sensorId]={kind:'bp-profile',bpId:bp.id,scanId};
    if(!Object.is(prior,value))emit('bp-sample',{sensorId:bp.sensorId,bpProfileId:bp.id,previous:prior,value});
  }
}
function advanceAMBP(config,next,periodMs,emit){
  for(const a of config.ambpProfiles||[]){
    if(a.enabled===false)continue;
    const st=next.ambpStates[a.id];
    if(st.failed){
      st.repairElapsedMs+=periodMs;
      if(st.repairElapsedMs>=a.repairMs){
        st.failed=false;st.ageMs=0;st.repairElapsedMs=0;st.recoveries++;
        st.failureThresholdMs=timeToFailure(a,next);
        emit('ambp-recovery',{ambpProfileId:a.id,machineId:a.machineId,recoveries:st.recoveries});
      }
    }else{
      st.ageMs+=periodMs;
      if(st.ageMs>=st.failureThresholdMs){
        st.failed=true;st.repairElapsedMs=0;st.failures++;
        emit('ambp-failure',{ambpProfileId:a.id,machineId:a.machineId,failures:st.failures,ageMs:st.ageMs});
      }
    }
  }
}
function orderModels(models){
  const map=new Map(models.map(m=>[m.machineId,m])),done=new Set(),result=[];
  function walk(id){if(done.has(id))return;for(const u of map.get(id).upstream||[])walk(u.machineId);done.add(id);result.push(map.get(id));}
  for(const id of [...map.keys()].sort())walk(id);
  return result;
}
function resolveMachineState(config,next,ruleActions,emit,periodMs=1000){
  const ambps=new Map((config.ambpProfiles||[]).filter(a=>a.enabled!==false).map(a=>[a.machineId,a]));
  for(const model of orderModels(config.machineModels||[])){
    const machine=config.machines.find(m=>m.id===model.machineId);
    let cap=machine.ratedCapacity*(model.efficiency??1),blocked=false;
    const causes=[];
    for(const c of model.controls||[]){
      const desc=config.actuators.find(a=>a.id===c.actuatorId),desired=next.actuators[c.actuatorId];
      let value=desired;
      if(c.rampPerSecond!==undefined){
        const prior=next.controlDynamics[c.actuatorId];
        const maxDelta=c.rampPerSecond*periodMs/1000;
        assert(Number.isFinite(maxDelta)&&maxDelta>=0,'SLEW_INVALID',`Invalid slew calculation for ${c.actuatorId}`);
        value=clamp(desired,Math.max(desc.min,prior-maxDelta),Math.min(desc.max,prior+maxDelta));
        // Accumulation is part of committed simulation state; it is replayed and checkpointed.
        next.controlDynamics[c.actuatorId]=value;
        if(!Object.is(prior,value))emit('actuator-applied',{actuatorId:c.actuatorId,commanded:desired,previousApplied:prior,applied:value,unit:desc.unit||'',rampPerSecond:c.rampPerSecond});
      }
      if(c.effect==='gate'){
        if(!value){blocked=true;causes.push({kind:'plc-gate',actuatorId:c.actuatorId,ruleId:ruleActions[c.actuatorId]||null});}
      }else if(c.effect==='capacityFraction'||c.effect==='derateFraction'){
        const portion=desc.type==='percentage'?value/100:(value-desc.min)/(desc.max-desc.min);
        const effect=Math.pow(clamp(portion,0,1),c.exponent??1);
        if(c.effect==='capacityFraction'){cap=Math.min(cap,machine.ratedCapacity*effect);if(effect<1)causes.push({kind:'control-capacity',actuatorId:c.actuatorId,ruleId:ruleActions[c.actuatorId]||null,factor:effect});}
        else{cap=Math.max(0,cap-machine.ratedCapacity*effect);if(effect>0)causes.push({kind:'control-derate',actuatorId:c.actuatorId,ruleId:ruleActions[c.actuatorId]||null,factor:effect});}
      }else if(c.effect==='derateAbsolute'){
        cap=Math.max(0,cap-value);if(value>0)causes.push({kind:'control-derate',actuatorId:c.actuatorId,ruleId:ruleActions[c.actuatorId]||null,amount:value});
      }else if(c.effect==='capacitySetpoint'){
        cap=Math.min(cap,Math.max(0,value));if(value<machine.ratedCapacity)causes.push({kind:'control-setpoint',actuatorId:c.actuatorId,ruleId:ruleActions[c.actuatorId]||null,value});
      }
    }
    if(blocked)cap=0;
    const ambp=ambps.get(machine.id);
    if(ambp&&next.ambpStates[ambp.id].failed){cap=0;causes.push({kind:'ambp-failure',ambpProfileId:ambp.id});}
    for(const upstream of model.upstream||[]){
      const source=next.machineStates[upstream.machineId];
      const bound=source.achievableRate*upstream.ratio;
      if(cap>bound){cap=bound;causes.push({kind:'upstream-constraint',machineId:upstream.machineId,ratio:upstream.ratio});}
    }
    assert(Number.isFinite(cap)&&cap>=0,'PHYSICS_NONFINITE',`Invalid achievableRate for ${machine.id}`);
    const maxCap=machine.ratedCapacity;
    cap=clamp(cap,0,maxCap);
    const status=ambp&&next.ambpStates[ambp.id].failed?'UNAVAILABLE':blocked?'TRIPPED':cap===0?'IDLE':cap<maxCap-1e-9?'DERATED':'RUNNING';
    const previous=next.machineStates[machine.id];
    const result={machineId:machine.id,status,achievableRate:cap,ratedCapacity:maxCap,capacityUnit:machine.capacityUnit||'',causes};
    next.machineStates[machine.id]=result;
    if(previous.status!==status||Math.abs((previous.achievableRate??0)-cap)>1e-9){
      emit('machine-state',{machineId:machine.id,previousStatus:previous.status,status,previousRate:previous.achievableRate,achievableRate:cap,capacityUnit:result.capacityUnit,causes});
    }
  }
}
function advanceTimers(config,next,read,periodMs,matches,emit,resetIds=new Set()){
  for(const timer of config.plcTimers||[]){
    const state=next.plcTimers[timer.id],before={...state};
    if(resetIds.has(timer.id)){state.elapsedMs=0;state.done=false;}
    else if(matches(timer.when,read))state.elapsedMs=Math.min(timer.presetMs,state.elapsedMs+periodMs);
    else if(timer.mode==='ton'){state.elapsedMs=0;state.done=false;}
    state.done=state.elapsedMs>=timer.presetMs;
    if(state.done!==before.done||state.elapsedMs!==before.elapsedMs)
      emit('plc-timer',{timerId:timer.id,mode:timer.mode,previous:before,elapsedMs:state.elapsedMs,done:state.done});
  }
}
module.exports={initializeState,applyBP,advanceAMBP,resolveMachineState,advanceTimers};
