'use strict';
/** CP12.2 WP04: explicit, authorization-checked read-only U1–U5 source adapter.
 * Safe for host adapter use. Not an API for arbitrary clients. Does not make
 * production writes, compute plant values, or assert plant source trust itself.
 */
const {validateView,validateManifest,allowed}=require('./operator-projections-v2');
const {createGateway}=require('./operator-gateway');
const {inspect}=require('./industrial-evidence-integrity');
const VIEWS=Object.freeze(['u1','u2','u3','u4','u5']);
const VALID_SECTION=Object.fromEntries(VIEWS.map(v=>[v,new Set(Object.keys(allowed[v]))]));
const CANON=/^[a-zA-Z0-9_.:-]{1,128}$/;
const MAX_SOURCES=32,MAX_ROWS=700,MAX_BYTE=1024*1024;
const REQUIRED_PROOF=['sourceRef','aasRevision','configHash','commitId','epoch','sequence','tenantId','vcppsId','observedAt'];
function fail(code,message){const e=new Error(message);e.code=code;throw e;}
function copy(x){return JSON.parse(JSON.stringify(x));}
function checkIdentity(x,expected,label){
 for(const k of ['tenantId','vcppsId','aasRevision','configHash','commitId','epoch','sequence']){
  if(x?.[k]!==expected[k])fail('WP04_REVISION',`${label}: inconsistent ${k}`);
 }
}
function ensureSource(source,scope,meta,verifyAttestation){
 if(!source||typeof source!=='object'||Array.isArray(source))fail('WP04_SOURCE','Invalid source document');
 for(const k of REQUIRED_PROOF)if(source[k]===undefined||source[k]===null)fail('WP04_SOURCE','Source lacks '+k);
 if(!CANON.test(source.id||'')||!CANON.test(source.sourceRef))fail('WP04_SOURCE','Source identity invalid');
 checkIdentity(source,{...scope,...meta},'source '+source.id);
 const t=Date.parse(source.observedAt),base=Date.parse(meta.observedAt);
 if(!Number.isFinite(t)||!Number.isFinite(base)||Math.abs(t-base)>120000)fail('WP04_TIME','Invalid or inconsistent source observation');
 if(source.verified!==true||source.commitVerified!==true)fail('WP04_UNCOMMITTED','Unverified or uncommitted source');
 if(typeof verifyAttestation!=='function'||verifyAttestation(source,{scope,meta})!==true)
  fail('WP04_ATTESTATION','Trusted server attestation required; browser flags are not proof');
 if(!source.sections||typeof source.sections!=='object'||Array.isArray(source.sections))fail('WP04_SOURCE','No canonical source sections');
}
function checkKeys(section,row,view){
 const fields=allowed[view][section];
 if(!fields||typeof row!=='object'||row===null||Array.isArray(row))fail('WP04_ROW','Invalid canonical row');
 if(!CANON.test(row.id||''))fail('WP04_ROW','Canonical row ID invalid');
 for(const field of ['quantity','rate','capacity','used','value','baseline','candidate','delta','lower','upper']){
  if(row[field]!==undefined&&row[field]!==null&&typeof row[field]==='number'&&!Number.isFinite(row[field]))fail('WP04_FINITE','Invalid finite evidence');
 }
 if(['branches','topologyLinks','processStreams','scenarioImpacts','comparisons','risks','recommendations'].includes(section)&&!row.sourceRef)
  fail('WP04_PROVENANCE','Explicit row evidence reference required for '+section);
 if(row.sourceRef!==undefined&&(typeof row.sourceRef!=='string'||row.sourceRef.length>160))fail('WP04_PROVENANCE','Bad row source');
 const clean={};for(const f of fields)if(row[f]!==undefined)clean[f]=copy(row[f]);
 return clean;
}
/** Existing host resolves authorized model, sources, and scoped manifest independently.
 * No caller-supplied arbitrary Mongo collection, URL, SQL or filesystem path.
 * Source attestation MUST be verified against host-owned trusted evidence store.
 */
