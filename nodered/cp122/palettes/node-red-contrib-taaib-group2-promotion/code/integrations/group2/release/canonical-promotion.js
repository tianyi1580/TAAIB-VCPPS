'use strict';
/**
 * CP07: explicit, reviewed bridge from the durable canonical Addendum2 draft to
 * Marek's existing data.group2ExecutionPack and data.group2OperationalPack.
 *
 * IMPORTANT: canonical import alone does not configure existing material-flow;
 * this is a separate versioned, authorized, atomic and disabled-by-default
 * promotion. Never run a second scheduler or write production totals here.
 */
const {createHostPack}=require('../runtime/cp03-host-pack');
const {createOperationalPack}=require('../runtime/cp04-host-pack');
const {sha}=require('../addendum/canonical-intake');
const clone=x=>JSON.parse(JSON.stringify(x));
function fail(code,message){const e=new Error(message);e.code=code;throw e;}
function demand(ok,code,message){if(!ok)fail(code,message);}
const isObj=x=>x&&typeof x==='object'&&!Array.isArray(x);
const permission='smart-manufacturing:engine:activate';

function planCanonicalPromotion({actor,document,hostConfig,engineConfig,bindings,machineModels,seed,review,now=()=>new Date().toISOString()}={}){
 demand(isObj(actor)&&['tenantId','vcppsId','userId'].every(x=>typeof actor[x]==='string'&&actor[x]),'ACTOR_REQUIRED','Trusted host actor, tenant, vCPPS and user required');
 demand(Array.isArray(actor.permissions)&&actor.permissions.includes(permission),'FORBIDDEN','Engine activation preparation permission required');
 demand(isObj(document)&&document.tenantId===actor.tenantId&&document.vcppsId===actor.vcppsId&&typeof document.revision==='string'&&document.revision,'SCOPE','Trusted versioned document scope mismatch');
 demand(typeof document.scaffoldRevision==='string'&&document.scaffoldRevision,'SCAFFOLD','Trusted as-built revision required');
 demand(isObj(review)&&review.approved===true&&review.approvedBy===actor.userId&&review.expectedRevision===document.revision&&review.expectedScaffoldRevision===document.scaffoldRevision,'REVIEW_REQUIRED','Version-bound explicit engineer approval required');
 const canonical=document.data?.smartManufacturingAddendum2;
 demand(canonical?.status==='staged-only'&&typeof canonical.draftHash==='string'&&/^[a-f0-9]{64}$/.test(canonical.draftHash),'CANONICAL_MISSING','Committed canonical Addendum 2 required');
 demand(review.expectedDraftHash===canonical.draftHash,'CANONICAL_STALE','Approved source fingerprint differs from committed draft');
 const diagnostics=Array.isArray(review.diagnostics)?review.diagnostics:[];
 demand(diagnostics.every(x=>!['error','review'].includes(x?.severity)),'UNRESOLVED_DIAGNOSTICS','Unresolved semantic/binding review cannot promote');
 demand(review.semanticReviewed===true&&review.bindingsReviewed===true&&review.machineModelsReviewed===true,'APPROVAL_INCOMPLETE','Rule/binding/operational model reviews mandatory');
 demand(isObj(engineConfig)&&Array.isArray(engineConfig.rules)&&isObj(bindings)&&Array.isArray(machineModels),'TYPED_CONFIGURATION','Complete typed engine configuration, bindings, and machine models required');
 demand(isObj(hostConfig)&&isObj(hostConfig.processAreas),'HOST_CONFIG','Trusted original host process area representation required');
 demand(sha(hostConfig.processAreas)===sha(document.data?.processAreas),'HOST_CONFIG_STALE','Host runtime process areas must match the versioned document');
 // Every imported rule must have a reviewed typed representation; no dropped narratives.
 const imported=(canonical.worksheets?.PLC_NoCode_Logic||[]).map(r=>({id:String(r.fields?.Rule_ID||''),sourceHash:sha(r.fields)}));
 const activeIds=new Set(engineConfig.rules.map(r=>r.id));
 const approved=review.approvedRuleSources||{};
 for(const r of imported){
  demand(r.id&&activeIds.has(r.id),'RULE_NOT_COMPILED',`Imported rule ${r.id||'(missing ID)'} not represented in typed engine configuration`);
  demand(approved[r.id]===r.sourceHash,'RULE_SOURCE_MISMATCH',`Rule ${r.id} must have current row-hash-bound engineering approval`);
 }
 demand(new Set(imported.map(r=>r.id)).size===imported.length,'DUPLICATE_RULE','Duplicate imported rule IDs');
 // If rule sheet was selected, ensure the engine doesn't silently invent additional imported rules.
 if(canonical.selectedSheets?.includes('PLC_NoCode_Logic'))demand(engineConfig.rules.length===imported.length,'RULE_SET_MISMATCH','Typed rule set must exactly match selected imported rule sheet');
 // Explicitly approved typed models, physical bindings and host map are checked by previous compilers.
 const prepared=createHostPack({engineConfig,hostConfig,bindings,tenantId:actor.tenantId,vcppsId:actor.vcppsId,scaffoldRevision:document.scaffoldRevision,approvedBy:actor.userId,configurationProvenance:{approved:true,source:'Addendum2-reviewed-canonical',revision:canonical.draftHash}});
 const operational=createOperationalPack({hostConfig,executionPack:prepared.pack,tenantId:actor.tenantId,vcppsId:actor.vcppsId,scaffoldRevision:document.scaffoldRevision,models:machineModels,seed,approvedBy:actor.userId,provenance:{approved:true,sourceHash:canonical.draftHash,revision:document.revision}});
 demand(prepared.pack.enabled===false&&operational.pack.enabled===false,'ACTIVATION_GUARD','Promotion must not auto-start advanced control');
 const fingerprint=sha({canonicalHash:canonical.draftHash,hostRevision:document.revision,scaffoldRevision:document.scaffoldRevision,execution:prepared.pack,operational:operational.pack});
 const issuedAt=now();
 const change={...clone(document),data:{...clone(document.data),group2ExecutionPack:prepared.pack,group2OperationalPack:operational.pack,group2ConfigHash:prepared.pack.configHash,group2ScaffoldRevision:document.scaffoldRevision}};
 const provenance={fingerprint,canonicalHash:canonical.draftHash,baseRevision:document.revision,scaffoldRevision:document.scaffoldRevision,actorId:actor.userId,issuedAt,enabled:false,source:'reviewed-addendum2-canonical'};
 change.data.group2PromotionEvidence=[...(document.data?.group2PromotionEvidence||[]).slice(-99),provenance];
 return {status:'prepared-disabled',scope:{tenantId:actor.tenantId,vcppsId:actor.vcppsId},expectedRevision:document.revision,expectedScaffoldRevision:document.scaffoldRevision,expectedDraftHash:canonical.draftHash,change,fingerprint,provenance,summary:{importedRules:imported.length,engineRules:engineConfig.rules.length,physicalModels:machineModels.length,uniqueBindings:{sensors:bindings.sensors?.length||0,actuators:bindings.actuators?.length||0}},requiresSeparateOperatorActivation:true};
}
function createCanonicalPromotionService({readDocument,compareAndSwap,audit,resolveActor,resolveApprovedInputs}={}){
 for(const [key,fn] of Object.entries({readDocument,compareAndSwap,audit,resolveActor,resolveApprovedInputs}))demand(typeof fn==='function','HOST_HOOK_REQUIRED',`Trusted server callback ${key} required`);
 return async (trustedTransport,inputs)=>{
  const actor=await resolveActor(trustedTransport);
  const current=await readDocument(actor);
  // Browser input is limited to a correlation ID; never accept browser-authored AST, review approvals, or bindings.
  const approvedInputs=await resolveApprovedInputs(actor,{requestId:String(inputs?.requestId||''),draftHash:current?.data?.smartManufacturingAddendum2?.draftHash,documentRevision:current?.revision});
  demand(isObj(approvedInputs),'TRUSTED_APPROVAL_REQUIRED','Host-approved typed configuration required; browser cannot supply review decisions');
  const plan=planCanonicalPromotion({...approvedInputs,actor,document:current});
  const auditId=await audit({operation:'GROUP2_PROMOTION_PREPARE',actor:{tenantId:actor.tenantId,vcppsId:actor.vcppsId,userId:actor.userId},fingerprint:plan.fingerprint,sourceHash:plan.expectedDraftHash});
  demand(typeof auditId==='string'&&auditId,'AUDIT_REQUIRED','Host audit acknowledgement required');
  plan.change.data.group2PromotionEvidence.at(-1).auditId=auditId;
  const response=await compareAndSwap({actor,expectedRevision:plan.expectedRevision,expectedScaffoldRevision:plan.expectedScaffoldRevision,expectedDraftHash:plan.expectedDraftHash,updatedDocument:plan.change,auditId,expectedFingerprint:plan.fingerprint});
  demand(response?.applied===true&&response.auditPersisted===true&&typeof response.newRevision==='string','ATOMIC_CAS_UNCONFIRMED','Host durable CAS and same-transaction audit required');
  return {prepared:true,enabled:false,version:response.newRevision,fingerprint:plan.fingerprint,auditId,summary:plan.summary};
 };
}
module.exports={planCanonicalPromotion,createCanonicalPromotionService};
