'use strict';
/**
 * Host-side canonical Addendum 2 field patch, preserving every untouched worksheet
 * and every pre-existing Smart Manufacturing field. This adapter does not claim
 * to implement a live Mongo driver; the host MUST supply an atomic CAS writer.
 */
const {sha,SCHEMA}=require('../canonical-intake');
const fail=(code,message)=>Object.assign(new Error(message),{code});
const deep=value=>JSON.parse(JSON.stringify(value));
const byId=rows=>new Map((rows||[]).map(x=>[x.id,x]));
function patchCanonical(current,incoming,{selectedSheets,mergeMode,approvedDeletions=[]}={}){
  if(current?.status!=='staged-only'||incoming?.status!=='staged-only')throw fail('INVALID_CANONICAL','Both current and incoming configurations must be staged canonical drafts');
  if(!Array.isArray(selectedSheets)||!selectedSheets.length)throw fail('EMPTY_SELECTION','Select worksheets to commit');
  if(!['merge','replace-selected','add-only'].includes(mergeMode))throw fail('INVALID_MERGE_MODE','Unsupported merge strategy');
  const result=deep(current),allowedDelete=new Set(approvedDeletions.map(x=>`${x.sheet}\u0000${x.identity}`));
  const auditDiff=[];
  for(const sheet of selectedSheets){
    const before=byId(result.worksheets[sheet]);const fresh=byId(incoming.worksheets[sheet]);
    if(!Array.isArray(incoming.worksheets[sheet]))throw fail('SHEET_NOT_SELECTED',`Missing imported sheet ${sheet}`);
    if(fresh.size!==incoming.worksheets[sheet].length)throw fail('DUPLICATE_ID','Imported worksheet has duplicate identities');
    const next=new Map(before);
    for(const [id,record] of fresh){
      const previous=before.get(id);
      if(previous&&mergeMode==='add-only'&&sha(previous.fields)!==sha(record.fields))throw fail('ADD_ONLY_CONFLICT','Add-only import may not update existing entities');
      next.set(id,deep(record));
      if(!previous||sha(previous.fields)!==sha(record.fields))auditDiff.push({sheet,identity:id,op:previous?'update':'add'});
    }
    if(mergeMode==='replace-selected'){
      for(const [id] of before)if(!fresh.has(id)){
        if(!allowedDelete.has(`${sheet}\u0000${id}`))throw fail('DELETE_NOT_APPROVED',`Deletion of ${sheet} ${id} needs trusted explicit approval`);
        next.delete(id);auditDiff.push({sheet,identity:id,op:'delete'});
      }
    }
    result.worksheets[sheet]=[...next.values()];
    result.counts[sheet]=result.worksheets[sheet].length;
  }
  result.selectedSheets=[...new Set([...(current.selectedSheets||[]),...selectedSheets])];
  result.draftHash=sha({schemaVersion:SCHEMA,worksheets:result.worksheets,selectedSheets:result.selectedSheets});
  result.status='staged-only';
  return{draft:result,auditDiff};
}
function createAtomicCommitAdapter({getCurrentDocument,compareAndSwapDocument,buildAuditId,now=()=>new Date().toISOString()}={}){
  for(const [k,v]of Object.entries({getCurrentDocument,compareAndSwapDocument,buildAuditId}))if(typeof v!=='function')throw fail('ATOMIC_HOOK_REQUIRED',`Trusted host hook ${k} required`);
  return async payload=>{
    const actor=payload?.actor;
    if(!actor?.tenantId||!actor?.vcppsId||!actor?.userId)throw fail('SCOPE_REQUIRED','Verified actor required');
    const existing=await getCurrentDocument(actor);
    if(!existing||existing.tenantId!==actor.tenantId||existing.vcppsId!==actor.vcppsId||!existing.revision)throw fail('DOCUMENT_SCOPE_MISMATCH','Host returned unversioned or wrong-scope document');
    if(existing.scaffoldRevision!==payload.expectedScaffoldRevision)throw fail('SCAFFOLD_STALE','As-built scaffold revision changed');
    const current=existing.data?.smartManufacturingAddendum2;
    if(current?.status!=='staged-only'||current.draftHash!==payload.expectedBaseHash)throw fail('CONFIG_STALE','Canonical import base has changed');
    const {draft,auditDiff}=patchCanonical(current,payload.canonicalDraft,payload);
    const auditId=await buildAuditId(actor,payload.audit);
    if(typeof auditId!=='string'||!auditId.trim())throw fail('AUDIT_REQUIRED','Host must issue an auditable change ID');
    const audit={auditId,action:'ADDENDUM2_COMMIT',userId:actor.userId,scope:{tenantId:actor.tenantId,vcppsId:actor.vcppsId},sourceHash:payload.audit.sourceHash,
      fingerprint:payload.fingerprint,selectedSheets:[...payload.selectedSheets],mergeMode:payload.mergeMode,changes:auditDiff,committedAt:now(),baseRevision:existing.revision};
    // Only the existing data namespace is extended; no WIP, SKU or PLC collections are overwritten.
    const updated=deep(existing);
    updated.data={...(updated.data||{}),smartManufacturingAddendum2:draft};
    updated.data.smartManufacturingAddendum2Audit=[...(updated.data.smartManufacturingAddendum2Audit||[]).slice(-99),audit];
    const result=await compareAndSwapDocument({actor,expectedRevision:existing.revision,expectedScaffoldRevision:existing.scaffoldRevision,
      expectedBaseHash:payload.expectedBaseHash,updatedDocument:updated,audit});
    if(!result?.applied||typeof result.newRevision!=='string'||result.auditPersisted!==true)throw fail('ATOMIC_CAS_UNCONFIRMED','Host must prove durable versioned compare-and-swap with embedded audit');
    return{committed:true,newVersion:result.newRevision,auditId};
  };
}
module.exports={patchCanonical,createAtomicCommitAdapter};
