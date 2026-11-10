'use strict';
/** CP12.1: bounded, authenticated extension of the CP08 read-only projection.
 * The CP08 guard validates scope, revision, timestamp, identity, and retained
 * classic fields. This extension adds the Blueprint wireframe evidence fields;
 * NO inference of plant metrics, missing sources, topology, or production data.
 */
const legacy = require('./operator-projections-cp12');
const allowed = Object.freeze({
 u1: {metrics:['id','label','value','unit','sourceRef','status','quality','window','dimension','description'],machineCells:['id','label','groupId','status','used','capacity','utilization','unit','assetId','order'],buffers:['id','label','quantity','capacity','unit','status','sourceRef'],branches:['id','label','inputId','outputId','rate','rateUnit','status','sourceRef'],losses:['id','label','quantity','unit','kind','sourceRef'],trendSeries:['id','label','unit','points','status'],},
 u2: {metrics:['id','label','value','unit','sourceRef','status','quality','window','description'],resourceSchedule:['id','label','resourceId','owner','start','end','phase','status','sourceRef'],transfers:['id','label','sourceId','targetId','quantity','rate','unit','rateUnit','status','sourceRef'],conflicts:['id','label','resourceId','owner','otherOwner','reason','status','at','sourceRef'],changeovers:['id','label','resourceId','start','end','status','sourceRef'],trendSeries:['id','label','unit','points','status'],},
 u3: {metrics:['id','label','value','unit','sourceRef','status','quality','window','description'],topologyNodes:['id','label','kind','status','scanPeriodMs','groupId'],topologyLinks:['id','label','sourceId','targetId','latencyMs','status','sourceRef'],commandPath:['id','label','stage','at','controllerId','ruleId','status','sourceRef'],timers:['id','label','controllerId','value','unit','status','sourceRef'],latches:['id','label','controllerId','value','status','sourceRef'],variables:['id','label','controllerId','value','unit','status','sourceRef'],processStreams:['id','label','direction','quantity','rate','unit','rateUnit','status','sourceRef'],},
 u4: {metrics:['id','label','value','unit','sourceRef','status','quality','window','description'],parameters:['id','label','modelId','value','unit','lower','upper','candidate','status','sourceRef'],residuals:['id','label','signalId','timestampMs','value','unit','status','sourceRef'],confidenceBands:['id','label','signalId','unit','points','method','status'],validationWindows:['id','label','startMs','endMs','kind','status','sourceRef'],calibrationHistory:['id','label','modelRevision','at','fit','holdout','status','sourceRef'],warnings:['id','label','severity','reason','status','sourceRef'],},
 u5: {metrics:['id','label','value','unit','sourceRef','status','quality','window','description'],scenarioImpacts:['id','label','branchId','streamId','kind','direction','baseline','candidate','delta','unit','sourceRef'],comparisons:['id','label','branchId','metric','baseline','candidate','delta','unit','sourceRef','status'],risks:['id','label','branchId','p05','p50','p95','unit','riskType','status','sourceRef'],recommendations:['id','label','branchId','rationale','status','reviewer','sourceRef'],trendSeries:['id','label','unit','points','status'],}
});
const MAX_ITEMS=700, MAX_POINTS=500, MAX_EXTRA_BYTES=512*1024;
function fail(code,reason){const error=new Error(reason);error.code=code;throw error;}
function sanitizeRow(item,fields){
 if(!item||Array.isArray(item)||typeof item!=='object'||typeof item.id!=='string'||!legacy.safeId(item.id)) fail('CP121_ROW','Canonical ID required');
 const out={};
 for(const k of fields){if(item[k]===undefined)continue;const v=item[k];
  if(k==='points'){
   if(!Array.isArray(v)||v.length>MAX_POINTS)fail('CP121_POINTS','Bounded series required');
   out.points=v.map(p=>{
     if(!p||typeof p!=='object'||!Number.isFinite(p.t)||!Number.isFinite(p.v))fail('CP121_POINTS','Finite series coordinate required');
     if(p.lower!==undefined&&(!Number.isFinite(p.lower)||p.lower>p.v))fail('CP121_POINTS','Invalid lower interval');
     if(p.upper!==undefined&&(!Number.isFinite(p.upper)||p.upper<p.v))fail('CP121_POINTS','Invalid upper interval');
     return {t:p.t,v:p.v,...(p.lower===undefined?{}:{lower:p.lower}),...(p.upper===undefined?{}:{upper:p.upper})};
   });continue;
  }
  if(typeof v==='number'){
   if(!Number.isFinite(v))fail('CP121_NUMERIC','Non-finite industrial evidence');out[k]=v;
  }else if(typeof v==='string'){
   if(v.length>320)fail('CP121_SIZE','Oversized source string');out[k]=v;
  }else if(typeof v==='boolean'||v===null)out[k]=v;
  else fail('CP121_SCHEMA','Unsupported nested untrusted evidence field');
 }
 return out;
}
function extraFor(view,data){
 const columns=allowed[view];if(!columns)fail('CP121_VIEW','Unsupported operator view');
 const result={};const seenGlobal={};
 for(const [key,fields] of Object.entries(columns)){
  if(data[key]===undefined)continue;
  if(!Array.isArray(data[key])||data[key].length>MAX_ITEMS)fail('CP121_ROWS','Bounded array required for '+key);
  const seen=new Set();const rows=[];
  for(const value of data[key]){
   const item=sanitizeRow(value,fields);
   if(seen.has(item.id))fail('CP121_DUPLICATE','Duplicate '+key+' ID');seen.add(item.id);
   if(['metrics','comparisons','risks','recommendations'].includes(key)&&!item.sourceRef)fail('CP121_SOURCE','KPIs, comparisons and decisions require explicit evidence reference');
   if(item.value!==undefined && typeof item.value!=='number' && typeof item.value!=='string' && item.value!==null && typeof item.value!=='boolean')fail('CP121_METRIC','Metric value invalid');
   if(item.lower!==undefined&&item.upper!==undefined&&item.lower>item.upper)fail('CP121_BOUNDS','Invalid engineering bounds');
   if(item.capacity!==undefined&&item.capacity<0)fail('CP121_CAPACITY','Negative capacity');
   if(item.quantity!==undefined&&item.quantity<0)fail('CP121_QUANTITY','Negative stock');
   rows.push(item);
  }
  result[key]=rows;
 }
 if(Buffer.byteLength(JSON.stringify(result))>MAX_EXTRA_BYTES)fail('CP121_SIZE','Extended read model exceeds bound');
 return result;
}
function validateView(view,record,actor,now=Date.now()){
 // Non-negotiable CP08 auth/scoping/revision checks execute FIRST.
 const result=legacy.validateView(view,record,actor,now);
 const ext=extraFor(view,record.data);
 result.record.data={...result.record.data,...ext};
 return result;
}
module.exports={...legacy,validateView,extraFor,allowed};
