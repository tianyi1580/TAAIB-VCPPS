'use strict';
/** CP08 read-only projection contract, intentionally separate from production writer.
 * Source-qualified evidence only; no auto-generated telemetry, no phantom streams.
 */
const VIEWS=Object.freeze(['u1','u2','u3','u4','u5']);
const OPERATIONS=Object.freeze(['manifest','view','detail','submitAnalysis','cancelAnalysis']);
const STATES=new Set(['DRAFT','COMMITTED','RUNNING','PAUSED','STOPPED','FAULT','IDLE']);
const SOURCE=new Set(['HOST_COMMITTED','HOST_HISTORY','HOST_CONFIG','NONLIVE_TEST']);
const MAX_JSON=1048576,MAX_ARRAY=2000,MAX_SERIES=500;
const shaPattern=/^[a-f0-9]{64}$/i;
function failure(code,detail){let e=new Error(detail);e.code=code;throw e;}
function object(x){return x!==null && typeof x==='object'&&!Array.isArray(x);}
function text(x,label,max=160){if(typeof x!=='string'||!x.trim()||x.length>max)failure('CP08_SCHEMA',label+' must be a nonblank bounded string');return x;}
function numeric(x,label){if(typeof x!=='number'||!Number.isFinite(x))failure('CP08_NUMERIC',label+' must be finite');return x;}
function boundedArray(arr,label,max=MAX_ARRAY){if(!Array.isArray(arr)||arr.length>max)failure('CP08_SCHEMA',label+' must be a bounded list');return arr;}
function iso(v,label){const t=Date.parse(v);if(typeof v!=='string'||!Number.isFinite(t)||!/^\d{4}-\d\d-\d\dT/.test(v))failure('CP08_TIME',label+' invalid ISO timestamp');return t;}
function scopeMatch(v,actor){if(!object(v)||v.tenantId!==actor.tenantId||v.vcppsId!==actor.vcppsId)failure('CP08_SCOPE','Evidence is outside verified tenant/vCPPS scope');}
function safeId(x){return typeof x==='string'&&x.length>0&&x.length<=128&&/^[\w.\-:]+$/.test(x);}
function assertScoping(record,actor,now=Date.now()){
 if(!object(record))failure('CP08_SCHEMA','Projection missing');
 scopeMatch(record.scope,actor);
 const m=record.meta;
 if(!object(m)||!STATES.has(m.lifecycle)||!SOURCE.has(m.source))failure('CP08_SCHEMA','Unknown lifecycle or evidence source');
 for(const x of ['aasRevision','configHash','commitId','kernelVersion'])text(m[x],x,128);
 if(!shaPattern.test(m.configHash))failure('CP08_REVISION','Configuration SHA256 invalid');
 if(!Number.isSafeInteger(m.epoch)||m.epoch<0||!Number.isSafeInteger(m.sequence)||m.sequence<0)failure('CP08_REVISION','Run epoch/sequence invalid');
 const observed=iso(m.observedAt,'observedAt');
 const freshness=Math.max(1000,Math.min(120000,Number(m.maxAgeMs)||15000));
 const stale=now-observed>freshness||observed>now+30000;
 if(m.source==='HOST_COMMITTED'&&m.lifecycle==='DRAFT')failure('CP08_SCHEMA','Committed source cannot claim draft');
 // Clients may render stale history, but MUST NOT label it live or animate it.
 return {stale,live:!stale&&m.source==='HOST_COMMITTED'&&m.lifecycle==='RUNNING'&&m.commitVerified===true};
}
function validateRows(rows,label){
 boundedArray(rows,label);
 const ids=new Set();
 for(const r of rows){if(!object(r)||!safeId(r.id))failure('CP08_ROW',label+' row missing canonical ID');
  if(ids.has(r.id))failure('CP08_ROW','Duplicate '+label+' ID');ids.add(r.id);
  if(r.quantity!==undefined)numeric(r.quantity,'quantity');if(r.rate!==undefined)numeric(r.rate,'rate');
  if(r.amount!==undefined)numeric(r.amount,'amount');if(r.capacity!==undefined)numeric(r.capacity,'capacity');
  if(r.used!==undefined)numeric(r.used,'used');if(r.utilization!==undefined)numeric(r.utilization,'utilization');
  if(r.rate!==undefined && r.rate<0 && r.reversed!==true)failure('CP08_ROW','Negative nonreversible rate');
  if(r.unit!==undefined)text(r.unit,'unit',32);
 }
 return rows;
}
const DISPLAY_KEYS=Object.freeze({
 inputs:['id','name','label','sku','materialId','quantity','rate','unit','rateUnit','accountId','kind','reversed'],
 outputs:['id','name','label','sku','materialId','quantity','rate','unit','rateUnit','accountId','kind','reversed'],
 groups:['id','name','label','used','capacity','unit','utilization','status'],
 balances:['dimension','unit','residual','tolerance'],
 phases:['id','name','label','phase','status','startedAt','remaining','timeUnit','permissive'],
 events:['id','name','label','type','at','status','result'],
 reservations:['id','name','label','owner','start','end','status'],
 queues:['id','name','label','quantity','capacity','unit','status'],
 controllers:['id','name','label','scanPeriodMs','phaseOffsetMs','status'],
 signals:['id','name','label','producer','ageMs','ttlMs','status'],
 interlocks:['id','name','label','ruleId','status','reason'],
 commands:['id','name','label','controllerId','ruleId','status','reason'],
 faults:['id','name','label','targetId','type','status','reason'],
 models:['id','name','label','streamId','groupId','mae','rmse','holdoutStatus','credibility','modelRevision'],
 branches:['id','name','label','status','interventionSummary','description','productMix','wipDelta','unit','groupUsed','groupUnit','riskStatus'],
 jobs:['id','name','label','type','trialsCompleted','trialsTotal','status'],
 kpis:['id','name','label','value','unit','status']
});
function allowFields(row,keys){return Object.fromEntries(keys.filter(x=>Object.prototype.hasOwnProperty.call(row,x)).map(k=>[k,row[k]]));}
function sanitizedProjection(record){
 const m=record.meta,keys=['source','lifecycle','aasRevision','configHash','commitId','kernelVersion','epoch','sequence','observedAt','maxAgeMs','commitVerified'];
 const data={};for(const [k,v] of Object.entries(record.data)){
  if(DISPLAY_KEYS[k]&&Array.isArray(v))data[k]=v.map(row=>allowFields(row,DISPLAY_KEYS[k]));
  else if(k==='series'&&Array.isArray(v))data.series=v.map(series=>({...allowFields(series,['id','label','unit']),observed:(series.observed||[]).map(p=>allowFields(p,['t','v'])),predicted:(series.predicted||[]).map(p=>allowFields(p,['t','v']))}));
  else if(k==='economics'&&object(v))data.economics={...allowFields(v,['approved','currency','sourceRef']),kpis:Array.isArray(v.kpis)?v.kpis.map(x=>allowFields(x,DISPLAY_KEYS.kpis)):[]};
  else if(k==='baselineId'&&typeof v==='string')data.baselineId=v;
 }
 return {scope:{tenantId:record.scope.tenantId,vcppsId:record.scope.vcppsId},view:record.view,meta:allowFields(m,keys),data, paging:object(record.paging)&&typeof record.paging.nextCursor==='string'&&record.paging.nextCursor.length<=128?{nextCursor:record.paging.nextCursor}:null};
}
function validateView(view,record,actor,now=Date.now()){
 if(!VIEWS.includes(view))failure('CP08_VIEW','Unsupported workbench');
 const evidence=assertScoping(record,actor,now);
 if(record.view!==view)failure('CP08_VIEW','Mismatched workbench evidence');
 if(!object(record.data))failure('CP08_SCHEMA','Workbench data missing');
 const d=record.data;
 if(view==='u1'){
  validateRows(d.inputs||[],'inputs');validateRows(d.outputs||[],'outputs');validateRows(d.groups||[],'groups');
  if(d.balances!==undefined){boundedArray(d.balances,'balances',200);for(const b of d.balances){numeric(b.residual,'balance residual');text(b.unit,'balance unit',32);}}
 }else if(view==='u2'){
  for(const k of ['phases','events','reservations','queues'])validateRows(d[k]||[],k);
  for(const e of d.events||[])if(e.at!==undefined)numeric(e.at,'event virtual time');
 }else if(view==='u3'){
  for(const k of ['controllers','signals','interlocks','commands','faults'])validateRows(d[k]||[],k);
 }else if(view==='u4'){
  validateRows(d.models||[],'models');boundedArray(d.series||[],'series',24);
  for(const s of d.series||[]){text(s.id,'seriesId',128);text(s.unit,'series unit',32);
   for(const k of ['observed','predicted']){boundedArray(s[k]||[],k,MAX_SERIES);for(const p of s[k]||[]){numeric(p.t,'series time');numeric(p.v,'series value');}}
  }
 }else if(view==='u5'){
  validateRows(d.branches||[],'branches');validateRows(d.jobs||[],'jobs');
  if(d.economics && d.economics.approved===true && !(d.economics.sourceRef&&d.economics.currency))failure('CP08_ECONOMIC','Approved economics missing provenance');
 }
 const bytes=Buffer.byteLength(JSON.stringify(record));if(bytes>MAX_JSON)failure('CP08_SIZE','Oversized per-area projection');
 if(record.paging?.nextCursor!==undefined&&(!safeId(record.paging.nextCursor)))failure('CP08_PAGE','Invalid continuation cursor');
 const clean=sanitizedProjection(record);return {record:clean,meta:{...clean.meta,stale:evidence.stale,canAnimate:evidence.live},view};
}
function validateManifest(manifest,actor,now=Date.now()){
 if(!object(manifest))failure('CP08_SCHEMA','Manifest absent');scopeMatch(manifest.scope,actor);
 const areas=boundedArray(manifest.areas||[],'process areas',2000);
 const ids=new Set();for(const a of areas){if(!safeId(a.id)||ids.has(a.id))failure('CP08_AREA','Invalid/duplicate area');ids.add(a.id);text(a.name,'area name',240);}
 const t=iso(manifest.observedAt,'manifest observation');
 return {scope:{tenantId:actor.tenantId,vcppsId:actor.vcppsId},areas:areas.map(a=>({id:a.id,name:a.name})),
  observedAt:manifest.observedAt,stale:now-t>60000,readOnly:true,
  // Privilege eligibility is verified on server; activation/promotion are never offered here.
  capabilities:{...{analysisU4:false,analysisU5:false},...(manifest.capabilities||{})}};
}
module.exports={VIEWS,OPERATIONS,assertScoping,validateView,validateManifest,failure,safeId,MAX_JSON};
