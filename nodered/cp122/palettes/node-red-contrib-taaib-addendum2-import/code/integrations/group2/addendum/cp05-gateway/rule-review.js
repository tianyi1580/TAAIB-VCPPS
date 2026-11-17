'use strict';
/** CP12.2 Rule review for Addendum 2 PLC_NoCode_Logic rows of the CURRENT preview.
 * An engineer proposes a typed AST (or a priority value for a label the docs do not define);
 * a different, independently verified reviewer approves or rejects it. Server-side facts only:
 * source row, row hash, reconciled tags and approved typings come from the preview and the host,
 * never from the browser. Approved records only make the NEXT preview pass; nothing is activated.
 */
const {sha}=require('../canonical-intake');
const {trialValidate,checkActuatorTyping,MAX_PRIORITY}=require('../cp02-compiler-context');
const {DEFAULT_PRIORITIES}=require('../cp02-semantic');
const ACTIONS=new Set(['ruleReviewList','ruleReviewPropose','ruleReviewDecide']);
const OPS=new Set(['gt','gte','lt','lte','eq','ne']);
const ACT=new Set(['binary','percentage','analog','setpoint']);
const ID=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const UNSAFE=new Set(['__proto__','constructor','prototype']);
const NARRATIVE=['Rule_Group','Rule_Priority','Controlled_Process_Areas','Trigger_Sensor_Tags','Trigger_Condition','THEN_Actuator_Commands','ELSE_Hold_Stop_Logic','Operator_Alert_Text'];
const fail=(code,msg,extra)=>Object.assign(new Error(msg),{code},extra||{});
const text=v=>String(v==null?'':v).trim();
const plain=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const safeId=v=>typeof v==='string'&&ID.test(v)&&!UNSAFE.has(v);
const copy=v=>JSON.parse(JSON.stringify(v));

// Structured subset the editor produces and the strict compiler emits: sensor-vs-number comparisons,
// one flat all/any group, and typed actuator commands. Everything else is refused (fail closed).
function checkAst(ast){
  if(!plain(ast))return 'AST object required';
  for(const k of Object.keys(ast))if(!['when','then','else'].includes(k))return `Unsupported AST field ${k}`;
  const atom=a=>plain(a)&&Object.keys(a).every(k=>['op','left','right'].includes(k))&&OPS.has(a.op)&&plain(a.left)&&a.left.kind==='sensor'&&Object.keys(a.left).length===2&&safeId(a.left.id)
    &&plain(a.right)&&a.right.kind==='number'&&Object.keys(a.right).length===2&&finite(a.right.value);
  const w=ast.when;let atoms;
  if(plain(w)&&(Array.isArray(w.all)||Array.isArray(w.any))&&Object.keys(w).length===1)atoms=w.all||w.any;else atoms=[w];
  if(!atoms.length||atoms.length>32||!atoms.every(atom))return 'Condition must be sensor comparisons with numbers (op gt/gte/lt/lte/eq/ne), optionally in one all/any group of at most 32';
  for(const key of ['then','else']){
    const list=ast[key]===undefined&&key==='else'?[]:ast[key];
    if(!Array.isArray(list)||list.length>32)return `${key} must be an action list (max 32)`;
    if(key==='then'&&!list.length)return 'THEN needs at least one command';
    for(const a of list){
      if(!plain(a)||!Object.keys(a).every(k=>['type','actuatorId','value'].includes(k))||!ACT.has(a.type)||!safeId(a.actuatorId))return `${key}: typed actuator command required`;
      if(a.type==='binary'?typeof a.value!=='boolean':!finite(a.value))return `${key}: value type does not match ${a.type}`;
    }
  }
  return null;
}
const astActuators=ast=>[...new Set([...(ast.then||[]),...(ast.else||[])].map(a=>a.actuatorId))];
const astSensors=ast=>{const w=ast.when;return [...new Set((w&&(w.all||w.any)||[w]).map(a=>a.left.id))];};

