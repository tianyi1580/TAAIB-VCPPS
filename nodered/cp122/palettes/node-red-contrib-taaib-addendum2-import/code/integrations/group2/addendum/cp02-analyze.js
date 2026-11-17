'use strict';
const {parseXlsxBuffer,parseJson,sha}=require('./canonical-intake');
const {reconcile}=require('./cp02-reconcile');
const {makeDependencies}=require('./cp02-dependencies');
const {compileRules}=require('./cp02-semantic');
const {profileCatalog}=require('./cp02-profiles');
const {makeReviewPlan}=require('./cp02-review-plan');
// compilerTyping (optional, CP12.2 rule review): host-approved typing records. When given, the engine
// validation context is built from the trusted scaffold + CP02 reconciliation (cp02-compiler-context.js).
// When absent, behaviour is exactly as before (no engine context -> COMPILER_CONTEXT_REQUIRED).
function analyzeAddendum(input,{format='xlsx',source='upload',selectedSheets,asBuilt=null,expectedContext={},aliases={},approvedMappings={},engineConfig=null,actuatorTypes={},variableTypes={},symbols=[],compilerTyping=null,currentDraft=null,mergeMode='merge',expectedBaseHash=null,expectedScaffoldRevision=null}={}){
 const draft=format==='json'?parseJson(input,{selectedSheets,source}):parseXlsxBuffer(input,{selectedSheets,source});
 const reconciliation=reconcile(draft,asBuilt,{expectedContext,aliases});
 const dependencies=makeDependencies(draft,{asBuilt,expectedContext});
 let compilerContext=null,compileOpts={approvedMappings,engineConfig,actuatorTypes,variableTypes,symbols};
 if(compilerTyping&&typeof compilerTyping==='object'){
   const {buildCompilerContext,effectivePriorityMap}=require('./cp02-compiler-context');
   try{compilerContext=buildCompilerContext({draft,asBuilt,reconciliation,typing:compilerTyping});}
   catch{compilerContext={context:null,reason:'COMPILER_CONTEXT_ERROR',summary:null};} // never break the preview
   const c=compilerContext.context;
   compileOpts=c?{approvedMappings,engineConfig:c.engineConfig,actuatorTypes:c.actuatorTypes,variableTypes:c.variableTypes,symbols:c.symbols,sensorTags:c.sensorTags,priorityMap:c.priorityMap}
     :{approvedMappings,priorityMap:effectivePriorityMap(compilerTyping.priorities)};
 }
 const semantics=compileRules(draft,compileOpts);
 const profiles=profileCatalog(draft);
 const plan=makeReviewPlan(draft,{currentDraft,mergeMode,expectedBaseHash,expectedScaffoldRevision,reconciliation,dependencies,semantics,profiles});
 return {schemaVersion:'taaib.addendum2.cp02-analysis/1',status:'review-only',draft,reconciliation,dependencies,semantics,profiles,plan,compilerContext,analysisHash:sha({draft:draft.draftHash,scaffold:reconciliation.fingerprint,plan:plan.draftPlanHash}),safeToActivate:false};
}
module.exports={analyzeAddendum};
