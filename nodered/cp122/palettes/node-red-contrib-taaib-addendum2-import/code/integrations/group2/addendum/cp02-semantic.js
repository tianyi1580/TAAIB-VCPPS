'use strict';
// Strict *review-first* semantic mapping. Freeform English is preserved and never silently executed.
// Explicit AST values are validated by the CP06 engine compiler against a trusted compiled asset model.
const {validate:validateEngineConfig}=require('../../../../references/group2-seed/src/compiler');
const {sha}=require('./canonical-intake');
const DEFAULT_PRIORITIES=Object.freeze({High:900,Medium:500,Low:100,Critical:1000});
const NUMBER=/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const SYMBOL=/^[A-Za-z][A-Za-z0-9_]*$/;
const TAG=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
function text(v){return String(v==null?'':v).trim();}
function diagnostic(code,row,msg,severity='review',ruleId=null){return {severity,code,sheet:'PLC_NoCode_Logic',row,message:msg,ruleId};}
function atomValue(value,{symbols=new Set()}={}){
 const v=text(value);
 if(NUMBER.test(v))return {kind:'number',value:Number(v)};
 if(/^(TRUE|FALSE)$/i.test(v))return {kind:'boolean',value:/^TRUE$/i.test(v)};
 if(SYMBOL.test(v)&&symbols.has(v))return {kind:'symbol',id:v};
 return null;
}
function safeAtom(expr,{sensorTags=new Set(),variableTypes=new Map(),symbols=new Set()}={}){
 // A tag may be followed by a human-readable label. This label is not an operand.
 const m=text(expr).match(/^([A-Za-z0-9][A-Za-z0-9_.:-]{0,127})(?:\s+[A-Za-z][\w -]*)?\s*(>=|<=|!=|==|=|>|<)\s*(.+)$/);
 if(!m)return null;
 const id=m[1],op={'>':'gt','>=':'gte','<':'lt','<=':'lte','=':'eq','==':'eq','!=':'ne'}[m[2]],right=atomValue(m[3],{symbols});
 if(!right)return null;
 const kind=sensorTags.has(id)?'sensor':variableTypes.has(id)?'variable':null;
 if(!kind)return null;
 if(kind==='sensor'&&right.kind==='boolean')return null;
 if(kind==='variable'&&variableTypes.get(id)==='boolean' && right.kind!=='boolean')return null;
 if(kind==='variable'&&variableTypes.get(id)==='number' && right.kind==='boolean')return null;
 if(right.kind==='boolean'&&!['eq','ne'].includes(op))return null;
 return {op,left:{kind,id},right};
}
function splitLogical(textExpr){
 // Only split simple flat AND / OR in explicit condition text; never approximate ambiguous mixed precedence.
 const expr=text(textExpr).replace(/^IF\s+/i,'');
 if(/\b(?:AND|OR)\b/i.test(expr)&&/\bAND\b/i.test(expr)&&/\bOR\b/i.test(expr))return null;
 if(/[()]/.test(expr))return null;
 const operator=/\bOR\b/i.test(expr)?'any':'all';
 const parts=expr.split(operator==='any'?/\s+OR\s+/i:/\s+AND\s+/i).map(s=>s.trim()).filter(Boolean);
 return parts.length?{operator,parts}:null;
}
function parseLiteralCondition(expr,opts={}){
 const split=splitLogical(expr);if(!split)return null;
 const terms=split.parts.map(s=>safeAtom(s,opts));
 if(terms.some(x=>!x))return null;
 return terms.length===1?terms[0]:{[split.operator]:terms};
}
function parseExplicitActions(body,{actuatorTypes=new Map(),variableTypes=new Map()}={}){
 const txt=text(body).replace(/^THEN\s+/i,'');
 if(!txt||!/^SET\s+/i.test(txt))return null;
 const parts=txt.split(';').map(s=>s.trim()).filter(Boolean),actions=[];
 for(const part of parts){
   const m=part.match(/^SET\s+([A-Za-z0-9][A-Za-z0-9_.:-]{0,127})(?:\s+[A-Za-z][\w /-]*)?\s*=\s*(TRUE|FALSE|[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?%?)$/i);
   if(!m)return null;
   const id=m[1],value=m[2];
   if(variableTypes.has(id)){
     const vType=variableTypes.get(id),parsed=atomValue(value);
     if(!parsed||parsed.kind!==(vType==='boolean'?'boolean':'number'))return null;
     actions.push({type:'setVariable',variableId:id,value:parsed});continue;
   }
   const act=actuatorTypes.get(id);
   if(!act)return null;
   if(act==='binary'){
     if(!/^(TRUE|FALSE)$/i.test(value))return null;
     actions.push({type:'binary',actuatorId:id,value:/^TRUE$/i.test(value)});continue;
   }
   if(!['percentage','analog','setpoint'].includes(act))return null;
   const percent=value.endsWith('%');if(percent&&act!=='percentage')return null;
   const str=percent?value.slice(0,-1):value;
   if(!NUMBER.test(str))return null;
   const v=Number(str);if(!Number.isFinite(v)||(act==='percentage'&&(v<0||v>100)))return null;
   actions.push({type:act,actuatorId:id,value:v});
 }
 return actions;
}
function normalizeAst(raw){
 if(raw&&typeof raw==='object'&&!Array.isArray(raw))return raw;
 if(typeof raw==='string'){try{const obj=JSON.parse(raw);return obj&&typeof obj==='object'&&!Array.isArray(obj)?obj:null;}catch{return null;}}
 return null;
}
function compileRules(draft,{approvedMappings={},engineConfig=null,sensorTags=[],actuatorTypes={},variableTypes={},symbols=[],priorityMap=DEFAULT_PRIORITIES}={}){
 if(!draft||draft.status!=='staged-only')throw Object.assign(new Error('Staged draft required'),{code:'INVALID_DRAFT'});
 const sensorSet=new Set(sensorTags.length?sensorTags:(draft.worksheets.Sensor_BP_Bindings||[]).map(r=>text(r.fields.Full_Sensor_Tag)));
 const actuators=new Map(Object.entries(actuatorTypes));
 const vars=new Map(Object.entries(variableTypes));const syms=new Set(symbols);
 const diagnostics=[],rules=[],blocked=[];
 for(const row of draft.worksheets.PLC_NoCode_Logic||[]){
   const f=row.fields,id=text(f.Rule_ID),number=row.provenance.row;
   const mapping=Object.hasOwn(approvedMappings,id)?approvedMappings[id]:null;
   let ast=null,origin=null;
   if(mapping){
     if(!mapping.approved || !text(mapping.approvedBy)||!text(mapping.sourceHash)||mapping.sourceHash!==sha(f)){
       diagnostics.push(diagnostic('MAPPING_APPROVAL_INVALID',number,'Explicit rule mapping requires approved=true, approvedBy and a source-row hash matching the imported rule.','error',id));
     }else {ast=normalizeAst(mapping.ast);origin='approved-override';if(!ast)diagnostics.push(diagnostic('MAPPING_AST_INVALID',number,'Approved mapping has invalid structured AST.','error',id));}
   }else if(Object.hasOwn(f,'Group2_Rule_AST')&&text(f.Group2_Rule_AST)){
     ast=normalizeAst(f.Group2_Rule_AST);origin='structured-field';if(!ast)diagnostics.push(diagnostic('STRUCTURED_AST_INVALID',number,'Group2_Rule_AST must be valid JSON AST','error',id));
   }else{
     const when=parseLiteralCondition(f.Trigger_Condition,{sensorTags:sensorSet,variableTypes:vars,symbols:syms});
     const then=parseExplicitActions(f.THEN_Actuator_Commands,{actuatorTypes:actuators,variableTypes:vars});
     // An ELSE that includes HOLD, ALERT, STOP, PERMIT, AUTO etc is not a simple command; no inference.
     const elsestr=text(f.ELSE_Hold_Stop_Logic);
     const elses=elsestr?parseExplicitActions(elsestr.replace(/^ELSE\s+/i,'THEN '),{actuatorTypes:actuators,variableTypes:vars}):[];
     if(when && then && elses) {ast={when,then,else:elses};origin='strict-numeric-subset';}
   }
   if(!ast){blocked.push(id);diagnostics.push(diagnostic('RULE_REVIEW_REQUIRED',number,`Rule ${id}: preserve original IF/THEN/ELSE and request explicit typed semantic mapping; no control commands will be inferred.`, 'review',id));rules.push({id,plcId:text(f.PLC_ID),status:'requires-semantic-translation',source:row.provenance,raw:{condition:f.Trigger_Condition,then:f.THEN_Actuator_Commands,else:f.ELSE_Hold_Stop_Logic}});continue;}
   const priority=text(f.Rule_Priority);
   if(!Object.hasOwn(priorityMap,priority)||!Number.isSafeInteger(priorityMap[priority])){
     blocked.push(id);diagnostics.push(diagnostic('RULE_PRIORITY_UNMAPPED',number,`Rule ${id} priority '${priority}' requires explicit priority mapping`, 'review',id));
     rules.push({id,plcId:text(f.PLC_ID),status:'needs-priority-mapping',origin,source:row.provenance});continue;
   }
   const canonical={id,plcId:text(f.PLC_ID),processAreaId:text(f.Controlled_Process_Areas||'').split('|')[0],priority:priorityMap[priority],when:ast.when,then:ast.then,else:ast.else??[],elseIf:ast.elseIf??[],description:text(f.Rule_Group)};
   if(!canonical.processAreaId)delete canonical.processAreaId;
   if(engineConfig){
     const trial={...engineConfig,rules:[canonical]};const validity=validateEngineConfig(trial);
     if(!validity.valid){blocked.push(id);diagnostics.push(diagnostic('ENGINE_AST_REJECTED',number,`Engine compiler rejects rule ${id}: ${validity.issues.map(x=>x.code+': '+x.path).slice(0,5).join(', ')}`,'error',id));rules.push({...canonical,status:'blocked',origin});continue;}
   }else{
     blocked.push(id);diagnostics.push(diagnostic('COMPILER_CONTEXT_REQUIRED',number,'Compiled rule requires authoritative, fully typed engine asset model for validation.','review',id));rules.push({...canonical,status:'needs-engine-validation',origin});continue;
   }
   rules.push({...canonical,status:'validated-ast',origin});
 }
 return {schemaVersion:'taaib.addendum2.semantic-review/1',status:'review-only',rules,diagnostics,summary:{received:rules.length,validated:rules.filter(r=>r.status==='validated-ast').length,blocked:blocked.length,reviewRequired:rules.filter(r=>r.status==='requires-semantic-translation').length},blockedRuleIds:blocked};
}
module.exports={parseLiteralCondition,parseExplicitActions,compileRules,atomValue,DEFAULT_PRIORITIES};
