'use strict';
const {withDeadline}=require('./deadline');
/** Read-only, bounded Timescale projection; no raw plant graph fetch, no SQL from UI.
 * Tenant and vCPPS restrictions are compulsory WHERE predicates. */
function fail(code){const e=new Error(code);e.code=code;throw e;}
const col=/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/;
const id=s=>{if(typeof s!=='string'||!col.test(s))fail('TIMESCALE_UNAPPROVED_SCHEMA');return '"'+s+'"';};
const signal=/^[A-Za-z0-9_.:/-]{1,128}$/;
function createWindowReader({query,schema,approvedSignals,maxRows=1000,maxRangeMs=24*60*60*1000,maxSignals=25,now=()=>Date.now(),timeoutMs=4000}={}){
 if(typeof query!=='function'||!schema||!Array.isArray(approvedSignals)||!approvedSignals.length||
   !Number.isSafeInteger(maxRows)||maxRows<1||maxRows>10000)fail('TIMESCALE_HOST_CONFIG');
 const cols=['table','tenant','vcpps','time','signal','value','unit','quality'].map(k=>id(schema[k]));
 const [table,tenant,vcpps,time,signalCol,value,unit,quality]=cols;
 const allowed=new Set(approvedSignals.filter(s=>typeof s==='string'&&signal.test(s)));
 async function read({actor,scope,start,end,signals,readOnly=true}){
  if(readOnly!==true||!actor?.verified||actor.tenantId!==scope?.tenantId||actor.vcppsId!==scope?.vcppsId||
   !actor.permissions?.includes('smart-manufacturing:engine:configure'))fail('TIMESCALE_ACCESS_DENIED');
  if(!Array.isArray(signals)||signals.length<1||signals.length>maxSignals||
   signals.some(s=>!allowed.has(s))||new Set(signals).size!==signals.length)fail('TIMESCALE_SIGNAL_SCOPE');
  const s=Date.parse(start||''),e=Date.parse(end||'');
  if(!Number.isFinite(s)||!Number.isFinite(e)||e<=s||e-s>maxRangeMs||e>now()+60000)fail('TIMESCALE_TIME_WINDOW');
  const sql=`SELECT ${time} AS observed_at, ${signalCol} AS signal_id, ${value} AS observed_value, ${unit} AS unit, ${quality} AS quality FROM ${table} WHERE ${tenant}=$1 AND ${vcpps}=$2 AND ${time} >= $3 AND ${time} < $4 AND ${signalCol}=ANY($5::text[]) ORDER BY ${time} ASC, ${signalCol} ASC LIMIT $6`;
  const result=await withDeadline(signal=>query(sql,[scope.tenantId,scope.vcppsId,new Date(s),new Date(e),signals,maxRows+1],{readOnly:true,statementTimeoutMs:timeoutMs,signal}),timeoutMs,'TIMESCALE_QUERY_TIMEOUT');
  if(!Array.isArray(result?.rows)||result.rows.length>maxRows+1)fail('TIMESCALE_UNBOUNDED_RESULT');
  const truncated=result.rows.length>maxRows;
  const rows=result.rows.slice(0,maxRows).map(r=>{
   if(!allowed.has(r.signal_id)||!signals.includes(r.signal_id)||!Number.isFinite(Date.parse(r.observed_at))||
    Date.parse(r.observed_at)<s||Date.parse(r.observed_at)>=e||
    typeof r.observed_value!=='number'||!Number.isFinite(r.observed_value)||
    typeof r.unit!=='string'||r.unit.length>24||typeof r.quality!=='string'||r.quality.length>32)fail('TIMESCALE_UNTRUSTED_ROW');
   return {observedAt:new Date(r.observed_at).toISOString(),signalId:r.signal_id,value:r.observed_value,unit:r.unit,quality:r.quality};
  });
  return {schema:'taaib.cp122.wp07.telemetry-window/1',scope,source:'TRUSTED_TIMESCALE_READONLY',start:new Date(s).toISOString(),end:new Date(e).toISOString(),rows,
   truncated,complete:!truncated,synthetic:false,committedEvidence:false,unitsQualified:rows.every(r=>r.quality==='GOOD')};
 }
 return Object.freeze({read});
}
module.exports={createWindowReader};