function previewFacts(s){
  const a=s.preview.analysis,rows=new Map();
  for(const r of a.draft.worksheets.PLC_NoCode_Logic||[])rows.set(text(r.fields.Rule_ID),r);
  const ctx=a.compilerContext&&a.compilerContext.context||null;
  return {a,rows,ctx};
}
function canonicalFor(row,ast,ctx){
  const f=row.fields,label=text(f.Rule_Priority);
  const pm=ctx&&ctx.priorityMap||{};
  const priority=Object.hasOwn(pm,label)?pm[label]:0; // unmapped label: trial only, the rule stays blocked by RULE_PRIORITY_UNMAPPED
  const rule={id:text(f.Rule_ID),plcId:text(f.PLC_ID),processAreaId:text(f.Controlled_Process_Areas||'').split('|')[0].trim(),priority,when:ast.when,then:ast.then,else:ast.else||[],elseIf:[],description:text(f.Rule_Group)};
  if(!rule.processAreaId)delete rule.processAreaId;
  return rule;
}
async function reviewer(host,transport,actor){
  if(!host.ruleReview||typeof host.ruleReview.resolveReviewer!=='function')throw fail('RULE_REVIEW_NOT_MAPPED','Rule review is not enabled on this server');
  const r=await host.ruleReview.resolveReviewer(transport);
  if(!r||r.verified!==true||r.canReview!==true)throw fail('FORBIDDEN','Rule review needs a Keycloak-verified engineering reviewer');
  if(r.tenantId!==actor.tenantId||r.vcppsId!==actor.vcppsId||r.userId!==actor.userId)throw fail('SESSION_SCOPE_MISMATCH','Reviewer identity differs from the import session');
  return r;
}
function paginate(arr,offset=0,limit=20){
  if(!Number.isSafeInteger(offset)||offset<0||offset>1000000)throw fail('INVALID_OFFSET','Invalid page offset');
  if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw fail('INVALID_LIMIT','Page limit must be 1-100');
  return {total:arr.length,offset,limit,items:arr.slice(offset,offset+limit)};
}

