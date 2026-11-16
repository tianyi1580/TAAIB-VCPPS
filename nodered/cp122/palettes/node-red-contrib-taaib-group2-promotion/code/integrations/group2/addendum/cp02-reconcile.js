'use strict';
// CP02: read-only reconciliation of Addendum records to a trusted as-built snapshot.
// A workbook is NEVER itself an authoritative AAS/Mongo scaffold.
const {sha,list}=require('./canonical-intake');
const ID=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const ENTITY={Support_Structure:'machines',Sensor_BP_Bindings:'sensors',Actuator_BP_Bindings:'actuators',Machine_AMBP_Profiles:'machines',PLC_NoCode_Logic:'plcs',SKU_Routes:'skus',Process_Area_Rule_Packs:'processAreas'};
const KEY={Support_Structure:'Machine_ID',Sensor_BP_Bindings:'Full_Sensor_Tag',Actuator_BP_Bindings:'Full_Actuator_Tag',Machine_AMBP_Profiles:'Machine_ID',PLC_NoCode_Logic:'PLC_ID',SKU_Routes:'SKU_ID',Process_Area_Rule_Packs:'Process_Area_ID'};
function clean(v){return String(v==null?'':v).trim();}
function err(code,message,at={}){return {severity:'error',code,message,...at};}
function validateSnapshot(snapshot,expected={}){
 const errors=[];
 if(!snapshot||typeof snapshot!=='object'||Array.isArray(snapshot))return {valid:false,diagnostics:[err('SCAFFOLD_REQUIRED','Trusted as-built snapshot is required before commit')],indexes:null};
 for(const k of ['tenantId','vcppsId','revision']){
   if(!clean(snapshot[k]))errors.push(err('SCAFFOLD_SCOPE_MISSING',`Missing authoritative scaffold ${k}`,{field:k}));
   if(expected[k]!==undefined&&clean(expected[k])!==clean(snapshot[k]))errors.push(err('SCAFFOLD_SCOPE_MISMATCH',`${k} differs from required host context`,{field:k}));
 }
 const indexes={};
 for(const k of ['machines','sensors','actuators','plcs','processAreas','skus']){
   const items=snapshot[k];const map=new Map();indexes[k]=map;
   if(!Array.isArray(items)){errors.push(err('SCAFFOLD_COLLECTION_MISSING',`Scaffold ${k} must be a complete array`,{entity:k}));continue;}
   if(items.length>100000)errors.push(err('SCAFFOLD_SIZE_LIMIT',`${k} collection exceeds safe limit`,{entity:k}));
   for(const item of items.slice(0,100001)){
     const id=clean(item?.id);
     if(!ID.test(id)||['constructor','prototype','__proto__'].includes(id)){errors.push(err('SCAFFOLD_BAD_ID',`Invalid ${k} identifier`,{entity:k,id}));continue;}
     if(map.has(id))errors.push(err('SCAFFOLD_DUPLICATE',`Duplicate ${k} identifier: ${id}`,{entity:k,id}));
     else map.set(id,item);
   }
 }
 // Assert anchored relationships; unknown host-specific enrichment is left unchanged.
 for(const kind of ['sensors','actuators'])for(const [id,item]of indexes[kind]){
   if(clean(item.machineId)&&!indexes.machines.has(clean(item.machineId)))errors.push(err('SCAFFOLD_DANGLING_ASSET',`${kind} ${id} has unknown machine`,{entity:kind,id}));
 }
 for(const [id,item]of indexes.machines){if(clean(item.processAreaId)&&!indexes.processAreas.has(clean(item.processAreaId)))errors.push(err('SCAFFOLD_DANGLING_AREA',`Machine ${id} has unknown process area`,{entity:'machines',id}));}
 return {valid:errors.length===0,diagnostics:errors,indexes};
}
function reconcile(draft,snapshot,{expectedContext={},aliases={}}={}){
 if(!draft||draft.status!=='staged-only')throw Object.assign(new Error('Canonical staged draft required'),{code:'INVALID_DRAFT'});
 const check=validateSnapshot(snapshot,expectedContext),diagnostics=[...check.diagnostics],bindings=[],unresolved=[];
 // Aliases are explicit, entity-scoped, and never inferred from display labels.
 for(const [kind,mapping]of Object.entries(aliases)){
   if(!['machines','sensors','actuators','plcs','processAreas','skus'].includes(kind)||!mapping||typeof mapping!=='object'||Array.isArray(mapping)){
     diagnostics.push(err('ALIAS_SCOPE_INVALID','Aliases must be entity-scoped dictionaries',{entity:kind}));continue;
   }
   for(const [from,to]of Object.entries(mapping))if(!ID.test(from)||!ID.test(clean(to))||['__proto__','constructor','prototype'].includes(from))diagnostics.push(err('ALIAS_ID_INVALID','Alias contains unsafe identifier',{entity:kind,id:from}));
 }
 if(!check.valid)return {ready:false,bindings,unresolved,diagnostics,scaffoldRevision:snapshot?.revision||null,summary:{checked:0,matched:0,unresolved:0},fingerprint:null};
 for(const [sheet,records]of Object.entries(draft.worksheets)){
   const kind=ENTITY[sheet],field=KEY[sheet];if(!kind)continue;
   for(const rec of records){
     const sourceId=clean(rec.fields[field]);if(!sourceId)continue;
     const mappedId=Object.hasOwn(aliases[kind]||{},sourceId)?clean(aliases[kind][sourceId]):sourceId;
     const asset=check.indexes[kind].get(mappedId);
     const details={sheet,row:rec.provenance.row,kind,sourceId,targetId:mappedId};
     if(!asset){
       const diag=err('ASBUILT_OBJECT_NOT_FOUND',`${kind} ${sourceId} absent from authoritative as-built scaffold`,details);
       diagnostics.push(diag);unresolved.push(details);continue;
     }
     const workbookMachine=clean(rec.fields.Machine_ID),workbookArea=clean(rec.fields.Process_Area_ID),workbookPlc=clean(rec.fields.PLC_ID);
     const hostMachine=clean(asset.machineId),hostArea=clean(asset.processAreaId),hostPlc=clean(asset.plcId);
     // This catches unsafe ID remaps that change owning machine/area/PLC.
     if(workbookMachine && hostMachine && workbookMachine!==hostMachine && clean((aliases.machines||{})[workbookMachine])!==hostMachine)diagnostics.push(err('ASBUILT_MACHINE_OWNER_MISMATCH','Asset machine owner differs from workbook',details));
     if(workbookArea && hostArea && workbookArea!==hostArea && clean((aliases.processAreas||{})[workbookArea])!==hostArea)diagnostics.push(err('ASBUILT_AREA_MISMATCH','Process area differs from workbook',details));
     if(workbookPlc && hostPlc && workbookPlc!==hostPlc && clean((aliases.plcs||{})[workbookPlc])!==hostPlc)diagnostics.push(err('ASBUILT_PLC_OWNER_MISMATCH','PLC owner differs from workbook',details));
     bindings.push({...details,asBuiltRevision:clean(snapshot.revision)});
   }
 }
 const unique=new Set(bindings.map(b=>`${b.kind}\u0000${b.sourceId}\u0000${b.targetId}`));
 const ready=!diagnostics.some(x=>x.severity==='error');
 return {ready,bindings,unresolved,diagnostics,scaffoldRevision:clean(snapshot.revision),scope:{tenantId:clean(snapshot.tenantId),vcppsId:clean(snapshot.vcppsId)},summary:{checked:bindings.length+unresolved.length,matched:bindings.length,uniqueBindings:unique.size,unresolved:unresolved.length},fingerprint:sha({draft:draft.draftHash,revision:snapshot.revision,bindings,aliases})};
}
module.exports={validateSnapshot,reconcile,ENTITY,KEY};
