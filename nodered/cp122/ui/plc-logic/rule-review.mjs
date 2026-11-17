import {CP12_LOADING_STYLE,loadingPanel,loadingInline,timeoutPanel,elapsedSeconds,isTimeoutMessage} from './cp12-loading.mjs';
/* CP12.2 Rule review (Addendum 2 PLC_NoCode_Logic) inside the existing /plc-logic UI Builder page.
 * For engineering reviewers only (the server checks a Keycloak-verified session and role; this UI
 * grants nothing). It uses the existing addendum2-import gateway (topic taaib-addendum2-request) with
 * its own upload + preview, lists the rules the preview blocks, shows the Excel narrative with the
 * source row and server-computed row hash, and lets an engineer enter a TYPED rule with a structured
 * editor (known sensor tags / actuators only). Another reviewer approves or rejects it.
 * Nothing is activated: an approved mapping only lets the NEXT import preview compile that row.
 */
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const OPS=[['gt','>'],['gte','≥'],['lt','<'],['lte','≤'],['eq','='],['ne','≠']];
const TYPES=['binary','percentage','analog','setpoint'];
const NEEDED=['PLC_NoCode_Logic','Sensor_BP_Bindings','Actuator_BP_Bindings','Support_Structure'];
const CHUNK=256000,TIMEOUT=60000;
const NARRATIVE=[['Trigger_Condition','IF (Excel)'],['THEN_Actuator_Commands','THEN (Excel)'],['ELSE_Hold_Stop_Logic','ELSE (Excel)'],['Operator_Alert_Text','Operator alert'],['Trigger_Sensor_Tags','Trigger sensor tags'],['Rule_Priority','Priority label'],['Rule_Group','Rule group'],['Controlled_Process_Areas','Process areas']];
const emptyCond=()=>({sensor:'',op:'gt',value:''});
const emptyAct=()=>({actuatorId:'',type:'binary',value:'true',min:'',max:'',unit:''});

