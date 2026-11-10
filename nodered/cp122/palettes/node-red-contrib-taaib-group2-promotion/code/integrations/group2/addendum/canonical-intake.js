'use strict';

// CP01: purely read-only intake. No writes to Vue, flow context, AAS or persistence.
const crypto = require('node:crypto');

const SCHEMA = 'taaib.smart-manufacturing.addendum2-draft/1.0';
const REGISTRY = Object.freeze({
  README: { identity: ['Section','Item'], group: 'reference' },
  Support_Structure: { identity: ['Machine_ID','SKU_ID','Process_Area_ID'], group: 'assets' },
  SKU_Routes: { identity: ['SKU_ID'], group: 'routing' },
  PLC_NoCode_Logic: { identity: ['Rule_ID'], group: 'rules' },
  Process_Area_Rule_Packs: { identity: ['Rule_Pack_ID'], group: 'rules' },
  Machine_AMBP_Profiles: { identity: ['Machine_ID'], group: 'ambp' },
  Sensor_BP_Bindings: { identity: ['Full_Sensor_Tag'], group: 'bp' },
  Actuator_BP_Bindings: { identity: ['Full_Actuator_Tag'], group: 'bp' },
  Sensor_Library: { identity: ['Sensor_Library_Code'], group: 'reference' },
  Actuator_Library: { identity: ['Actuator_Library_Code'], group: 'reference' },
  BP_AMBP_Library: { identity: ['Code'], group: 'reference' },
  Scenario_Test_Cases: { identity: ['Scenario_ID'], group: 'testing' },
  Data_Topic_Map: { identity: ['Object_Level','Object_ID','AAS_Path'], group: 'evidence' },
  HIL_GenAI_Questions: { identity: ['Question_ID'], group: 'evidence' },
  Validation_Checklist: { identity: ['Checklist_ID'], group: 'testing' },
  Coverage_Summary: { identity: ['Object_Type'], group: 'testing' }
});
const REQUIRED_FOR_FULL = Object.keys(REGISTRY);
const MAX_BUFFER_BYTES = 35 * 1024 * 1024;
const MAX_ROWS_PER_SHEET = 200000;
const MAX_SHEETS = 64;
const MAX_CELL_STRING = 1_000_000;

