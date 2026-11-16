'use strict';
const {sha}=require('./canonical-intake');
// Diff is *not* a mutation: the CP05 import wizard will own verified atomic commit.
function t(x){return String(x==null?'':x).trim();}
function makeReviewPlan(draft,{currentDraft=null,mergeMode='merge',expectedBaseHash=null,expectedScaffoldRevision=null,reconciliation=null,dependencies=null,semantics=null,profiles=null}={}){
 if(!draft||draft.status!=='staged-only')throw Object.assign(new Error('Staged draft required'),{code:'INVALID_DRAFT'});
 if(!['merge','replace-selected','add-only'].includes(mergeMode))throw Object.assign(new Error('Invalid merge mode'),{code:'INVALID_MERGE_MODE'});
 const resolvedRules=new Set((semantics?.rules||[]).filter(r=>r.status==='validated-ast').map(r=>r.id));
 const sourceDiagnostics=draft.diagnostics.filter(d=>!(d.code==='RULE_SEMANTIC_REVIEW'&&resolvedRules.has(d.ruleId)));
 const diagnostics=[...sourceDiagnostics,...(reconciliation?.diagnostics||[]),...(dependencies?.diagnostics||[]),...(semantics?.diagnostics||[]),...(profiles?.diagnostics||[])];
 if(currentDraft && currentDraft.status!=='staged-only')throw Object.assign(new Error('Current source must be canonical staged draft'),{code:'CURRENT_DRAFT_INVALID'});
 if(currentDraft&&expectedBaseHash!==currentDraft.draftHash)diagnostics.push({severity:'error',code:'BASE_HASH_MISMATCH',message:'Staged current configuration hash differs; optimistic version gate failed'});
 if(expectedScaffoldRevision&&t(reconciliation?.scaffoldRevision)!==t(expectedScaffoldRevision))diagnostics.push({severity:'error',code:'SCAFFOLD_REVISION_CHANGED',message:'Scaffold revision differs from expected import snapshot'});
 const changes=[],conflicts=[];
 for(const sheet of draft.selectedSheets){
   const before=new Map((currentDraft?.worksheets[sheet]||[]).filter(r=>r.id).map(r=>[r.id,r]));
   const incoming=new Map();
   for(const record of draft.worksheets[sheet]||[]){
     if(!record.id)continue;
     if(incoming.has(record.id))continue;
     incoming.set(record.id,record);
     const old=before.get(record.id);
     if(!old){changes.push({sheet,identity:record.id,op:'add',after:record.fields,provenance:record.provenance});continue;}
     if(sha(old.fields)===sha(record.fields)){
       changes.push({sheet,identity:record.id,op:'unchanged',provenance:record.provenance});continue;
     }
     const fieldDiff=[];
     for(const key of [...new Set([...Object.keys(old.fields),...Object.keys(record.fields)])].sort())if(sha(old.fields[key])!==sha(record.fields[key]))fieldDiff.push({field:key,before:old.fields[key]??'',after:record.fields[key]??''});
     const item={sheet,identity:record.id,op:mergeMode==='add-only'?'blocked-update':'update',fieldDiff,provenance:record.provenance};changes.push(item);
     if(mergeMode==='add-only')conflicts.push(item);
   }
   if(mergeMode==='replace-selected'){
     // Destructive replacement must be separately approved; no auto-delete.
     for(const [id,old]of before)if(!incoming.has(id)){
       const item={sheet,identity:id,op:'proposed-delete',before:old.fields};changes.push(item);conflicts.push(item);
     }
   }
 }
 for(const item of conflicts)diagnostics.push({severity:'error',code:'MERGE_REVIEW_REQUIRED',sheet:item.sheet,identity:item.identity,message:`${item.op} needs explicit operator review`});
 const blocking=diagnostics.filter(d=>['error','review'].includes(d.severity));
 const snapshot={draftHash:draft.draftHash,baseHash:currentDraft?.draftHash||null,scaffoldRevision:reconciliation?.scaffoldRevision||null,changes,mergeMode};
 const draftPlanHash=sha(snapshot);
 return {schemaVersion:'taaib.addendum2.import-review-plan/1',status:'review-only',commitEligible:false,commitReason:'Atomic live commit is intentionally unavailable until host-integrated CP05 with server-side tenancy, revision and approval gates',draftPlanHash,mergeMode,selectedSheets:[...draft.selectedSheets],changes,conflicts,diagnostics,gate:{blockingErrors:diagnostics.filter(d=>d.severity==='error').length,semanticReviews:diagnostics.filter(d=>d.severity==='review').length,readyForAtomicCommitSpecification:!!reconciliation?.ready&&blocking.length===0&&!!currentDraft},summary:{add:changes.filter(c=>c.op==='add').length,update:changes.filter(c=>c.op==='update').length,unchanged:changes.filter(c=>c.op==='unchanged').length,deleteProposed:changes.filter(c=>c.op==='proposed-delete').length,blocked:conflicts.length},rollback:{expectedBaseHash:currentDraft?.draftHash||null,applied:false,restoreFromVerifiedVersion:true}};
}
module.exports={makeReviewPlan};
