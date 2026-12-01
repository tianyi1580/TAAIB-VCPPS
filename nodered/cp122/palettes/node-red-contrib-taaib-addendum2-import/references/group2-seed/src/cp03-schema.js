'use strict';
// CP03 optional configuration extension. Existing CP01/CP02 models remain valid.
const {plain}=require('./util');
const ID=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const finite=x=>typeof x==='number'&&Number.isFinite(x);
function validateExtensions(config,ctx,issues,issue,validateCondition){
  const get=(key,limit=10000)=>{if(config[key]===undefined)return [];
    if(!Array.isArray(config[key])){issue(issues,'SCHEMA',key,'Expected an array');return [];}
    if(config[key].length>limit){issue(issues,'LIMIT',key,`Maximum ${limit} entries`);return [];}return config[key];};
  const only=(x,keys,path)=>{if(!plain(x)){issue(issues,'SCHEMA',path,'Expected an object');return false;}
    for(const k of Object.keys(x))if(!keys.includes(k))issue(issues,'UNSUPPORTED',`${path}.${k}`,'Unsupported field');return true;};
  const uniq=(arr,key,field='id')=>{const m=new Map();arr.forEach((v,i)=>{
    const p=`${key}[${i}]`;if(!plain(v)){issue(issues,'SCHEMA',p,'Object required');return;}
    if(typeof v[field]!=='string'||!ID.test(v[field])||['__proto__','constructor','prototype'].includes(v[field])){issue(issues,'IDENTIFIER_INVALID',`${p}.${field}`,'Safe identifier required');return;}
    if(m.has(v[field]))issue(issues,'DUPLICATE_ID',p,`Duplicate ${v[field]}`);else m.set(v[field],v);
  });return m;};
  const models=get('machineModels');const modelMap=uniq(models,'machineModels','machineId');
  models.forEach((m,i)=>{
    const p=`machineModels[${i}]`;if(!only(m,['machineId','efficiency','controls','upstream'],p))return;
    if(!ctx.machines.has(m.machineId))issue(issues,'REF',`${p}.machineId`,'Machine not defined');
    if(m.efficiency!==undefined&&(!finite(m.efficiency)||m.efficiency<0||m.efficiency>1))issue(issues,'RANGE',`${p}.efficiency`,'Efficiency must be in [0,1]');
    if(m.controls!==undefined){if(!Array.isArray(m.controls)||m.controls.length>64){issue(issues,'SCHEMA',`${p}.controls`,'Bounded controls array required');}
      else {const seen=new Set();m.controls.forEach((c,j)=>{const cp=`${p}.controls[${j}]`;
        if(!only(c,['actuatorId','effect','exponent','rampPerSecond'],cp))return;
        const a=ctx.actuators.get(c.actuatorId);
        if(!a)issue(issues,'REF',`${cp}.actuatorId`,'Unknown actuator');
        else if(a.machineId!==m.machineId)issue(issues,'OWNERSHIP',`${cp}.actuatorId`,'Control must bind to its own machine');
        if(!['gate','capacityFraction','derateFraction','derateAbsolute','capacitySetpoint'].includes(c.effect))issue(issues,'UNSUPPORTED',`${cp}.effect`,'Unsupported control effect');
        else if(a){const binary=a.type==='binary';
          if(c.effect==='gate'&&!binary||c.effect!=='gate'&&binary)issue(issues,'TYPE',cp,'Gate requires binary actuator; numeric effect requires numeric actuator');
          if(['derateAbsolute','capacitySetpoint'].includes(c.effect)&&a.unit!==ctx.machines.get(m.machineId)?.capacityUnit)issue(issues,'UNIT',cp,'Absolute/setpoint command unit must match machine capacity unit');
          if(['capacityFraction','derateFraction'].includes(c.effect)&&!['percentage','analog'].includes(a.type))issue(issues,'TYPE',cp,'Fraction effect requires percentage or analog command');
        }
        if(c.rampPerSecond!==undefined){
          if(!finite(c.rampPerSecond)||c.rampPerSecond<=0||c.rampPerSecond>1000000000)
            issue(issues,'RANGE',`${cp}.rampPerSecond`,'rampPerSecond must be finite, >0 and <=1e9 command units/second');
          if(c.effect==='gate')issue(issues,'UNSUPPORTED',`${cp}.rampPerSecond`,'Ramp/slew requires numeric control, not a binary gate');
        }
        if(c.exponent!==undefined&&(!finite(c.exponent)||c.exponent<0.2||c.exponent>5))issue(issues,'RANGE',`${cp}.exponent`,'Exponent must be 0.2..5');
        if(c.exponent!==undefined&&!['capacityFraction','derateFraction'].includes(c.effect))issue(issues,'UNSUPPORTED',`${cp}.exponent`,'Exponent only applies to fractional control');
        if(seen.has(c.actuatorId))issue(issues,'DUPLICATE_ID',cp,'Control actuator duplicated');seen.add(c.actuatorId);
      });}}
    if(m.upstream!==undefined){if(!Array.isArray(m.upstream)||m.upstream.length>64){issue(issues,'SCHEMA',`${p}.upstream`,'Bounded upstream array required');}
      else {const seen=new Set();m.upstream.forEach((u,j)=>{const up=`${p}.upstream[${j}]`;
        if(!only(u,['machineId','ratio'],up))return;
        if(!modelMap.has(u.machineId))issue(issues,'REF',`${up}.machineId`,'Upstream source needs machineModel');
        if(u.machineId===m.machineId)issue(issues,'CYCLE',up,'Machine cannot depend on itself');
        if(!finite(u.ratio)||u.ratio<=0||u.ratio>1000000)issue(issues,'RANGE',`${up}.ratio`,'Finite positive ratio required');
        const source=ctx.machines.get(u.machineId),dest=ctx.machines.get(m.machineId);
        if(source&&dest&&source.capacityUnit!==dest.capacityUnit)issue(issues,'UNIT',up,'Upstream unit mismatch (explicit conversion not supported in CP03)');
        if(seen.has(u.machineId))issue(issues,'DUPLICATE_ID',up,'Duplicate upstream dependency');seen.add(u.machineId);
      });}}
  });
  // Reject circular process graphs at configuration time.
  const color=new Map();function visit(id){const s=color.get(id)||0;if(s===1){issue(issues,'CYCLE',`machineModels.${id}`,'Circular process routing');return;}if(s===2)return;
    color.set(id,1);for(const u of modelMap.get(id)?.upstream||[])if(modelMap.has(u.machineId))visit(u.machineId);color.set(id,2);}
  for(const id of modelMap.keys())visit(id);

  const bps=get('bpProfiles');uniq(bps,'bpProfiles');const boundSensor=new Set();
  bps.forEach((b,i)=>{const p=`bpProfiles[${i}]`;
    if(!only(b,['id','sensorId','kind','base','amplitude','periodMs','phaseRad','min','max'],p))return;
    if(b.sensorId===undefined||b.kind===undefined||b.base===undefined)issue(issues,'SCHEMA','bpProfiles','Every BP requires sensorId, kind, and base; malformed legacy placeholder is unsupported');
    if(!ctx.sensors.has(b.sensorId))issue(issues,'REF',`${p}.sensorId`,'Unknown sensor');
    if(boundSensor.has(b.sensorId))issue(issues,'DUPLICATE_ID',p,'Only one BP can drive a sensor');boundSensor.add(b.sensorId);
    if(!['constant','sine','uniform'].includes(b.kind))issue(issues,'UNSUPPORTED',`${p}.kind`,'Supported BP kinds: constant/sine/uniform');
    if(!finite(b.base))issue(issues,'TYPE',`${p}.base`,'Finite BP baseline required');
    if(b.amplitude!==undefined&&(!finite(b.amplitude)||b.amplitude<0))issue(issues,'RANGE',`${p}.amplitude`,'Nonnegative amplitude required');
    if(b.kind==='sine'&&(!Number.isSafeInteger(b.periodMs)||b.periodMs<=0))issue(issues,'RANGE',`${p}.periodMs`,'Positive integer sine period required');
    if(b.kind!=='sine'&&b.periodMs!==undefined)issue(issues,'UNSUPPORTED',`${p}.periodMs`,'Period only applies to sine BP');
    if(b.phaseRad!==undefined&&(!finite(b.phaseRad)||b.kind!=='sine'))issue(issues,'TYPE',`${p}.phaseRad`,'phaseRad allowed only for sine');
    if(b.min!==undefined&&!finite(b.min)||b.max!==undefined&&!finite(b.max)||b.min!==undefined&&b.max!==undefined&&b.min>b.max)issue(issues,'RANGE',p,'Invalid sensor bounds');
  });
  const ambps=get('ambpProfiles');uniq(ambps,'ambpProfiles');const boundMachine=new Set();
  ambps.forEach((a,i)=>{const p=`ambpProfiles[${i}]`;
    if(!only(a,['id','machineId','distribution','repairMs','enabled'],p))return;
    if(!modelMap.has(a.machineId))issue(issues,'REF',`${p}.machineId`,'AMBP requires a defined machineModel');
    if(boundMachine.has(a.machineId))issue(issues,'DUPLICATE_ID',p,'Only one AMBP may govern a machine');boundMachine.add(a.machineId);
    if(a.enabled!==undefined&&typeof a.enabled!=='boolean')issue(issues,'TYPE',`${p}.enabled`,'Boolean enabled required');
    if(!Number.isSafeInteger(a.repairMs)||a.repairMs<=0||a.repairMs>31536000000)issue(issues,'RANGE',`${p}.repairMs`,'repairMs must be positive integer <=365 days');
    const d=a.distribution;if(!only(d,['kind','failureAfterMs','shape','scaleMs'],`${p}.distribution`))return;
    if(!['fixed','weibull'].includes(d.kind))issue(issues,'UNSUPPORTED',`${p}.distribution.kind`,'Supported AMBP distributions: fixed, weibull');
    if(d.kind==='fixed'){
      if(!Number.isSafeInteger(d.failureAfterMs)||d.failureAfterMs<=0||d.failureAfterMs>31536000000)issue(issues,'RANGE',`${p}.distribution.failureAfterMs`,'Positive failureAfterMs required');
      if(d.shape!==undefined||d.scaleMs!==undefined)issue(issues,'UNSUPPORTED',`${p}.distribution`,'Weibull parameters not applicable to fixed distribution');
    } else if(d.kind==='weibull'){
      if(!finite(d.shape)||d.shape<=0||d.shape>100||!finite(d.scaleMs)||d.scaleMs<=0||d.scaleMs>31536000000)issue(issues,'RANGE',`${p}.distribution`,'Valid Weibull shape and scaleMs required');
      if(d.failureAfterMs!==undefined)issue(issues,'UNSUPPORTED',`${p}.distribution.failureAfterMs`,'Fixed failureAfterMs not applicable to Weibull');
    }
  });
  const timers=get('plcTimers');const timerMap=uniq(timers,'plcTimers');ctx.timers=timerMap;
  const latches=get('plcLatches');const latchMap=uniq(latches,'plcLatches');ctx.latches=latchMap;
  timers.forEach((t,i)=>{const p=`plcTimers[${i}]`;if(!only(t,['id','plcId','mode','presetMs','when'],p))return;
    if(!ctx.plcs.has(t.plcId))issue(issues,'REF',`${p}.plcId`,'Unknown timer PLC');
    if(!['ton','rto'].includes(t.mode))issue(issues,'UNSUPPORTED',`${p}.mode`,'Supported timers: TON and RTO');
    if(!Number.isSafeInteger(t.presetMs)||t.presetMs<=0||t.presetMs>31536000000)issue(issues,'RANGE',`${p}.presetMs`,'Positive timer preset required');
    if(t.when!==undefined)validateCondition(t.when,ctx,issues,`${p}.when`,0,{n:0});
    else issue(issues,'SCHEMA',`${p}.when`,'Timer requires an enabling condition');
  });
  latches.forEach((l,i)=>{const p=`plcLatches[${i}]`;if(!only(l,['id','plcId','initial'],p))return;
    if(!ctx.plcs.has(l.plcId))issue(issues,'REF',`${p}.plcId`,'Unknown latch PLC');
    if(typeof l.initial!=='boolean')issue(issues,'TYPE',`${p}.initial`,'Latch initial must be Boolean');
  });
  return {modelCount:models.length,bpCount:bps.length,ambpCount:ambps.length,timerCount:timers.length,latchCount:latches.length};
}
module.exports={validateExtensions};