class TaaibRuleReview extends HTMLElement{
 constructor(){super();this.attachShadow({mode:'open'});this.pending=new Map();this.reset();}
 reset(){this.visible=this.visible||false;this.stage=null;this.list=null;this.catalog=null;this.selected=null;this.editor=null;this.offset=0;this.busy=false;this.error='';this.message='';this.note='';this.prioDraft={};this.fileName='';this.loadStarted=0;this.loadTimer=null;}
 connectedCallback(){
  this._receive=msg=>{
   if(msg?.topic!=='taaib-addendum2-response'||!msg.payload)return;
   const p=msg.payload,cb=this.pending.get(p.requestId);if(!cb)return; // the import wizard owns other request ids
   this.pending.delete(p.requestId);cb(p);
  };
  if(typeof window.uibuilder?.onChange==='function')window.uibuilder.onChange('msg',this._receive);
  this.draw();
 }
 disconnectedCallback(){this.pending.clear();this.stopLoadTick();}
 open(){this.visible=true;this.draw();}
 close(){this.visible=false;this.draw();}
 request(action,extra={}){
  return new Promise((resolve,reject)=>{
   const id='rr-'+Math.random().toString(36).slice(2)+'.'+Date.now().toString(36);
   const timer=setTimeout(()=>{this.pending.delete(id);reject(new Error('Rule review gateway timed out; nothing was changed. Reload the page if it has been open for more than 1 hour.'));},TIMEOUT);
   this.pending.set(id,p=>{clearTimeout(timer);if(!p.ok)return reject(Object.assign(new Error(p.error?.message||'Request refused'),{code:p.error?.code||'REFUSED'}));resolve(p);});
   const st=this.stage?{stageToken:this.stage.stageToken,fingerprint:this.stage.fingerprint}:{};
   try{window.uibuilder.send({topic:'taaib-addendum2-request',payload:{requestId:id,action,...st,...extra}});}catch(e){clearTimeout(timer);this.pending.delete(id);reject(e);}
  });
 }
 beginLoad(){if(!this.loadStarted)this.loadStarted=Date.now();this.ensureLoadTick();}
 endLoad(){this.loadStarted=0;this.stopLoadTick();}
 ensureLoadTick(){if(this.loadTimer)return;this.loadTimer=setInterval(()=>{if(!this.busy){this.stopLoadTick();return;}const n=String(elapsedSeconds(this.loadStarted));this.shadowRoot.querySelectorAll('[data-elapsed]').forEach(el=>{el.textContent=n;});},250);}
 stopLoadTick(){if(this.loadTimer){clearInterval(this.loadTimer);this.loadTimer=null;}}
 async run(label,fn){
  if(this.busy)return;this.busy=true;this.error='';this.message=label?label+'…':'';this.beginLoad();this.draw();
  try{await fn();}catch(e){this.error=(e.code?e.code+': ':'')+e.message;this.message='';}
  finally{this.busy=false;this.endLoad();this.draw();}
 }
 async upload(file){
  this.fileName=file.name;
  const format=/\.json$/i.test(file.name)?'json':'xlsx';
  const bytes=new Uint8Array(await file.arrayBuffer());
  let bin='';for(let i=0;i<bytes.length;i+=0x8000)bin+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000));
  const b64=btoa(bin),chunks=[];for(let i=0;i<b64.length;i+=CHUNK)chunks.push(b64.slice(i,i+CHUNK));
  if(this.stage){try{await this.request('cancel',{});}catch{} }
  this.stage=null;this.list=null;this.selected=null;this.editor=null;
  const begin=await this.request('discoverBegin',{format,chunkCount:chunks.length,byteLength:bytes.length});
  for(let i=0;i<chunks.length;i++){this.message=`Uploading ${i+1}/${chunks.length}…`;this.draw();await this.request('discoverChunk',{uploadToken:begin.uploadToken,index:i,chunk:chunks[i]});}
  const d=await this.request('discoverFinalize',{uploadToken:begin.uploadToken});
  const sheets=NEEDED.filter(s=>d.availableSheets.includes(s));
  if(!sheets.includes('PLC_NoCode_Logic'))throw Object.assign(new Error('The workbook has no PLC_NoCode_Logic sheet'),{code:'NO_RULES'});
  this.stage={stageToken:d.stageToken,scope:d.scope,sheets};
  await this.preview();
 }
 async preview(){
  const p=await this.request('preview',{selectedSheets:this.stage.sheets,mergeMode:'merge'});
  this.stage.fingerprint=p.fingerprint;this.stage.preview={summary:p.summary,gate:p.gate,compilerContext:p.compilerContext||null};
  this.offset=0;await this.load();
 }
 async load(){
  const l=await this.request('ruleReviewList',{offset:this.offset,limit:20});
  if(l.catalog)this.catalog=l.catalog;
  this.list=l;
  if(this.selected&&!l.rules.items.some(r=>r.ruleId===this.selected))this.selected=null;
  if(this.selected)this.select(this.selected,true);
  this.message='';
 }
 actuator(id){return (this.catalog?.actuators||[]).find(a=>a.id===id)||null;}
 select(ruleId,keep){
  this.selected=ruleId;const r=this.list.rules.items.find(x=>x.ruleId===ruleId);if(!r)return;
  if(keep&&this.editor&&this.editor.ruleId===ruleId)return;
  this.note='';
  const ed={ruleId,mode:'all',conds:[emptyCond()],then:[emptyAct()],else:[],origin:null};
  const prop=r.proposal;
  if(prop&&prop.ast){
   ed.origin=prop.origin;
   const w=prop.ast.when,atoms=w&&(w.all||w.any)||[w];ed.mode=w&&w.any?'any':'all';
   ed.conds=atoms.filter(a=>a&&a.left&&a.right).map(a=>({sensor:a.left.id,op:a.op,value:String(a.right.value)}));
   const acts=list=>(list||[]).map(a=>{const t=(prop.assetTypes||{})[a.actuatorId]||{};return {actuatorId:a.actuatorId,type:a.type,value:String(a.value),min:t.min??'',max:t.max??'',unit:t.unit??''};});
   ed.then=acts(prop.ast.then);ed.else=acts(prop.ast.else);
   if(!ed.conds.length)ed.conds=[emptyCond()];if(!ed.then.length)ed.then=[emptyAct()];
  }
  this.editor=ed;
 }
 buildProposal(){
  const ed=this.editor,errs=[];
  const atoms=ed.conds.map((c,i)=>{const v=Number(c.value);if(!c.sensor||c.value===''||!Number.isFinite(v))errs.push(`Condition ${i+1}: sensor and number required`);return {op:c.op,left:{kind:'sensor',id:c.sensor},right:{kind:'number',value:v}};});
  const assetTypes={};
  const acts=(list,label)=>list.map((a,i)=>{
   if(!a.actuatorId)errs.push(`${label} ${i+1}: actuator required`);
   const cat=this.actuator(a.actuatorId);const type=cat?.typing?.type||a.type;
   let value;if(type==='binary')value=a.value==='true';else{value=Number(a.value);if(a.value===''||!Number.isFinite(value))errs.push(`${label} ${i+1}: number required`);}
   if(cat&&!cat.typing){
    const t={type};if(type!=='binary'){t.min=Number(a.min);t.max=Number(a.max);t.unit=String(a.unit||'').trim();if(a.min===''||a.max===''||!t.unit)errs.push(`${label} ${i+1}: engine typing needs min, max and unit`);}
    assetTypes[a.actuatorId]=t;
   }
   return {type,actuatorId:a.actuatorId,value};
  });
  const then=acts(ed.then,'THEN'),els=acts(ed.else,'ELSE');
  if(errs.length)throw Object.assign(new Error(errs.slice(0,4).join('; ')),{code:'INCOMPLETE'});
  return {ast:{when:atoms.length===1?atoms[0]:{[ed.mode]:atoms},then,else:els},assetTypes};
 }
 async propose(){
  const r=this.list.rules.items.find(x=>x.ruleId===this.selected);const {ast,assetTypes}=this.buildProposal();
  await this.request('ruleReviewPropose',{kind:'rule',ruleId:r.ruleId,ast,assetTypes,expectedRevision:r.mapping?.revision||0,note:this.note});
  this.message=`Proposal for ${r.ruleId} saved; another reviewer must approve it.`;const msg=this.message;await this.load();this.message=msg;
 }
 async decide(decision){
  const r=this.list.rules.items.find(x=>x.ruleId===this.selected);
  await this.request('ruleReviewDecide',{kind:'rule',ruleId:r.ruleId,decision,expectedRevision:r.mapping.revision,note:this.note});
  this.message=`${r.ruleId} ${decision==='approve'?'approved':'rejected'}. Approved mappings take effect on the next import preview.`;const msg=this.message;await this.load();this.message=msg;
 }
 async priority(label,op){
  const item=this.list.priorityItems.find(x=>x.label===label);
  if(op==='propose'){const v=Number(this.prioDraft[label]);if(!Number.isSafeInteger(v))throw Object.assign(new Error('Enter a whole number'),{code:'INVALID_PRIORITY'});
   await this.request('ruleReviewPropose',{kind:'priority',label,value:v,expectedRevision:item.mapping?.revision||0});}
  else await this.request('ruleReviewDecide',{kind:'priority',label,decision:op,expectedRevision:item.mapping.revision});
  await this.load();
 }
 renderEditor(r){
  const ed=this.editor,sensors=this.catalog?.sensors||[],acts=this.catalog?.actuators||[];
  const canEdit=!!this.stage?.preview?.compilerContext&&this.stage.preview.compilerContext.reason===null;
  const cond=ed.conds.map((c,i)=>`<div class="row"><input list="rr-sensors" placeholder="sensor tag" data-ed="conds.${i}.sensor" value="${esc(c.sensor)}"><select data-ed="conds.${i}.op">${OPS.map(([v,l])=>`<option value="${v}" ${c.op===v?'selected':''}>${l}</option>`).join('')}</select><input type="number" step="any" placeholder="number" data-ed="conds.${i}.value" value="${esc(c.value)}">${ed.conds.length>1?`<button class="link" data-ed-del="conds.${i}">remove</button>`:''}</div>`).join('');
  const actRows=key=>ed[key].map((a,i)=>{
   const cat=this.actuator(a.actuatorId),typed=cat?.typing,type=typed?.type||a.type;
   const hint=cat?.workbookHint?`<span class="hint">Excel hint: ${esc(cat.workbookHint.group)} ${esc(cat.workbookHint.uom)} ${esc(cat.workbookHint.start)}…${esc(cat.workbookHint.end)}</span>`:'';
   const typing=!a.actuatorId?'':typed?`<span class="pill ok">approved type ${esc(typed.type)}${typed.unit?` ${esc(typed.min)}..${esc(typed.max)} ${esc(typed.unit)}`:''}</span>`:
    `<span class="pill warn">no approved engine type</span><select data-ed="${key}.${i}.type">${TYPES.map(t=>`<option ${type===t?'selected':''}>${t}</option>`).join('')}</select>${type==='binary'?'':`<input type="number" step="any" placeholder="min" data-ed="${key}.${i}.min" value="${esc(a.min)}"><input type="number" step="any" placeholder="max" data-ed="${key}.${i}.max" value="${esc(a.max)}"><input placeholder="unit" data-ed="${key}.${i}.unit" value="${esc(a.unit)}">`}`;
   const value=type==='binary'?`<select data-ed="${key}.${i}.value"><option value="true" ${a.value==='true'?'selected':''}>ON / TRUE</option><option value="false" ${a.value==='false'?'selected':''}>OFF / FALSE</option></select>`:`<input type="number" step="any" placeholder="value" data-ed="${key}.${i}.value" value="${esc(a.value)}">`;
   return `<div class="row"><input list="rr-acts" placeholder="actuator tag" data-ed="${key}.${i}.actuatorId" data-redraw value="${esc(a.actuatorId)}"> = ${value} ${typing} ${hint}${(key==='else'||ed[key].length>1)?`<button class="link" data-ed-del="${key}.${i}">remove</button>`:''}</div>`;
  }).join('');
  const m=r.mapping;
  const decide=m&&m.status==='PROPOSED'?(m.canDecide?`<button data-rr="approve" class="primary">Approve</button><button data-rr="reject">Reject</button>`:`<span class="hint">${m.proposedBy===this.list.reviewer.userId?'You proposed this rule; another reviewer must decide (independent review).':m.stale?'The Excel row changed after the proposal; propose again.':''}</span>`):'';
  return `<h4>Typed rule (structured editor)</h4>
   ${ed.origin?`<p class="hint">Pre-filled from: <b>${esc(ed.origin)}</b> (deterministic compiler or stored mapping only; nothing is inferred from the narrative).</p>`:`<p class="hint">No deterministic proposal exists for this narrative. Enter the typed rule from the engineering source (P&amp;ID, cause-and-effect matrix).</p>`}
   <fieldset ${canEdit?'':'disabled'}><legend>IF <select data-ed="mode"><option value="all" ${ed.mode==='all'?'selected':''}>ALL of</option><option value="any" ${ed.mode==='any'?'selected':''}>ANY of</option></select></legend>${cond}<button class="link" data-ed-add="conds">+ condition</button></fieldset>
   <fieldset ${canEdit?'':'disabled'}><legend>THEN</legend>${actRows('then')}<button class="link" data-ed-add="then">+ command</button></fieldset>
   <fieldset ${canEdit?'':'disabled'}><legend>ELSE (optional)</legend>${actRows('else')}<button class="link" data-ed-add="else">+ command</button></fieldset>
   <label class="note">Review note <input data-note value="${esc(this.note)}" maxlength="500" placeholder="source document, reason"></label>
   <div class="actions">${canEdit?`<button data-rr="propose" class="primary">${m?'Propose new version':'Propose typed rule'}</button>`:'<span class="hint">Editing needs a valid engine context (see the banner above).</span>'}${decide}</div>`;
 }
 draw(){
  if(!this.visible){this.shadowRoot.innerHTML='';return;}
  const l=this.list,st=this.stage,ctx=st?.preview?.compilerContext;
  const rules=l?l.rules.items:[];const r=rules.find(x=>x.ruleId===this.selected);
  const ctxBanner=!st?'':!ctx?`<p class="banner bad">Engine context not available (server has no compiler typing hook): rules cannot be validated here.</p>`:
   ctx.reason?`<p class="banner bad">Engine context not ready: <b>${esc(ctx.reason)}</b>${ctx.summary?` — ${esc(JSON.stringify(ctx.summary))}`:''}. Fix the as-built scaffold (machines, sensors, actuators, PLCs) first.</p>`:
   `<p class="banner">Engine context from the trusted as-built: ${ctx.summary.processAreas} areas · ${ctx.summary.machines} machines · ${ctx.summary.sensors} sensors · ${ctx.summary.typedActuators} typed / ${ctx.summary.untypedActuators} untyped actuators · ${ctx.summary.plcs} PLCs</p>`;
  const prio=(l?.priorityItems||[]).map(p=>{const m=p.mapping;return `<tr><td><b>${esc(p.label)}</b></td><td>${p.rules}</td><td>${m?`<span class="pill ${m.status==='APPROVED'?'ok':m.status==='REJECTED'?'bad':'warn'}">${esc(m.status)}</span> ${m.value??''} <span class="hint">by ${esc(m.proposedBy)}</span>`:'<span class="pill warn">NOT DEFINED</span>'}</td>
   <td><input type="number" step="1" min="0" max="1000000" data-prio="${esc(p.label)}" value="${esc(this.prioDraft[p.label]??'')}" placeholder="engine priority"><button data-prio-op="propose" data-label="${esc(p.label)}">Propose</button>${m&&m.status==='PROPOSED'&&m.canDecide?`<button data-prio-op="approve" data-label="${esc(p.label)}" class="primary">Approve</button><button data-prio-op="reject" data-label="${esc(p.label)}">Reject</button>`:''}</td></tr>`;}).join('');
  const rows=rules.map(x=>`<tr class="${x.ruleId===this.selected?'sel':''}" data-pick="${esc(x.ruleId)}"><td>${esc(x.ruleId)}</td><td>${esc(x.plcId)}</td><td>${esc(x.narrative.Rule_Priority)}</td><td>${x.diagnostics.map(d=>`<span class="code ${d.severity}">${esc(d.code)}</span>`).join(' ')}</td><td>${x.mapping?`<span class="pill ${x.mapping.status==='APPROVED'?'ok':x.mapping.status==='REJECTED'?'bad':'warn'}">${esc(x.mapping.status)}</span>${x.mapping.stale?' <span class="pill bad">STALE</span>':''}`:'—'}</td></tr>`).join('');
  const detail=r?`<div class="detail"><h3>${esc(r.ruleId)} <span class="hint">PLC ${esc(r.plcId)}</span></h3>
   <p class="src">Source: <b>${esc(r.source.worksheet)}</b> row <b>${esc(r.source.row)}</b> · row hash <code title="${esc(r.sourceHash)}">${esc(r.sourceHash.slice(0,16))}…</code></p>
   <dl>${NARRATIVE.map(([k,lab])=>`<dt>${lab}</dt><dd>${esc(r.narrative[k])||'<i>empty</i>'}</dd>`).join('')}</dl>
   ${r.mapping?`<p class="hint">Mapping r${r.mapping.revision}: ${esc(r.mapping.status)} · proposed by ${esc(r.mapping.proposedBy)}${r.mapping.approvedBy?` · approved by ${esc(r.mapping.approvedBy)}`:''}${r.mapping.decidedBy&&!r.mapping.approvedBy?` · decided by ${esc(r.mapping.decidedBy)}`:''}${r.mapping.note?` · note: ${esc(r.mapping.note)}`:''}</p>`:''}
   ${this.editor?this.renderEditor(r):''}</div>`:`<div class="detail empty">Select a rule to see the Excel narrative and enter or review its typed form.</div>`;
  this.shadowRoot.innerHTML=`<style>
   :host{position:fixed;inset:0;z-index:2147483000;font:13px/1.4 system-ui,sans-serif;color:#1d2733}
   .back{position:absolute;inset:0;background:rgba(10,20,30,.45)} .win{position:absolute;inset:24px;background:#fff;border-radius:8px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 10px 40px rgba(0,0,0,.3)}
   header{display:flex;gap:12px;align-items:center;padding:10px 16px;background:#123a5a;color:#fff} header h2{margin:0;font-size:16px;flex:1} header button{background:#fff;color:#123a5a}
   .bar{display:flex;gap:12px;align-items:center;padding:8px 16px;border-bottom:1px solid #dde3ea;flex-wrap:wrap}
   .banner{margin:6px 16px;padding:6px 10px;background:#eef6ee;border-left:4px solid #3a8a3a} .banner.bad{background:#fdf0ec;border-color:#c0502a}
   .main{flex:1;display:grid;grid-template-columns:minmax(380px,40%) 1fr;min-height:0} .left{overflow:auto;border-right:1px solid #dde3ea} .right{overflow:auto;padding:0 16px 16px}
   table{border-collapse:collapse;width:100%} td,th{padding:4px 6px;border-bottom:1px solid #eef1f4;text-align:left;vertical-align:top} tr[data-pick]{cursor:pointer} tr.sel{background:#e3eefa}
   .code{font:11px monospace;padding:1px 4px;border-radius:3px;background:#eee;display:inline-block;margin:1px} .code.error{background:#f9d6cc} .code.review{background:#fbeec2}
   .pill{font-size:11px;padding:1px 6px;border-radius:9px;background:#eee} .pill.ok{background:#cfe9cf} .pill.warn{background:#fbeec2} .pill.bad{background:#f9d6cc}
   dl{display:grid;grid-template-columns:150px 1fr;gap:3px 10px;background:#f7f9fb;padding:8px;border-radius:6px} dt{color:#56677a} dd{margin:0;white-space:pre-wrap}
   fieldset{border:1px solid #dde3ea;border-radius:6px;margin:8px 0} .row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:4px 0}
   input,select{font:inherit;padding:3px 5px} input[type=number]{width:90px} input[list]{width:190px}
   button{font:inherit;padding:4px 10px;border:1px solid #9fb0c2;border-radius:4px;background:#f4f6f8;cursor:pointer} button.primary{background:#1f6fb2;color:#fff;border-color:#1f6fb2} button.link{border:0;background:none;color:#1f6fb2;padding:2px}
   .hint{color:#56677a;font-size:12px} .src{margin:4px 0} .actions{display:flex;gap:8px;align-items:center;margin-top:8px} .note{display:block;margin-top:6px} .note input{width:60%}
   .msg{color:#1f6f2f} .err{color:#b3261e;font-weight:600} .empty{padding:24px;color:#56677a} h4{margin:12px 0 4px} section{padding:6px 16px}
   ${CP12_LOADING_STYLE}
  </style><div class="back"></div><div class="win" role="dialog" aria-label="Rule review">
   <header><h2>Rule review — Addendum 2 PLC rules (typed + independently approved)</h2>${l?`<span>Reviewer: ${esc(l.reviewer.username)} (${esc(l.reviewer.role)})</span>`:''}<button data-close>Close</button></header>
   <div class="bar"><label>Workbook <input type="file" accept=".xlsx,.json" data-file ${this.busy?'disabled':''}></label>${st?`<span>${esc(this.fileName)} · scope ${esc(st.scope?.vcppsId)} · sheets ${esc(st.sheets.join(', '))}</span><button data-refresh ${this.busy?'disabled':''}>Re-run preview</button>`:'<span class="hint">Upload the same workbook you import in the wizard. This screen never commits or activates anything.</span>'}
   ${l?`<span><b>${l.summary.rules}</b> rules · <b>${l.summary.validated}</b> compile · <b>${l.summary.blocked}</b> need review</span>`:''}${this.message?`<span class="msg" role="status">${esc(this.message)}</span>`:''}${this.error?`<span class="err" role="alert">${esc(this.error)}</span>`:''}</div>
   ${ctxBanner}
   ${prio?`<section><b>Priority labels the docs do not define</b> <span class="hint">An engineer proposes the numeric engine priority (higher runs first); another reviewer approves.</span><table><tr><th>Label</th><th>Rules</th><th>Status</th><th></th></tr>${prio}</table></section>`:''}
   ${this.busy?(!this.list?loadingPanel({title:this.message||'Loading…',detail:'Waiting for a response from the rule review gateway.',elapsed:elapsedSeconds(this.loadStarted)}):loadingInline({title:this.message||'Loading…',elapsed:elapsedSeconds(this.loadStarted)})):((isTimeoutMessage(this.error)&&!this.list)?timeoutPanel({title:'Rule review request timed out',message:this.error,hint:'Nothing was changed. Reload the page if it has been open for more than 1 hour.'}):'')}
   <div class="main"><div class="left">${l?`<table><tr><th>Rule</th><th>PLC</th><th>Prio</th><th>Why blocked</th><th>Mapping</th></tr>${rows||'<tr><td colspan=5>No blocked rules.</td></tr>'}</table>
    <div class="bar"><button data-page="-1" ${this.offset<=0?'disabled':''}>‹ Prev</button><span>${l.rules.total?`${l.rules.offset+1}–${Math.min(l.rules.offset+l.rules.limit,l.rules.total)} of ${l.rules.total}`:'0'}</span><button data-page="1" ${l.rules.offset+l.rules.limit>=l.rules.total?'disabled':''}>Next ›</button></div>`:'<p class="empty">No preview yet.</p>'}</div>
   <div class="right">${detail}</div></div>
   <datalist id="rr-sensors">${(this.catalog?.sensors||[]).slice(0,5000).map(s=>`<option value="${esc(s)}">`).join('')}</datalist>
   <datalist id="rr-acts">${(this.catalog?.actuators||[]).slice(0,5000).map(a=>`<option value="${esc(a.id)}">`).join('')}</datalist></div>`;
  const $=s=>this.shadowRoot.querySelectorAll(s);
  $('[data-close]').forEach(e=>e.addEventListener('click',()=>this.close()));
  $('[data-file]').forEach(e=>e.addEventListener('change',()=>{const f=e.files&&e.files[0];if(f)this.run('Uploading',()=>this.upload(f));}));
  $('[data-refresh]').forEach(e=>e.addEventListener('click',()=>this.run('Running preview',()=>this.preview())));
  $('[data-page]').forEach(e=>e.addEventListener('click',()=>this.run('Loading',async()=>{this.offset=Math.max(0,this.offset+Number(e.dataset.page)*20);await this.load();})));
  $('[data-pick]').forEach(e=>e.addEventListener('click',()=>{this.select(e.dataset.pick);this.error='';this.message='';this.draw();}));
  $('[data-note]').forEach(e=>e.addEventListener('input',()=>{this.note=e.value;}));
  $('[data-prio]').forEach(e=>e.addEventListener('input',()=>{this.prioDraft[e.dataset.prio]=e.value;}));
  $('[data-prio-op]').forEach(e=>e.addEventListener('click',()=>this.run('Saving',()=>this.priority(e.dataset.label,e.dataset.prioOp))));
  $('[data-rr]').forEach(e=>e.addEventListener('click',()=>this.run('Saving',()=>e.dataset.rr==='propose'?this.propose():this.decide(e.dataset.rr))));
  $('[data-ed]').forEach(e=>e.addEventListener(e.tagName==='SELECT'||e.hasAttribute('data-redraw')?'change':'input',()=>{
   const path=e.dataset.ed.split('.');if(path[0]==='mode'){this.editor.mode=e.value;return;}
   this.editor[path[0]][Number(path[1])][path[2]]=e.value;
   if(e.tagName==='SELECT'||e.hasAttribute('data-redraw')){if(path[2]==='type'&&e.value==='binary'){this.editor[path[0]][Number(path[1])].value='true';}else if(path[2]==='type')this.editor[path[0]][Number(path[1])].value='';this.draw();}
  }));
  $('[data-ed-add]').forEach(e=>e.addEventListener('click',()=>{const k=e.dataset.edAdd;this.editor[k].push(k==='conds'?emptyCond():emptyAct());this.draw();}));
  $('[data-ed-del]').forEach(e=>e.addEventListener('click',()=>{const [k,i]=e.dataset.edDel.split('.');this.editor[k].splice(Number(i),1);this.draw();}));
 }
}
if(!customElements.get('taaib-rule-review'))customElements.define('taaib-rule-review',TaaibRuleReview);
const element=()=>{let el=document.querySelector('taaib-rule-review');if(!el){el=document.createElement('taaib-rule-review');document.body.append(el);}return el;};
window.taaibRuleReview=Object.freeze({open(){element().open();}});
