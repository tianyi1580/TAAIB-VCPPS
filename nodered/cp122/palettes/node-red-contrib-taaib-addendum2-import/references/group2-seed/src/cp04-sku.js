'use strict';
// CP04 — unit-aware production ledger and topologically evaluated derived SKU graph.
// Productive quantity is integrated over the same committed simulation scan; no SKU
// starts another independent simulation run.  All numerical results are finite.
const {assert,plain,EngineError}=require('./util');
const ID=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const safe=x=>typeof x==='string'&&ID.test(x)&&!['__proto__','prototype','constructor'].includes(x);
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const unitOK=x=>typeof x==='string'&&x.length>0&&x.length<=64&&/^[a-zA-Z0-9_.%/:-]+$/.test(x);
const OPS=new Set(['sum','subtract','multiply','divide','min','max']);
function commonRateFactor(machineUnit,outputUnit){
  if(machineUnit===`${outputUnit}/s`)return 1;
  if(machineUnit===`${outputUnit}/min`)return 1/60;
  if(machineUnit===`${outputUnit}/h`||machineUnit===`${outputUnit}/hour`)return 1/3600;
  return null;
}
function validateSkuModels(cfg,ctx,issues,issue){
  if(cfg.skuModels===undefined)return {skuCount:0,productive:0,derived:0};
  if(!Array.isArray(cfg.skuModels)){issue(issues,'SCHEMA','skuModels','skuModels must be an array');return {skuCount:0,productive:0,derived:0};}
  if(cfg.skuModels.length>10000){issue(issues,'LIMIT','skuModels','Maximum 10000 SKUs');return {skuCount:0,productive:0,derived:0};}
  const byId=new Map(),allocations=new Map();
  const denyExtras=(v,allowed,p)=>{if(!plain(v)){issue(issues,'SCHEMA',p,'Object required');return false;}
    for(const k of Object.keys(v))if(!allowed.includes(k))issue(issues,'UNSUPPORTED',`${p}.${k}`,'Unsupported field');return true;};
  cfg.skuModels.forEach((x,i)=>{
    const p=`skuModels[${i}]`;
    if(!plain(x)){issue(issues,'SCHEMA',p,'SKU must be an object');return;}
    if(!safe(x.id)){issue(issues,'IDENTIFIER_INVALID',`${p}.id`,'Safe SKU id required');return;}
    if(byId.has(x.id))issue(issues,'DUPLICATE_ID',p,`SKU ${x.id} defined twice`);else byId.set(x.id,x);
    if(!['productive','derived'].includes(x.kind))issue(issues,'UNSUPPORTED',`${p}.kind`,'SKU must be productive or derived');
    if(!unitOK(x.unit))issue(issues,'UNIT',`${p}.unit`,'Explicit simple unit required');
    if(x.kind==='productive'){
      if(!denyExtras(x,['id','kind','machineId','unit','allocation','yieldFraction','capacityToRateFactor','sourceCapacityUnit'],p))return;
      const m=ctx.machines.get(x.machineId);
      if(!m)issue(issues,'REF',`${p}.machineId`,'Productive SKU refers to unknown machine');
      else {
        const compatible=commonRateFactor(m.capacityUnit,x.unit);
        if(x.capacityToRateFactor===undefined&&compatible===null)
          issue(issues,'UNIT',`${p}.unit`, `Machine capacityUnit '${m.capacityUnit}' needs explicit sourceCapacityUnit and capacityToRateFactor for ${x.unit}/s accounting`);
        if(x.capacityToRateFactor!==undefined){
          if(x.sourceCapacityUnit!==m.capacityUnit)issue(issues,'UNIT',`${p}.sourceCapacityUnit`,'Explicit conversion sourceCapacityUnit must match machine capacityUnit');
          if(!finite(x.capacityToRateFactor)||x.capacityToRateFactor<=0||x.capacityToRateFactor>1e9)
            issue(issues,'RANGE',`${p}.capacityToRateFactor`,'Finite positive output units/second per machine-capacity-unit required');
        } else if(x.sourceCapacityUnit!==undefined)issue(issues,'UNSUPPORTED',`${p}.sourceCapacityUnit`,'sourceCapacityUnit only allowed with explicit conversion');
      }
      if(!Array.isArray(cfg.machineModels)||!cfg.machineModels.some(mm=>mm.machineId===x.machineId))
        issue(issues,'REF',`${p}.machineId`,'Productive SKU requires explicit machineModel');
      if(!finite(x.allocation)||x.allocation<=0||x.allocation>1)issue(issues,'RANGE',`${p}.allocation`,'Allocation must be in (0,1]');
      if(x.yieldFraction!==undefined&&(!finite(x.yieldFraction)||x.yieldFraction<0||x.yieldFraction>1))
        issue(issues,'RANGE',`${p}.yieldFraction`,'Yield must be in [0,1]');
      allocations.set(x.machineId,(allocations.get(x.machineId)||0)+(finite(x.allocation)?x.allocation:0));
    } else if(x.kind==='derived'){
      denyExtras(x,['id','kind','unit','expression'],p);
      if(x.expression===undefined)issue(issues,'SCHEMA',`${p}.expression`,'Derived expression required');
    }
  });
  for(const [mid,fraction] of allocations){if(fraction>1+1e-12)
    issue(issues,'SKU_OVERALLOCATED',`skuModels.machine.${mid}`,`Sum of productive shares (${fraction}) exceeds 1.0`);}
  const deps=new Map();
  function checkExpr(e,p,depth,nodes,owner){
    if(++nodes.n>512||depth>12){issue(issues,'LIMIT',p,'SKU expression exceeds depth or node limit');return null;}
    if(!plain(e)){issue(issues,'SCHEMA',p,'Expression object required');return null;}
    if(Object.hasOwn(e,'constant')){
      denyExtras(e,['constant','unit'],p);
      if(!finite(e.constant))issue(issues,'TYPE',`${p}.constant`,'Finite constant required');
      if(!unitOK(e.unit))issue(issues,'UNIT',`${p}.unit`,'Constant requires unit (use ratio for dimensionless)');
      return e.unit;
    }
    if(e.ref==='sku'){
      denyExtras(e,['ref','id','metric'],p);
      const dep=byId.get(e.id);
      if(!dep){issue(issues,'REF',`${p}.id`,'Unknown SKU referenced');return null;}
      const metric=e.metric;
      if(dep.kind==='productive'){
        if(!['rate','quantity','cumulative'].includes(metric))issue(issues,'UNSUPPORTED',`${p}.metric`,'Productive SKU metric must be rate, quantity, or cumulative');
      }else{
        if(metric!=='value')issue(issues,'UNSUPPORTED',`${p}.metric`,'Derived SKU metric must be value');
        deps.get(owner)?.add(e.id);
      }
      return metric==='rate'?`${dep.unit}/s`:dep.unit;
    }
    if(!OPS.has(e.op)){issue(issues,'UNSUPPORTED',`${p}.op`,'Unsupported derived operation');return null;}
    denyExtras(e,['op','args'],p);
    if(!Array.isArray(e.args)||e.args.length<2||e.args.length>64){issue(issues,'SCHEMA',`${p}.args`,'2–64 arguments required');return null;}
    const units=e.args.map((child,i)=>checkExpr(child,`${p}.args[${i}]`,depth+1,nodes,owner));
    const [first,...rest]=units;
    if(['sum','subtract','min','max'].includes(e.op)){
      if(units.some(u=>u!==first))issue(issues,'UNIT',p,'Add/subtract/min/max require identical units');
      return first;
    }
    if(e.args.length!==2)issue(issues,'SCHEMA',`${p}.args`,'Multiply and divide require exactly 2 operands');
    if(e.op==='multiply'){
      if(first==='ratio')return rest[0];
      if(rest[0]==='ratio')return first;
      issue(issues,'UNIT',p,'Multiplication of two physical quantities is unsupported in CP04');return null;
    }
    if(e.op==='divide'){
      if(first===rest[0])return 'ratio';
      if(rest[0]==='ratio')return first;
      issue(issues,'UNIT',p,'Division requires matching units or a dimensionless divisor');return null;
    }
    return null;
  }
  for(const [id,x]of byId)if(x.kind==='derived')deps.set(id,new Set());
  for(const [id,x] of byId)if(x.kind==='derived'){
    const valueUnit=checkExpr(x.expression,`skuModels.${id}.expression`,0,{n:0},id);
    if(valueUnit!==null&&x.unit!==valueUnit)issue(issues,'UNIT',`skuModels.${id}.unit`,
      `Derived SKU declared unit ${x.unit} but expression resolves to ${valueUnit}`);
  }
  // Check derived-only DAG, including indirect cycles and self-references.
  const visiting=new Set(),done=new Set();
  function visit(id){if(visiting.has(id)){issue(issues,'SKU_CYCLE',`skuModels.${id}`,'Derived SKU dependency cycle');return;}
    if(done.has(id))return;visiting.add(id);for(const d of deps.get(id)||[])if(deps.has(d))visit(d);visiting.delete(id);done.add(id);}
  for(const id of deps.keys())visit(id);
  return {skuCount:cfg.skuModels.length,productive:cfg.skuModels.filter(x=>x?.kind==='productive').length,
    derived:cfg.skuModels.filter(x=>x?.kind==='derived').length};
}
function evaluateSkuExpression(expr,ledger){
  if(Object.hasOwn(expr,'constant'))return expr.constant;
  if(expr.ref==='sku')return ledger[expr.id][expr.metric==='value'?'value':expr.metric];
  const a=expr.args.map(x=>evaluateSkuExpression(x,ledger));
  let v;
  switch(expr.op){
    case 'sum':v=a.reduce((x,y)=>x+y,0);break;
    case 'subtract':v=a.slice(1).reduce((x,y)=>x-y,a[0]);break;
    case 'min':v=Math.min(...a);break;
    case 'max':v=Math.max(...a);break;
    case 'multiply':v=a[0]*a[1];break;
    case 'divide':assert(a[1]!==0,'SKU_ZERO_DIVIDE','Division by zero in derived SKU');v=a[0]/a[1];break;
    default:throw new EngineError('SKU_UNSUPPORTED','Unrecognized compiled expression');
  }
  assert(Number.isFinite(v),'SKU_NONFINITE','SKU result not finite');return v;
}
function topoDerived(skus){
  const map=new Map(skus.map(x=>[x.id,x])),result=[],done=new Set();
  function refs(e,out){if(e?.ref==='sku')out.push(e.id);else for(const x of e?.args||[])refs(x,out);}
  function walk(x){if(done.has(x.id))return;const deps=[];refs(x.expression,deps);for(const id of deps){const d=map.get(id);if(d?.kind==='derived')walk(d);}done.add(x.id);result.push(x);}
  for(const x of [...skus].filter(x=>x.kind==='derived').sort((a,b)=>a.id.localeCompare(b.id)))walk(x);
  return result;
}
function initializeLedger(config,state){state.skuLedger=Object.create(null);
  for(const s of config.skuModels||[]){
    state.skuLedger[s.id]=s.kind==='productive'?{id:s.id,kind:s.kind,unit:s.unit,rateUnit:`${s.unit}/s`,rate:0,quantity:0,cumulative:0,sourceMachineId:s.machineId,scanId:0}:
      {id:s.id,kind:s.kind,unit:s.unit,value:null,scanId:0};
  }
}
function calculateSkuLedger(config,next,periodMs,scanId,emit){
  const skus=config.skuModels||[];
  if(!skus.length)return;
  const delta=periodMs/1000;
  for(const s of skus.filter(x=>x.kind==='productive')){
    const m=next.machineStates[s.machineId];
    assert(m,'SKU_MACHINE_MISSING',`Missing resolved machine state ${s.machineId}`);
    const conversion=s.capacityToRateFactor??commonRateFactor(m.capacityUnit,s.unit);
    assert(conversion!==null,'SKU_UNIT','Missing capacity-to-rate unit conversion');
    const rate=m.achievableRate*conversion*s.allocation*(s.yieldFraction??1);
    const quantity=rate*delta;
    const prior=next.skuLedger[s.id];
    const cumulative=prior.cumulative+quantity;
    assert([rate,quantity,cumulative].every(Number.isFinite),'SKU_NONFINITE',`Non-finite productive SKU ${s.id}`);
    next.skuLedger[s.id]={...prior,rate,quantity,cumulative,scanId,sourceMachineId:s.machineId,sourceMachineRate:m.achievableRate,machineStatus:m.status,
      allocation:s.allocation,yieldFraction:s.yieldFraction??1};
    emit('sku-quantity',{skuId:s.id,kind:'productive',unit:s.unit,quantity,rate,cumulative,machineId:s.machineId,
      causes:m.causes,scanSnapshotId:scanId});
  }
  for(const s of topoDerived(skus)){
    const value=evaluateSkuExpression(s.expression,next.skuLedger);
    next.skuLedger[s.id]={id:s.id,kind:'derived',unit:s.unit,value,scanId,derivedFrom:readSkuReferences(s.expression)};
    emit('sku-derived',{skuId:s.id,kind:'derived',unit:s.unit,value,derivedFrom:readSkuReferences(s.expression),scanSnapshotId:scanId});
  }
}
function readSkuReferences(expr,out=new Set()){
  if(expr?.ref==='sku')out.add(expr.id);
  else for(const a of expr?.args||[])readSkuReferences(a,out);
  return [...out].sort();
}
module.exports={validateSkuModels,initializeLedger,calculateSkuLedger,topoDerived,readSkuReferences};
