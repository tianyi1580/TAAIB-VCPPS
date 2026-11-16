'use strict';
const {list}=require('./canonical-intake');
const {validateSnapshot}=require('./cp02-reconcile');
function t(v){return String(v==null?'':v).trim();}
function codesOf(records,field){return new Set((records||[]).map(r=>t(r.fields[field])).filter(Boolean));}
function makeDependencies(draft,{asBuilt=null,expectedContext={}}={}){
 if(!draft||draft.status!=='staged-only')throw Object.assign(new Error('Staged draft required'),{code:'INVALID_DRAFT'});
 const has=s=>Object.hasOwn(draft.worksheets,s),s=draft.worksheets,diagnostics=[],edges=[],missing=[],deferred=[];
 const snap=asBuilt?validateSnapshot(asBuilt,expectedContext):null;
 if(snap&&!snap.valid)diagnostics.push(...snap.diagnostics);
 const machine=new Set(draft.graph.assets.machineRegistry.map(m=>m.id));
 const area=new Set([...draft.graph.assets.machineRegistry.map(m=>m.pa),...(s.Process_Area_Rule_Packs||[]).map(r=>r.fields.Process_Area_ID)].map(t).filter(Boolean));
 const plc=new Set([...draft.graph.assets.machineRegistry.map(m=>m.plc),...(s.PLC_NoCode_Logic||[]).map(r=>r.fields.PLC_ID)].map(t).filter(Boolean));
 const sku=new Set([...(s.SKU_Routes||[]).map(r=>r.fields.SKU_ID),...draft.graph.assets.machineRegistry.flatMap(m=>m.skus)].map(t).filter(Boolean));
 const sensor=codesOf(s.Sensor_BP_Bindings,'Full_Sensor_Tag');
 const actuator=codesOf(s.Actuator_BP_Bindings,'Full_Actuator_Tag');
 const bp=new Set([...codesOf(s.Sensor_BP_Bindings,'Sensor_BP_Code'),...codesOf(s.Actuator_BP_Bindings,'Actuator_BP_Code'),...codesOf(s.BP_AMBP_Library,'Code')]);
 const ambp=new Set([...codesOf(s.Machine_AMBP_Profiles,'AMBP_Code'),...codesOf(s.BP_AMBP_Library,'Code')]);
 const sets={machines:machine,processAreas:area,plcs:plc,skus:sku,sensors:sensor,actuators:actuator,bp,ambp};
 const snapTo={machines:'machines',processAreas:'processAreas',plcs:'plcs',skus:'skus',sensors:'sensors',actuators:'actuators'};
 const referenceTokens=(value,kind)=>list(value).flatMap(token=>{
   // Explicit bounded PLC or process-area ranges are unambiguous only when prefixes and fixed-width numeric suffixes match.
   const m=kind==='plcs'||kind==='processAreas'?token.match(/^([A-Za-z]+)(\d+)-([A-Za-z]+)(\d+)$/):null;
   if(m&&m[1]===m[3]&&m[2].length===m[4].length&&Number(m[4])>=Number(m[2])&&Number(m[4])-Number(m[2])<=100)
     return Array.from({length:Number(m[4])-Number(m[2])+1},(_,i)=>m[1]+String(Number(m[2])+i).padStart(m[2].length,'0'));
   return [token];
 });
 const dep=(r,target,kind,sourceSheet,sourceField,critical=true)=>{
   const ref=t(target);if(!ref||ref==='...'||ref==='…')return;
   if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(ref)){
     diagnostics.push({severity:'review',code:'NARRATIVE_REFERENCE_NOT_ID',sheet:sourceSheet,row:r.provenance.row,field:sourceField,message:`Descriptive reference cannot be treated as ${kind} ID: ${ref.slice(0,120)}`});return;
   }
   const edge={from:{worksheet:sourceSheet,row:r.provenance.row,identity:r.id,field:sourceField},to:{kind,id:ref},critical};edges.push(edge);
   if(sets[kind]?.has(ref))return;
   if(snap?.valid && snapTo[kind] && snap.indexes[snapTo[kind]].has(ref))return;
   const present={machines:has('Support_Structure'),processAreas:has('Support_Structure')||has('Process_Area_Rule_Packs'),plcs:has('Support_Structure')||has('PLC_NoCode_Logic'),skus:has('SKU_Routes'),sensors:has('Sensor_BP_Bindings'),actuators:has('Actuator_BP_Bindings'),bp:has('Sensor_BP_Bindings')||has('Actuator_BP_Bindings'),ambp:has('Machine_AMBP_Profiles')||has('BP_AMBP_Library')}[kind];
   if(!present&&!snap?.valid){deferred.push(edge);diagnostics.push({severity:'review',code:'DEPENDENCY_NEEDS_EXTERNAL_SCOPE',message:`${ref} needs external ${kind} reconciliation`,...edge.from});}
   else {missing.push(edge);diagnostics.push({severity:critical?'error':'review',code:'REFERENCE_UNRESOLVED',message:`${sourceField} references missing ${kind}: ${ref}`,...edge.from,ref,kind});}
 };
 for(const [sheet,records]of Object.entries(s))for(const r of records){
   const f=r.fields;
   if(sheet==='Support_Structure'){
     for(const k of list(f.Sensor_IDs))dep(r,`${f.Machine_ID}.${k}`,'sensors',sheet,'Sensor_IDs',false);
     for(const k of list(f.Actuator_IDs))dep(r,`${f.Machine_ID}.${k}`,'actuators',sheet,'Actuator_IDs',false);
     for(const k of list(f.Primary_NoCode_Rule_IDs)) {if(!codesOf(s.PLC_NoCode_Logic,'Rule_ID').has(k)&&has('PLC_NoCode_Logic'))diagnostics.push({severity:'review',code:'RULE_SUPPORT_COVERAGE',message:`Support row mentions rule ${k} not present`,sheet,row:r.provenance.row});}
     for(const k of list(f.Required_BP_Codes))dep(r,k,'bp',sheet,'Required_BP_Codes',false);
     if(t(f.Required_AMBP_Code))dep(r,f.Required_AMBP_Code,'ambp',sheet,'Required_AMBP_Code',false);
   }
   if(sheet==='PLC_NoCode_Logic'){
     for(const k of referenceTokens(f.Controlled_Process_Areas,'processAreas'))dep(r,k,'processAreas',sheet,'Controlled_Process_Areas');
     for(const k of list(f.Active_SKUs))dep(r,k,'skus',sheet,'Active_SKUs',false);
     for(const k of list(f.Trigger_Sensor_Tags))dep(r,k,'sensors',sheet,'Trigger_Sensor_Tags');
     if(t(f.PLC_ID))dep(r,f.PLC_ID,'plcs',sheet,'PLC_ID');
   }
   if(sheet==='Sensor_BP_Bindings'||sheet==='Actuator_BP_Bindings'||sheet==='Machine_AMBP_Profiles'){
     if(t(f.Machine_ID))dep(r,f.Machine_ID,'machines',sheet,'Machine_ID');
     if(t(f.Process_Area_ID))dep(r,f.Process_Area_ID,'processAreas',sheet,'Process_Area_ID');
     if(t(f.PLC_ID))dep(r,f.PLC_ID,'plcs',sheet,'PLC_ID',false);
   }
   if(sheet==='Actuator_BP_Bindings'&&t(f.Feedback_Sensor_Tag))dep(r,f.Feedback_Sensor_Tag,'sensors',sheet,'Feedback_Sensor_Tag',false);
   if(sheet==='SKU_Routes'){
     for(const k of list(f.Producing_Machines_or_Data_Sources))dep(r,k,'machines',sheet,'Producing_Machines_or_Data_Sources',false);
     for(const k of referenceTokens(f.Primary_PLCs,'plcs'))dep(r,k,'plcs',sheet,'Primary_PLCs',false);
     for(const k of list(f.Required_Sensor_BPs))dep(r,k,'bp',sheet,'Required_Sensor_BPs',false);
     for(const k of list(f.Required_Actuator_BPs))dep(r,k,'bp',sheet,'Required_Actuator_BPs',false);
     for(const k of list(f.Required_AMBPs))dep(r,k,'ambp',sheet,'Required_AMBPs',false);
   }
   if(sheet==='Data_Topic_Map'){
     if(t(f.Machine_ID))dep(r,f.Machine_ID,'machines',sheet,'Machine_ID',false);
   }
 }
 // Alert on truly cross-process PLC dependencies rather than assuming one PLC per area.
 const cross=[];
 for(const r of s.PLC_NoCode_Logic||[]){const f=r.fields,src=t(f.PLC_ID),areas=list(f.Controlled_Process_Areas);
   for(const id of areas){const owner= draft.graph.assets.machineRegistry.filter(m=>m.pa===id).map(m=>m.plc);
     if(owner.length&&owner.some(p=>p!==src))cross.push({ruleId:t(f.Rule_ID),sourcePLC:src,processArea:id,owners:[...new Set(owner)],row:r.provenance.row});
   }
 }
 return {status:'analysis-only',edges,missing,deferred,crossPLCOrArea:cross,diagnostics,summary:{edges:edges.length,missing:missing.length,deferred:deferred.length,crossPLCOrArea:cross.length,errors:diagnostics.filter(d=>d.severity==='error').length}};
}
module.exports={makeDependencies};