async function list({host,actor,s,request,requestId,transport}){
  const r=await reviewer(host,transport,actor);
  const {a,rows,ctx}=previewFacts(s);
  const byRule=new Map();
  for(const d of a.plan.diagnostics)if(d.sheet==='PLC_NoCode_Logic'&&d.ruleId){const l=byRule.get(d.ruleId)||[];l.push({severity:d.severity,code:d.code,message:String(d.message||'').slice(0,240)});byRule.set(d.ruleId,l);}
  const isBlocked=x=>x.status!=='validated-ast'||(byRule.get(x.id)||[]).some(d=>d.severity==='error'||d.severity==='review');
  const ids=a.semantics.rules.map(x=>x.id).filter(safeId);
  // Every label without a code default or an approved value is an explicit review item, also for rules
  // that still need a typed AST (the compiler only reaches the priority check once an AST exists).
  const pm=ctx?ctx.priorityMap:DEFAULT_PRIORITIES,labelCount=new Map();
  for(const row of rows.values()){const l=text(row.fields.Rule_Priority);if(!Object.hasOwn(pm,l))labelCount.set(l,(labelCount.get(l)||0)+1);}
  const labels=[...labelCount.keys()].filter(l=>l&&l.length<=32&&!UNSAFE.has(l)).sort();
  const stored=await host.ruleReview.read(r,{ruleIds:ids,labels})||{};
  const recs=plain(stored.rules)?stored.rules:{},prio=plain(stored.priorities)?stored.priorities:{};
  // Blocked rules, plus rules that passed but still have an open proposal awaiting a decision.
  const blocked=a.semantics.rules.filter(x=>isBlocked(x)||(Object.hasOwn(recs,x.id)&&recs[x.id].status==='PROPOSED'));
  const items=blocked.map(x=>{
    const row=rows.get(x.id);if(!row)return null;
    const hash=sha(row.fields),m=recs[x.id]||null;
    const narrative={};for(const k of NARRATIVE)narrative[k]=String(row.fields[k]??'').slice(0,2000);
    let proposal=null;
    if(m&&plain(m.ast))proposal={origin:m.status==='APPROVED'?'approved-mapping':'stored-proposal',ast:m.ast,assetTypes:m.assetTypes||{}};
    else if(x.when&&x.then)proposal={origin:x.origin||'strict-numeric-subset',ast:{when:x.when,then:x.then,else:x.else||[]},assetTypes:{}};
    return {ruleId:x.id,plcId:text(row.fields.PLC_ID),status:x.status,source:{worksheet:row.provenance.worksheet,row:row.provenance.row},sourceHash:hash,narrative,
      diagnostics:byRule.get(x.id)||[],proposal,
      mapping:m?{status:m.status,revision:m.revision,proposedBy:m.proposedBy||'',approvedBy:m.approvedBy||'',decidedBy:m.decidedBy||'',stale:m.sourceHash!==hash,
        canDecide:m.status==='PROPOSED'&&m.sourceHash===hash&&m.proposedBy!==r.userId,note:String(m.note||'').slice(0,500),decisionNote:String(m.decisionNote||'').slice(0,500)}:null};
  }).filter(Boolean);
  const priorityItems=labels.map(label=>{
    const m=prio[label]||null;
    return {label,rules:labelCount.get(label),
      reason:'PRIORITY_LABEL_UNDEFINED: the platform docs define no numeric value for this label; an engineer proposes one and an independent reviewer approves it (engine runs higher numbers first).',
      mapping:m?{status:m.status,revision:m.revision,value:m.value,proposedBy:m.proposedBy||'',approvedBy:m.approvedBy||'',canDecide:m.status==='PROPOSED'&&m.proposedBy!==r.userId}:null};
  });
  const out={requestId,action:'ruleReviewList',reviewer:{userId:r.userId,username:r.username||r.userId,role:r.role},
    summary:{rules:a.semantics.rules.length,validated:a.semantics.summary.validated,blocked:a.semantics.rules.filter(isBlocked).length,listed:blocked.length,needsTranslation:a.semantics.summary.reviewRequired},
    compilerContext:a.compilerContext?{reason:a.compilerContext.reason,summary:a.compilerContext.summary,issues:a.compilerContext.issues||[]}:{reason:'COMPILER_TYPING_NOT_MAPPED',summary:null},
    priorityItems,rules:paginate(items,request.offset===undefined?0:request.offset,request.limit===undefined?20:request.limit)};
  if(!request.offset){
    const hints=new Map();
    for(const row of a.draft.worksheets.Actuator_BP_Bindings||[]){const f=row.fields;hints.set(text(f.Full_Actuator_Tag),{group:text(f.Actuator_Type_Group).slice(0,80),uom:text(f.Command_UOM).slice(0,40),start:text(f.Start_Value).slice(0,20),end:text(f.End_Value).slice(0,20)});}
    out.catalog={sensors:ctx?ctx.sensorTags.slice(0,20000):[],
      actuators:ctx?[...ctx.engineConfig.actuators.map(x=>({id:x.id,typing:{type:x.type,min:x.min,max:x.max,unit:x.unit},approved:true,workbookHint:hints.get(x.id)||null})),
        ...ctx.untypedActuators.map(x=>({id:x.id,typing:null,approved:false,workbookHint:hints.get(x.id)||null}))].slice(0,20000):[],
      note:'Workbook hints are shown for the engineer only; they are never used as engine typing.'};
  }
  return out;
}

