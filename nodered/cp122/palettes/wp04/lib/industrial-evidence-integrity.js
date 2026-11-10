'use strict';
/** WP04 cross-workbench integrity; validation, NOT simulation or PLC authority. */
function stop(code,reason){const e=new Error(reason);e.code=code;throw e;}
function finite(x){return typeof x==='number'&&Number.isFinite(x);}
function inspect(view,data){
 const d=data||{},issues=[];
 const must=(test,code,detail)=>{if(!test)stop(code,detail);};
 if(view==='u1'){
  const ids=new Set([...d.inputs||[],...d.outputs||[],...d.machineCells||[]].map(r=>r.id));
  for(const b of d.branches||[]){must(typeof b.sourceRef==='string'&&b.sourceRef.length>0,'WP04_EDGE','Material routing requires explicit evidence');
   if(!ids.has(b.inputId)||!ids.has(b.outputId))issues.push({code:'UNRESOLVED_EDGE',id:b.id,status:'WITHHELD'});
   if(finite(b.rate)&&b.rate<0)issues.push({code:'NEGATIVE_UNQUALIFIED_RATE',id:b.id,status:'MOTION_WITHHELD'});
  }
  for(const g of d.groups||[]){if(finite(g.used)&&finite(g.capacity)&&g.used>g.capacity+1e-8)issues.push({code:'OVERALLOCATED_RESOURCE',id:g.id,status:'NOT_PROVEN_SAFE'});}
  for(const b of d.balances||[]){if(finite(b.residual)&&finite(b.tolerance)&&Math.abs(b.residual)>Math.abs(b.tolerance))issues.push({code:'CONSERVATION_OUTSIDE_TOLERANCE',unit:b.unit,status:'BLOCKED'});}
 }else if(view==='u2'){
  for(const r of d.transfers||[]){must(r.sourceId&&r.targetId&&r.sourceRef,'WP04_TRANSFER','Explicit source,target,provenance required');}
  const arr=(d.resourceSchedule||[]).filter(r=>finite(r.start)&&finite(r.end)&&r.end>r.start);
  for(let i=0;i<arr.length;i++)for(let j=i+1;j<arr.length;j++){
   if(arr[i].resourceId===arr[j].resourceId&&arr[i].owner!==arr[j].owner&&arr[i].start<arr[j].end&&arr[j].start<arr[i].end)
    issues.push({code:'RESOURCE_RESERVATION_OVERLAP',id:arr[i].resourceId,status:'CONFLICT_EVIDENCE_REQUIRED'});
  }
 }else if(view==='u3'){
  const plc=new Set((d.topologyNodes||[]).map(x=>x.id));
  for(const l of d.topologyLinks||[]){if(!plc.has(l.sourceId)||!plc.has(l.targetId))issues.push({code:'UNBOUND_PLC_LINK',id:l.id,status:'WITHHELD'});}
  for(const s of d.signals||[]){if(finite(s.ageMs)&&finite(s.ttlMs)&&s.ageMs>s.ttlMs&&['GOOD','OK','VALIDATED','CURRENT'].includes(s.status))stop('WP04_STALE_SIGNAL','Stale signal mislabelled fresh');}
 }else if(view==='u4'){
  const train=(d.validationWindows||[]).filter(w=>['TRAIN','TUNE','TRAINING'].includes(w.kind));
  const hold=(d.validationWindows||[]).filter(w=>['HOLDOUT','FORWARD_HOLDOUT'].includes(w.kind));
  for(const a of train)for(const b of hold){
   if(finite(a.startMs)&&finite(a.endMs)&&finite(b.startMs)&&finite(b.endMs)&&a.startMs<b.endMs&&b.startMs<a.endMs)
    issues.push({code:'HOLDOUT_OVERLAPS_TRAIN',id:b.id,status:'NOT_INDEPENDENTLY_VALIDATED'});
  }
  for(const p of d.parameters||[]){if(finite(p.candidate)&&finite(p.lower)&&finite(p.upper)&&(p.candidate<p.lower||p.candidate>p.upper))issues.push({code:'PARAMETER_OUT_OF_BOUNDS',id:p.id,status:'UNAPPROVABLE'});}
 }else if(view==='u5'){
  const coverage=new Map();for(const r of d.scenarioImpacts||[]){
   const v=coverage.get(r.branchId)||{input:new Set(),output:new Set()};if(r.direction==='INPUT')v.input.add(r.streamId);else if(r.direction==='OUTPUT')v.output.add(r.streamId);coverage.set(r.branchId,v);
   if(finite(r.baseline)&&finite(r.candidate)&&finite(r.delta)){
    const eps=1e-8*Math.max(1,Math.abs(r.candidate),Math.abs(r.baseline));
    if(Math.abs((r.candidate-r.baseline)-r.delta)>eps)stop('WP04_DELTA','Scenario delta conflicts with baseline/candidate');
   }
  }
  for(const [branchId,v] of coverage)if(v.input.size<2||v.output.size<2)issues.push({code:'INCOMPLETE_SCENARIO_BRANCH',id:branchId,status:'NOT_FULLY_COMPARABLE'});
  for(const r of d.risks||[])if(finite(r.p05)&&finite(r.p50)&&finite(r.p95)&&!(r.p05<=r.p50&&r.p50<=r.p95))stop('WP04_QUANTILE','Nonmonotone risk quantiles');
 }
 return {view,issues,critical:issues.filter(x=>['BLOCKED','UNAPPROVABLE','NOT_PROVEN_SAFE','NOT_INDEPENDENTLY_VALIDATED'].includes(x.status)).length,
  eligibleForAutomaticActivation:false,productionWriterTouched:false};
}
module.exports={inspect,stop};
