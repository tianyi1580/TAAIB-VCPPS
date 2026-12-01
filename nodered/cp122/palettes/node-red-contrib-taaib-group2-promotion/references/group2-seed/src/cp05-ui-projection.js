'use strict';
// Read-only, bounded UI projections. Not a second configuration or execution engine.
const {assert,clone,safeId}=require('./util');
const MAX_EVENTS=1500,MAX_POINTS=240;
const subkey=c=>[safeId(c.tenantId,'tenantId'),safeId(c.vcppsId,'vcppsId')].map(s=>`${s.length}:${s}`).join('|');
const key=c=>`${subkey(c)}|${safeId(c.runId,'runId')}`;
const pageable=(list,request,maxLimit=150)=>{
  const offset=request.offset??0,limit=request.limit??50;
  assert(Number.isSafeInteger(offset)&&offset>=0&&offset<=1000000,'PAGE_INVALID','Invalid offset');
  assert(Number.isSafeInteger(limit)&&limit>0&&limit<=maxLimit,'PAGE_INVALID',`Limit must be 1..${maxLimit}`);
  return {total:list.length,offset,limit,items:list.slice(offset,offset+limit)};
};
class UiProjection {
 constructor(){this.samples=new Map();}
 record(request,result,elapsedMs){
  if(!request?.runId||!result||!['step','start','pause','resume','stop','createRun','restore'].includes(request.operation))return;
  const k=key(request), entry=this.samples.get(k)||{events:[],points:[]};
  for(const evt of result.events||[]){entry.events.push(clone(evt));}
  if(entry.events.length>MAX_EVENTS)entry.events.splice(0,entry.events.length-MAX_EVENTS);
  const snapshot=result.snapshot||result;
  if(snapshot&&Number.isSafeInteger(snapshot.scanId)){
   const productive=Object.values(snapshot.skuLedger||{}).filter(x=>x.kind==='productive');
   const units=new Set(productive.map(x=>x.rateUnit));
   const throughput=productive.length&&units.size===1?productive.reduce((sum,x)=>sum+(x.rate||0),0):null;
   entry.points.push({scanId:snapshot.scanId,simulationTimeMs:snapshot.simulationTimeMs,
     throughput,latencyMs:Math.round(elapsedMs*1000)/1000,eventCount:(result.events||[]).length,
     alerts:(result.events||[]).filter(e=>/failure|trip|conflict/.test(e.type)).length});
   if(entry.points.length>MAX_POINTS)entry.points.splice(0,entry.points.length-MAX_POINTS);
  }
  this.samples.set(k,entry);
 }
 query(engine,request){
  const q=request.query;
  // Fail closed on invalid pagination even when the run is absent.
  pageable([],request);
  assert(['overview','validation','live','trace','replay','runs'].includes(q),'UI_QUERY_UNKNOWN','Unsupported UI query');
  const slot=engine.plants.get(subkey(request));
  const runs=[...engine.runs.values()].filter(r=>r.scope===subkey(request)).sort((a,b)=>a.runId.localeCompare(b.runId));
  const selected=request.runId?runs.find(r=>r.runId===safeId(request.runId,'runId')):runs[0];
  if(q==='runs')return {runs:runs.map(r=>({runId:r.runId,status:r.status,scanId:r.state.scanId,configHash:r.configHash}))};
  const cfg=selected?.cfg||slot?.active||slot?.draft;
  const base={query:q,scope:{tenantId:request.tenantId,vcppsId:request.vcppsId},engineVersion:'0.2.0-cp02',
    capabilityVersion:'0.5.0-cp05',configHash:cfg?.configHash||null,modelVersion:cfg?.modelVersion||null,
    stage:slot?.active?'active':slot?.draft?'draft':'none',
    counts:cfg?{processAreas:cfg.config.processAreas.length,machines:cfg.config.machines.length,
      sensors:cfg.config.sensors.length,actuators:cfg.config.actuators.length,plcs:cfg.config.plcs.length,
      rules:cfg.rules.length,bps:(cfg.config.bpProfiles||[]).length,ambps:(cfg.config.ambpProfiles||[]).length,
      productiveSkus:(cfg.config.skuModels||[]).filter(s=>s.kind==='productive').length,
      derivedSkus:(cfg.config.skuModels||[]).filter(s=>s.kind==='derived').length}:null};
  if(q==='validation'){
   const bindings=cfg?.bindingGraph||[];
   const filter=request.filter||'';
   assert(typeof filter==='string'&&filter.length<=128,'UI_FILTER','Invalid filter');
   const list=bindings.filter(b=>!filter||JSON.stringify(b).toLowerCase().includes(filter.toLowerCase()));
   return {...base,validation:{draftReady:!!slot?.draft,latestValidationPassed:slot?.latestValidationPassed??null,
     semanticSummary:cfg?.semanticSummary||null,issues:slot?.rejected?.issues||[]},bindings:pageable(list,request)};
  }
  if(!selected)return {...base,run:null,events:{total:0,offset:0,limit:50,items:[]},points:[]};
  const st=selected.state, view={runId:selected.runId,status:selected.status,periodMs:selected.periodMs,
    scanId:st.scanId,simulationTimeMs:st.simulationTimeMs,configHash:selected.configHash,
    telemetry:{pending:selected.telemetryOutbox.length,sequence:selected.telemetrySeq,acknowledged:selected.telemetryAck},
    journalLength:selected.journal.length};
  const sample=this.samples.get(key(selected))||{events:[],points:[]};
  if(q==='overview')return {...base,run:view,machines:Object.values(st.machineStates||{}).slice(0,100),
    sku:Object.values(st.skuLedger||{}).slice(0,100),latestEvents:sample.events.slice(-15).reverse(),
    provenance:{observedRunData:true,historyVolatile:true}};
  if(q==='live')return {...base,run:view,machines:Object.values(st.machineStates||{}).slice(0,250),
    sku:Object.values(st.skuLedger||{}).slice(0,250),
    sensors:Object.entries(st.sensors||{}).slice(0,250).map(([id,value])=>({id,value,source:st.bpSources?.[id]||null})),
    actuators:Object.entries(st.actuators||{}).slice(0,250).map(([id,value])=>({id,value})),
    ruleEvaluations:(st.ruleEvaluations||[]).slice(0,100),events:sample.events.slice(-25).reverse(),
    points:sample.points.slice(-60)};
  if(q==='trace'){
   const selectedEvents=sample.events.filter(e=>!request.eventType||e.type===request.eventType).slice().reverse();
   return {...base,run:view,events:pageable(selectedEvents,request),eventTypes:[...new Set(sample.events.map(e=>e.type))].sort(),
     limitations:'Bounded in-memory trace; full historical evidence must come from the trusted host telemetry archive.'};
  }
  if(q==='replay'){
   const compare=request.compareRunId?runs.find(r=>r.runId===safeId(request.compareRunId,'compareRunId')):null;
   const summary=r=>r?{runId:r.runId,status:r.status,scanId:r.state.scanId,configHash:r.configHash,
     machineRates:Object.values(r.state.machineStates||{}).map(m=>({machineId:m.machineId,status:m.status,achievableRate:m.achievableRate,unit:m.capacityUnit})),
     sku:Object.values(r.state.skuLedger||{}).slice(0,100),journalLength:r.journal.length}:null;
   return {...base,run:view,runA:summary(selected),runB:summary(compare),points:sample.points,
     journal:pageable(selected.journal.map(j=>({scanId:j.scanId,stateHash:j.stateHash,sensorUpdateCount:Object.keys(j.sensorUpdates||{}).length})).reverse(),request),
     note:'Replay verification uses the engine replay operation; comparison is observational, not causation.'};
  }
  return base;
 }
}
module.exports={UiProjection};