async function propose({host,actor,s,request,requestId,transport}){
  const r=await reviewer(host,transport,actor);
  const {rows,ctx}=previewFacts(s);
  const expectedRevision=request.expectedRevision===undefined?0:request.expectedRevision;
  if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0)throw fail('CAS_INVALID','expectedRevision must be a non-negative integer');
  const note=text(request.note).slice(0,500);
  if(request.kind==='priority'){
    const label=text(request.label);
    const used=[...rows.values()].some(row=>text(row.fields.Rule_Priority)===label);
    if(!label||label.length>32||UNSAFE.has(label)||!used)throw fail('INVALID_LABEL','Priority label is not used by this preview');
    if(Object.hasOwn(DEFAULT_PRIORITIES,label))throw fail('INVALID_LABEL','Code-defined priority labels (High/Medium/Low/Critical) cannot be changed here');
    if(!Number.isSafeInteger(request.value)||request.value<0||request.value>MAX_PRIORITY)throw fail('INVALID_PRIORITY',`Priority must be an integer 0..${MAX_PRIORITY}`);
    const res=await host.ruleReview.propose(r,{kind:'priority',label,value:request.value,expectedRevision,note,requestId});
    return {requestId,action:'ruleReviewPropose',kind:'priority',label,revision:res.revision,status:'PROPOSED'};
  }
  if(request.kind!=='rule')throw fail('INVALID_KIND','kind must be rule or priority');
  const ruleId=text(request.ruleId),row=rows.get(ruleId);
  if(!safeId(ruleId)||!row)throw fail('RULE_NOT_IN_PREVIEW','Rule is not part of the current preview');
  if(!ctx)throw fail('COMPILER_CONTEXT_REQUIRED','No engine validation context for this preview (scaffold not reconciled or typing not mapped)');
  const ast=copy(request.ast===undefined?null:request.ast);
  const bad=checkAst(ast);if(bad)throw fail('AST_INVALID',bad);
  if(ast.else===undefined)ast.else=[];
  const sensors=new Set(ctx.sensorTags);
  const missing=astSensors(ast).filter(id=>!sensors.has(id));
  if(missing.length)throw fail('UNKNOWN_SENSOR',`Not a reconciled sensor of this vCPPS: ${missing.slice(0,5).join(', ')}`);
  const approvedAct=new Map(ctx.engineConfig.actuators.map(x=>[x.id,x])),untyped=new Map(ctx.untypedActuators.map(x=>[x.id,x.machineId]));
  const assetTypes=plain(request.assetTypes)?request.assetTypes:{};
  const typings={};
  for(const id of astActuators(ast)){
    if(approvedAct.has(id)){
      if(assetTypes[id]!==undefined)throw fail('TYPING_ALREADY_APPROVED',`Actuator ${id} already has an approved typing; it cannot be retyped here`);
      continue;
    }
    if(!untyped.has(id))throw fail('UNKNOWN_ACTUATOR',`Not a reconciled actuator of this vCPPS: ${id}`);
    const t=assetTypes[id];const err=checkActuatorTyping(t);
    if(err)throw fail('TYPING_REQUIRED',`Actuator ${id}: ${err}`);
    typings[id]={type:t.type,...(t.type==='binary'?{}:{min:t.min,max:t.max,unit:text(t.unit)})};
  }
  for(const id of Object.keys(assetTypes))if(!Object.hasOwn(typings,id)&&!approvedAct.has(id))throw fail('TYPING_NOT_USED',`Typing for ${id} is not used by this rule`);
  for(const a of [...ast.then,...ast.else]){const t=approvedAct.get(a.actuatorId)||typings[a.actuatorId];if(t.type!==a.type)throw fail('AST_INVALID',`Command type ${a.type} does not match actuator ${a.actuatorId} type ${t.type}`);}
  const trial=trialValidate(ctx.engineConfig,canonicalFor(row,ast,ctx),Object.fromEntries(Object.entries(typings).map(([id,t])=>[id,{...t,machineId:untyped.get(id)}])));
  if(!trial.valid)throw fail('AST_REJECTED',`Engine compiler rejects the proposal: ${trial.issues.slice(0,5).map(x=>`${x.code} ${x.path}`).join('; ')}`,{issues:trial.issues});
  const res=await host.ruleReview.propose(r,{kind:'rule',ruleId,plcId:text(row.fields.PLC_ID),sourceHash:sha(row.fields),ast,assetTypes:typings,expectedRevision,note,requestId});
  return {requestId,action:'ruleReviewPropose',kind:'rule',ruleId,revision:res.revision,status:'PROPOSED'};
}