function fail(code, message, details = {}) {
  const e = new Error(message); e.code = code; e.details = details; throw e;
}
function sortedStringify(value) {
  if (Array.isArray(value)) return `[${value.map(sortedStringify).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(k=>`${JSON.stringify(k)}:${sortedStringify(value[k])}`).join(',')}}`;
  return JSON.stringify(value === undefined ? null : value);
}
function sha(value) { return crypto.createHash('sha256').update(Buffer.isBuffer(value) || typeof value==='string' ? value : sortedStringify(value)).digest('hex'); }
function trim(v) { return String(v == null ? '' : v).trim(); }
function list(v) { return trim(v).split('|').map(x=>x.trim()).filter(Boolean); }
function diagnostic(severity, code, sheet, row, message, context={}) {
  return {severity, code, sheet, row, message, ...context};
}
function resolveSelection(available, opts={}) {
  if (!Array.isArray(available)) fail('INVALID_SHEET_LIST','Available sheets must be an array');
  if (available.length > MAX_SHEETS) fail('TOO_MANY_SHEETS','Workbook has too many worksheets');
  if (new Set(available).size !== available.length) fail('DUPLICATE_SHEET','Duplicate worksheet names');
  const requested=opts.selectedSheets === undefined || opts.selectedSheets === null ? available.filter(x=>REGISTRY[x]) : opts.selectedSheets;
  if (!Array.isArray(requested) || !requested.length) fail('EMPTY_SELECTION','Select one or more worksheets to stage');
  if (new Set(requested).size !== requested.length) fail('DUPLICATE_SELECTION','Duplicate worksheet selection');
  for (const s of requested) {
    if (!REGISTRY[s]) fail('UNKNOWN_SHEET',`Unsupported Addendum worksheet: ${s}`);
    if (!available.includes(s)) fail('MISSING_SELECTED_SHEET',`Selected worksheet absent: ${s}`);
  }
  return requested;
}
function normalizeRow(row, sheet, rowNum) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) fail('INVALID_ROW',`Invalid row in ${sheet}:${rowNum}`);
  const clean = Object.create(null);
  for (const [key, value] of Object.entries(row)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') fail('FORBIDDEN_FIELD',`Unsafe key in ${sheet}:${rowNum}`);
    if (value !== null && typeof value === 'object') fail('COMPLEX_CELL',`Nested cell value in ${sheet}:${rowNum}`);
    if (typeof value === 'string' && value.length > MAX_CELL_STRING) fail('OVERSIZE_CELL',`Cell too large in ${sheet}:${rowNum}`);
    if (typeof value === 'number' && !Number.isFinite(value)) fail('INVALID_NUMBER',`Non-finite cell in ${sheet}:${rowNum}`);
    clean[key] = value === undefined || value === null ? '' : value;
  }
  return clean;
}
function makeRecord(sheet, row, index, source) {
  const cleaned=normalizeRow(row,sheet,index+2);
  const fields=REGISTRY[sheet].identity;
  const missing=fields.filter(f=>!trim(cleaned[f]));
  const identity=fields.map(f=>trim(cleaned[f])).join('\u001f');
  return {id:identity, fields:cleaned, provenance:{source, worksheet:sheet, row:index+2}, missingIdentity:missing};
}
function collectRecords(rows, sheet, source, diags) {
  if (!Array.isArray(rows)) fail('INVALID_SHEET',`Worksheet ${sheet} must contain an array of rows`);
  if (rows.length>MAX_ROWS_PER_SHEET) fail('TOO_MANY_ROWS',`Worksheet ${sheet} exceeds row safety limit`);
  const seen=new Map();const records=[];
  for (let i=0;i<rows.length;i++) {
    const rec=makeRecord(sheet,rows[i],i,source);
    if (Object.values(rec.fields).every(v=>trim(v)==='')) continue;
    if (rec.missingIdentity.length) diags.push(diagnostic('error','IDENTITY_MISSING',sheet,i+2,`Missing identity: ${rec.missingIdentity.join(', ')}`));
    if (!rec.missingIdentity.length && seen.has(rec.id)) diags.push(diagnostic('error','IDENTITY_DUPLICATE',sheet,i+2,`Duplicate identity also found on row ${seen.get(rec.id)}`,{identity:rec.id}));
    else if (!rec.missingIdentity.length) seen.set(rec.id,i+2);
    records.push(rec);
  }
  return records;
}
function crossCheck(sheets, diagnostics) {
  const support=sheets.Support_Structure || [];
  const machineMap=new Map();
  const processSet=new Set();
  const skuSet=new Set();
  const plcSet=new Set();
  const supports=[];
  for (const r of support) {
    const f=r.fields, mid=trim(f.Machine_ID), pa=trim(f.Process_Area_ID);
    if (pa) processSet.add(pa);
    if (trim(f.PLC_ID)) plcSet.add(trim(f.PLC_ID));
    list(f.SKU_ID).forEach(x=>skuSet.add(x));
    if (!mid) continue;
    let m=machineMap.get(mid);
    const stable={pa, plc:trim(f.PLC_ID), name:trim(f.Machine_Name)};
    if (m) {
      for (const [field,value] of Object.entries(stable)) {
        if (m[field] && value && m[field]!==value)
          diagnostics.push(diagnostic('error','MACHINE_IDENTITY_COLLISION','Support_Structure',r.provenance.row,`Conflicting ${field} for ${mid}`,{machine:mid,firstRow:m.firstRow}));
      }
      list(f.SKU_ID).forEach(x=>m.skus.add(x));
      m.rows.push(r.provenance.row);
    } else {
      m={id:mid,...stable,skus:new Set(list(f.SKU_ID)),rows:[r.provenance.row],firstRow:r.provenance.row};
      machineMap.set(mid,m);
    }
    supports.push({machine:mid,sku:list(f.SKU_ID),processArea:pa,plc:stable.plc,row:r.provenance.row});
  }
  for (const sheet of ['Sensor_BP_Bindings','Actuator_BP_Bindings','Machine_AMBP_Profiles']) {
    for (const r of sheets[sheet]||[]) {
      const f=r.fields,mid=trim(f.Machine_ID);
      if (support.length && mid && !machineMap.has(mid))
        diagnostics.push(diagnostic('error','UNKNOWN_MACHINE',sheet,r.provenance.row,`Machine ${mid} is not in selected Support_Structure`,{machine:mid}));
      if (support.length && mid && machineMap.has(mid) && trim(f.Process_Area_ID) && machineMap.get(mid).pa!==trim(f.Process_Area_ID))
        diagnostics.push(diagnostic('error','PROCESS_MISMATCH',sheet,r.provenance.row,`Process area disagrees for ${mid}`,{machine:mid}));
    }
  }
  const sensors=new Set((sheets.Sensor_BP_Bindings||[]).map(r=>trim(r.fields.Full_Sensor_Tag)));
  const actuators=new Set((sheets.Actuator_BP_Bindings||[]).map(r=>trim(r.fields.Full_Actuator_Tag)));
  const rules=[];
  for (const r of sheets.PLC_NoCode_Logic||[]) {
    const f=r.fields, srefs=list(f.Trigger_Sensor_Tags), hasNarrative=!!trim(f.Trigger_Condition)||!!trim(f.THEN_Actuator_Commands)||!!trim(f.ELSE_Hold_Stop_Logic);
    if (hasNarrative) diagnostics.push(diagnostic('review','RULE_SEMANTIC_REVIEW','PLC_NoCode_Logic',r.provenance.row,'Narrative conditions/commands must be compiled and validated before activation; no guessed PLC instructions are generated.',{ruleId:trim(f.Rule_ID)}));
    for (const tag of srefs) if (sensors.size && !sensors.has(tag)) diagnostics.push(diagnostic('warning','UNRESOLVED_RULE_SENSOR','PLC_NoCode_Logic',r.provenance.row,`Rule ${trim(f.Rule_ID)} references ${tag} absent from selected sensor bindings`,{ruleId:trim(f.Rule_ID),tag}));
    rules.push({id:trim(f.Rule_ID),plc:trim(f.PLC_ID),processAreas:list(f.Controlled_Process_Areas),skus:list(f.Active_SKUs),sensorTags:srefs,rawCondition:trim(f.Trigger_Condition),rawThen:trim(f.THEN_Actuator_Commands),rawElse:trim(f.ELSE_Hold_Stop_Logic),status:'requires-semantic-translation',provenance:r.provenance});
  }
  return {assets:{uniqueMachines:machineMap.size,processAreas:processSet.size,skus:skuSet.size,plcs:plcSet.size,machineRegistry:[...machineMap.values()].map(m=>({...m,skus:[...m.skus]}))},relations:{supportRows:supports,rules},knownSensorTags:sensors.size,knownActuatorTags:actuators.size};
}
function stageRows({worksheets,availableSheets,selectedSheets,source='upload',format='json',workbookFingerprint}={}) {
  if (!worksheets || typeof worksheets!=='object' || Array.isArray(worksheets)) fail('INVALID_DOCUMENT','Expected worksheets dictionary');
  const available=availableSheets || Object.keys(worksheets);
  const selected=resolveSelection(available,{selectedSheets});
  const diagnostics=[];const sheets={};const counts={};
  for (const name of selected) {
    sheets[name]=collectRecords(worksheets[name],name,source,diagnostics);
    counts[name]=sheets[name].length;
  }
  if (!selected.includes('Support_Structure')) diagnostics.push(diagnostic('info','EXTERNAL_ASSET_BINDING_REQUIRED',null,null,'Selected worksheets must reconcile with the authoritative as-built scaffold before commit.'));
  const graph=crossCheck(sheets,diagnostics);
  const summary={rows:counts,selectedSheets:selected,uniqueMachines:graph.assets.uniqueMachines,errors:diagnostics.filter(d=>d.severity==='error').length,warnings:diagnostics.filter(d=>d.severity==='warning').length,semanticReviews:diagnostics.filter(d=>d.severity==='review').length};
  const result={schemaVersion:SCHEMA,status:'staged-only',format,source,selectedSheets:selected,counts,worksheets:sheets,graph,diagnostics,summary,provenance:{workbookFingerprint:workbookFingerprint||null}};
  result.draftHash=sha({schemaVersion:SCHEMA,selected,counts,sheets,graph,source});
  return result;
}
function parseXlsxBuffer(buffer,opts={}) {
  if (!Buffer.isBuffer(buffer)) fail('INVALID_BUFFER','XLSX input must be a Buffer');
  if (buffer.length>MAX_BUFFER_BYTES) fail('FILE_TOO_LARGE','XLSX file exceeds the limit');
  let XLSX;
  try { XLSX=require('xlsx'); } catch { fail('MISSING_XLSX_LIBRARY','Install/use Marek\'s existing xlsx dependency'); }
  let wb;
  try { wb=XLSX.read(Buffer.from(buffer),{type:'buffer',dense:true,cellDates:false,bookVBA:false,cellFormula:true}); }
  catch (e) { fail('INVALID_XLSX','Cannot read XLSX workbook',{cause:String(e.message||e)}); }
  const selected=resolveSelection(wb.SheetNames,opts);
  const rows={};
  for (const name of selected) {
    rows[name]=XLSX.utils.sheet_to_json(wb.Sheets[name],{defval:'',raw:true});
  }
  const result=stageRows({worksheets:rows,availableSheets:wb.SheetNames,selectedSheets:selected,source:opts.source||'upload',format:'xlsx',workbookFingerprint:sha(buffer)});
  result.availableSheets=[...wb.SheetNames];
  return result;
}
function parseJson(input,opts={}) {
  let obj;
  try {obj=typeof input==='string'?JSON.parse(input):input;} catch {fail('INVALID_JSON','Invalid JSON document');}
  if (!obj || typeof obj!=='object' || Array.isArray(obj)) fail('INVALID_JSON_DOCUMENT','Expected JSON object');
  const sourceSheets = obj.worksheets || obj.sheets || obj;
  if (obj.schemaVersion && obj.schemaVersion !== SCHEMA && obj.schemaVersion !== 'taaib.smart-manufacturing-seed/1.0')
    fail('UNSUPPORTED_JSON_SCHEMA', `Unsupported JSON schema: ${obj.schemaVersion}`);
  const sheets = obj.schemaVersion === SCHEMA
    ? Object.fromEntries(Object.entries(sourceSheets).map(([name,rows]) => [name, Array.isArray(rows) ? rows.map(r => r.fields || r) : rows]))
    : sourceSheets;
  if (!sheets || typeof sheets!=='object' || Array.isArray(sheets)) fail('INVALID_JSON_DOCUMENT','Missing worksheets dictionary');
  return stageRows({worksheets:sheets,selectedSheets:opts.selectedSheets,source:opts.source||'json-upload',format:'json',workbookFingerprint:sha(obj)});
}
module.exports={SCHEMA,REGISTRY,REQUIRED_FOR_FULL,parseXlsxBuffer,parseJson,stageRows,resolveSelection,sha,list};
