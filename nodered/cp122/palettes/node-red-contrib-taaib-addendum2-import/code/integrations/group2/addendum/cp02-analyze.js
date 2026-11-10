'use strict';
const {parseXlsxBuffer,parseJson,sha}=require('./canonical-intake');
const {reconcile}=require('./cp02-reconcile');
const {makeDependencies}=require('./cp02-dependencies');
const {compileRules}=require('./cp02-semantic');
const {profileCatalog}=require('./cp02-profiles');
const {makeReviewPlan}=require('./cp02-review-plan');
function analyzeAddendum(input,{format='xlsx',source='upload',selectedSheets,asBuilt=null,expectedContext={},aliases={},approvedMappings={},engineConfig=null,actuatorTypes={},variableTypes={},symbols=[],currentDraft=null,mergeMode='merge',expectedBaseHash=null,expectedScaffoldRevision=null}={}){
 const draft=format==='json'?parseJson(input,{selectedSheets,source}):parseXlsxBuffer(input,{selectedSheets,source});
 const reconciliation=reconcile(draft,asBuilt,{expectedContext,aliases});
 const dependencies=makeDependencies(draft,{asBuilt,expectedContext});
 const semantics=compileRules(draft,{approvedMappings,engineConfig,actuatorTypes,variableTypes,symbols});
 const profiles=profileCatalog(draft);
 const plan=makeReviewPlan(draft,{currentDraft,mergeMode,expectedBaseHash,expectedScaffoldRevision,reconciliation,dependencies,semantics,profiles});
 return {schemaVersion:'taaib.addendum2.cp02-analysis/1',status:'review-only',draft,reconciliation,dependencies,semantics,profiles,plan,analysisHash:sha({draft:draft.draftHash,scaffold:reconciliation.fingerprint,plan:plan.draftPlanHash}),safeToActivate:false};
}
module.exports={analyzeAddendum};