function createTrustedOperatorReader({readManifest,readBaseline,readSourceDocuments,verifyAttestation,clock=()=>Date.now()}={}){
 if([readManifest,readBaseline,readSourceDocuments,verifyAttestation].some(f=>typeof f!=='function'))
  fail('WP04_CONFIG','Four trusted host-owned read/verify hooks required');
 return async function readEvidence({scope,actor,operation,view,areaId,take=40,cursor,readOnly,noProductionWrites,includeRawTelemetry}={}){
  if(!scope||scope.tenantId!==actor?.tenantId||scope.vcppsId!==actor?.vcppsId)fail('WP04_SCOPE','Verified host context required');
  if(readOnly!==true||noProductionWrites!==true||includeRawTelemetry!==false)fail('WP04_AUTHORITY','Read-only gateway contract required');
  if(operation==='manifest'){
   return validateManifest(await readManifest({scope,actor,readOnly:true}),scope,clock());
  }
  if(!VIEWS.includes(view)||!CANON.test(areaId||''))fail('WP04_REQUEST','Bounded view and area selection required');
  if(!Number.isSafeInteger(take)||take<1||take>100||(cursor!==null&&cursor!==undefined&&!CANON.test(cursor)))fail('WP04_PAGE','Invalid paging');
  const baseline=await readBaseline({scope,actor,view,areaId,take,cursor,readOnly:true});
  const validated=validateView(view,baseline,scope,clock());
  if(validated.record.meta.source==='NONLIVE_TEST')fail('WP04_NONLIVE','Synthetic data not permitted in production operator reader');
  const meta=validated.record.meta;
  const docs=await readSourceDocuments({scope,actor,view,areaId,meta,take,cursor,readOnly:true});
  if(!Array.isArray(docs)||docs.length>MAX_SOURCES)fail('WP04_SIZE','Source list invalid');
  const seenSources=new Set(),patch={};
  for(const doc of docs){
   ensureSource(doc,scope,meta,verifyAttestation);
   if(seenSources.has(doc.id))fail('WP04_SOURCE','Duplicate source');seenSources.add(doc.id);
   if(JSON.stringify(doc).length>MAX_BYTE)fail('WP04_SIZE','Individual source oversized');
   for(const [section,rows] of Object.entries(doc.sections)){
    if(!VALID_SECTION[view].has(section)||!Array.isArray(rows)||rows.length>MAX_ROWS)fail('WP04_SECTION','Invalid bounded canonical section '+section);
    if(!patch[section])patch[section]=[];
    const known=new Set([...(validated.record.data[section]||[]),...patch[section]].map(x=>x.id));
    for(const row of rows){
     const clean=checkKeys(section,row,view);
     if(known.has(clean.id))fail('WP04_DUPLICATE','Conflicting canonical row ID: '+section+'/'+clean.id);
     known.add(clean.id);
     // Evidence source reference cannot be silently reattributed by client.
     if(clean.sourceRef&&clean.sourceRef!==doc.sourceRef)fail('WP04_PROVENANCE','Row provenance conflicts with source document');
     if(!clean.sourceRef&&['metrics','comparisons','risks','recommendations'].includes(section))clean.sourceRef=doc.sourceRef;
     patch[section].push(clean);
    }
   }
  }
  const assembled=copy(validated.record);
  for(const [section,rows] of Object.entries(patch))assembled.data[section]=[...(assembled.data[section]||[]),...rows];
  const checked=validateView(view,assembled,scope,clock());
  const integrity=inspect(view,checked.record.data);
  if(integrity.critical>0)fail('WP04_INTEGRITY','Critical operational evidence mismatch; source must be corrected');
  return checked.record;
 };
}
function createScopedOperatorGateway(options){
 const reader=createTrustedOperatorReader(options);
 return createGateway({...options,readEvidence:reader,allowSyntheticFixture:false});
}
module.exports={createTrustedOperatorReader,createScopedOperatorGateway,fail,VIEWS};