async function decide({host,actor,s,request,requestId,transport}){
  const r=await reviewer(host,transport,actor);
  const {rows,ctx}=previewFacts(s);
  const decision=request.decision;
  if(!['approve','reject'].includes(decision))throw fail('INVALID_DECISION','decision must be approve or reject');
  if(!Number.isSafeInteger(request.expectedRevision)||request.expectedRevision<1)throw fail('CAS_INVALID','expectedRevision of the proposal is required');
  const note=text(request.note).slice(0,500);
  if(request.kind==='priority'){
    const label=text(request.label);
    if(!label||![...rows.values()].some(row=>text(row.fields.Rule_Priority)===label))throw fail('INVALID_LABEL','Priority label is not used by this preview');
    const res=await host.ruleReview.decide(r,{kind:'priority',label,decision,expectedRevision:request.expectedRevision,note,requestId});
    return {requestId,action:'ruleReviewDecide',kind:'priority',label,revision:res.revision,status:res.status};
  }
  if(request.kind!=='rule')throw fail('INVALID_KIND','kind must be rule or priority');
  const ruleId=text(request.ruleId),row=rows.get(ruleId);
  if(!safeId(ruleId)||!row)throw fail('RULE_NOT_IN_PREVIEW','Rule is not part of the current preview');
  const sourceHash=sha(row.fields);
  if(decision==='approve'){
    // Re-check the stored proposal against the engine before an approval can be recorded.
    if(!ctx)throw fail('COMPILER_CONTEXT_REQUIRED','No engine validation context for this preview');
    const stored=(await host.ruleReview.read(r,{ruleIds:[ruleId],labels:[]}))?.rules?.[ruleId];
    if(!stored||stored.revision!==request.expectedRevision)throw fail('CONCURRENT_CHANGE','The proposal changed; reload the list');
    if(stored.sourceHash!==sourceHash)throw fail('STALE_SOURCE','The workbook row changed after the proposal; a new proposal is required');
    const untyped=new Map(ctx.untypedActuators.map(x=>[x.id,x.machineId]));
    const typings=Object.fromEntries(Object.entries(plain(stored.assetTypes)?stored.assetTypes:{}).map(([id,t])=>[id,{...t,machineId:untyped.get(id)}]));
    const trial=trialValidate(ctx.engineConfig,canonicalFor(row,stored.ast,ctx),typings);
    if(!trial.valid)throw fail('AST_REJECTED',`Engine compiler rejects the stored proposal: ${trial.issues.slice(0,5).map(x=>`${x.code} ${x.path}`).join('; ')}`);
  }
  const res=await host.ruleReview.decide(r,{kind:'rule',ruleId,sourceHash,decision,expectedRevision:request.expectedRevision,note,requestId});
  return {requestId,action:'ruleReviewDecide',kind:'rule',ruleId,revision:res.revision,status:res.status,note:'Approved mappings take effect on the NEXT preview; nothing is activated.'};
}
async function handleRuleReview(ctx){
  const a=ctx.request.action;
  if(a==='ruleReviewList')return list(ctx);
  if(a==='ruleReviewPropose')return propose(ctx);
  if(a==='ruleReviewDecide')return decide(ctx);
  throw fail('INVALID_ACTION','Unsupported rule review action');
}
module.exports={ACTIONS,handleRuleReview,checkAst};
