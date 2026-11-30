import {styles} from './styles.mjs';
import {createUibuilderTransport} from './bridge.mjs';
const VIEWS=['Overview','Semantic Validation','Live Execution','Trace & Diagnostics','Replay & Performance'];
const QS=['overview','validation','live','trace','replay'];
const esc=x=>String(x??'—').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=x=>typeof x==='number'&&Number.isFinite(x)?x.toLocaleString('en-US',{maximumFractionDigits:3}):esc(x);
const pill=x=>`<span class="pill ${esc(x)}">${esc(x||'UNKNOWN')}</span>`;
const metric=(label,value,detail='')=>`<div class="metric"><div class="label">${esc(label)}</div><div class="value">${esc(value)}</div><div class="detail">${esc(detail)}</div></div>`;
const card=(title,body)=>`<section class="card"><h3>${esc(title)}</h3>${body}</section>`;
const kv=(a,b)=>`<div class="kv"><span>${esc(a)}</span><span>${esc(b)}</span></div>`;
const empty=(msg='No committed execution data yet')=>`<div class="empty">${esc(msg)}</div>`;
const table=(cols,rows,emptyText='No records to display')=>rows.length?`<div class="tablewrap"><table><thead><tr>${cols.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(cells=>`<tr>${cells.map(v=>`<td>${v}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`:empty(emptyText);
const button=(id,name,cls='',disabled=false)=>`<button class="btn ${cls}" data-command="${esc(id)}" ${disabled?'disabled':''}>${esc(name)}</button>`;
const status=x=>x?.status||'NOT STARTED';
const rate=m=>`${fmt(m.achievableRate)} ${esc(m.capacityUnit||'units/s')}`;
const EVENT_TYPE_LABEL={ 'actuator-command':'Actuator command','bp-sample':'BP input','machine-state':'Machine state','ambp-failure':'AMBP failure','ambp-recovery':'AMBP recovery','sku-quantity':'SKU production','sku-derived':'Derived SKU','plc-timer':'PLC timer','plc-latch':'PLC latch','sensor-override':'Sensor override'};
const labelType=x=>EVENT_TYPE_LABEL[x]||String(x||'Event').replaceAll('-',' ');
const niceText=x=>typeof x==='object'?JSON.stringify(x):String(x??'—');
function chart(points,field,stroke='#46b9ff'){
 if(!points?.length)return empty('Trends appear after committed scans');
 const values=points.map(p=>Number(p[field]||0)),lo=Math.min(0,...values),hi=Math.max(1,...values),range=hi-lo||1;
 const poly=values.map((v,i)=>`${i*100/Math.max(1,values.length-1)},${95-(v-lo)*86/range}`).join(' ');
 return `<div class="chart"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="${esc(field)} trend"><polyline points="${poly}" fill="none" stroke="${stroke}" stroke-width="1.8" vector-effect="non-scaling-stroke"/></svg></div>`;
}
export class TaaibEngineWorkspace extends HTMLElement{
 constructor(){super();this.attachShadow({mode:'open'});this.view=0;this.transport=null;this.scope=null;this.data={};this.runId='';this.compareRunId='';this.busy=false;this.error='';this.filter='';this.selectedEvent=null;this._timer=null;this._closed=false;}
 configure({transport,scope,runId='',openExistingTab=()=>{},autoRefreshMs=3500}={}){
  if(!transport||typeof transport.request!=='function')throw Error('Engine workspace requires an authorized host transport');
  if(!scope||!scope.tenantId||!scope.vcppsId)throw Error('Engine workspace requires a trusted initial tenant and vCPPS context');
  this.transport=transport;this.scope={tenantId:scope.tenantId,vcppsId:scope.vcppsId};this.runId=runId;this.openExistingTab=openExistingTab;
  this.autoRefreshMs=Math.max(2000,Math.min(30000,autoRefreshMs));this.draw();
  this.refresh().catch(()=>{});
  if(this._timer)clearInterval(this._timer);
  this._timer=setInterval(()=>{if(this.isConnected&&this.view!==1&&!this.busy)this.refresh(true).catch(()=>{});},this.autoRefreshMs);
 }
 disconnectedCallback(){if(this._timer){clearInterval(this._timer);this._timer=null;}}
 connectedCallback(){if(!this.shadowRoot.querySelector('.page'))this.draw();}
 destroy(){this._closed=true;if(this._timer)clearInterval(this._timer);this._timer=null;}
 async request(operation,fields={}){return this.transport.request({operation,...this.scope,...(this.runId?{runId:this.runId}:{}),...fields});}
 async refresh(silent=false){if(!this.transport||this._closed||this.busy)return;
   try{const output=await this.request('uiQuery',{query:QS[this.view],...([1,3].includes(this.view)?(this.view===3?{eventType:this.filter}:{filter:this.filter}):{}) ,...(this.view===4&&this.compareRunId?{compareRunId:this.compareRunId}:{})});
     if(this._closed)return;this.data[QS[this.view]]=output;this.error='';this.draw();
   }catch(e){if(!silent){this.error=`${e.code?e.code+': ':''}${e.message}`;this.draw();}}
 }
 async action(name){if(this.busy||!this.transport)return;
  const run=this.data[QS[this.view]]?.run; const statusNow=run?.status;
  let operation=name,extra={};
  if(name==='validate-current')operation='uiValidateCurrent';
  else if(name==='activate'){
    const cfg=this.data.validation?.configHash;if(!cfg){this.error='Validate and load the latest configuration first.';this.draw();return;}
    operation='activate';extra.expectedConfigHash=cfg;
  }else if(name==='create-run'){
    operation='createRun';if(!this.runId){this.error='Enter a run ID before creating the run.';this.draw();return;}
  }else if(name==='step')extra.count=1;
  else if(name==='verify-replay'){
    operation='replay';extra.toScan=run?.journalLength??0;
  }else if(name==='checkpoint'){
    operation='checkpoint';
  }else if(name==='export'){
    this.exportCurrent();return;
  }else if(name==='open-existing'){
    this.openExistingTab(this.dataset.source||'Rules');return;
  }
  this.busy=true;this.error='';this.draw();let failure='';
  try{
    const result=await this.request(operation,extra);
    if(operation==='replay'){this.replayResult=result;}
    if(operation==='uiValidateCurrent'){this.validationResult=result;}
    if(operation==='checkpoint'){this.checkpointResult=result;}
    if(operation==='activate'){this.view=0;}
    this.data={};
  }catch(e){failure=`${e.code?e.code+': ':''}${e.message}`;}
  finally{this.busy=false;await this.refresh().catch(()=>{this.draw();});if(failure){this.error=failure;this.draw();}}
 }
 exportCurrent(){const payload={exportedAt:new Date().toISOString(),source:'TAAIB Group 2 CP05 UI Builder',scope:this.scope,view:VIEWS[this.view],data:this.data[QS[this.view]]||null};
   const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=`taaib-engine-${QS[this.view]}-${Date.now()}.json`;a.click();URL.revokeObjectURL(url);
 }
 renderOverview(){const d=this.data.overview||{},r=d.run||{},counts=d.counts||{},m=d.machines||[],sk=d.sku||[];
  const total=m.reduce((sum,x)=>sum+(x.achievableRate||0),0);
  const k=[['Engine version',d.capabilityVersion||'—',d.stage||'No configuration'],['Configuration',d.modelVersion||'—',d.configHash?.slice(0,12)||'Not loaded'],['Run status',status(r),r.runId||'No run selected'],['Simulation clock',`${fmt(r.simulationTimeMs||0)} ms`,`${fmt(r.scanId||0)} scans`],['Machine states',fmt(m.length),m.length?'Live statuses and capacity available below':'Awaiting a scan'],['Alerts',fmt((d.latestEvents||[]).filter(e=>/failure|trip/.test(e.type)).length),'Most recent observed events']];
  return `<div class="metrics">${k.map(x=>metric(...x)).join('')}</div>
   <div class="grid left">${card('Execution pipeline & architecture',`<div class="flow">${[['Configured rules','Existing master tabs'],['Rule compiler','Semantic validation'],['PLC / BP / AMBP','Deterministic scan'],['Machine state','Capacity resolution'],['SKU accounting','Same-scan KPI'],['Telemetry','Evidence & Intelligence']].map((x,i)=>`${i?'<span class="arrow">›</span>':''}<div class="step"><strong>${x[0]}</strong><span>${x[1]}</span></div>`).join('')}</div>`)}
   ${card('Run controls',`<div class="row">${button('create-run','Create Run','primary',!!r.runId)}${button('start','Start','positive',status(r)!=='ready')}${button('pause','Pause','',status(r)!=='running')}${button('resume','Resume','',status(r)!=='paused')}${button('stop','Stop','danger',!['ready','running','paused'].includes(status(r)))}</div><div class="row" style="margin-top:10px">${button('validate-current','Validate Configuration')}${button('activate','Activate Version','',!this.data.validation?.validation?.draftReady)}${button('export','Export View')}</div><div class="tabnote">Commands remain simulation-only. A configured host authorization hook governs every action.</div>`)}
   </div><div class="grid cols3">${card('Plant configuration summary',`<div class="cards-mini">${[['PLCs',counts.plcs],['Areas',counts.processAreas],['Machines',counts.machines],['Sensors',counts.sensors],['Actuators',counts.actuators],['BP / AMBP',`${counts.bps||0} / ${counts.ambps||0}`],['Productive SKUs',counts.productiveSkus],['Derived SKUs',counts.derivedSkus]].map(([a,b])=>`<div class="mini"><strong>${esc(b??'—')}</strong><span>${esc(a)}</span></div>`).join('')}</div>`)}
   ${card('Recent execution events',(d.latestEvents||[]).length?d.latestEvents.map(e=>`<div class="event"><div>${esc(e.scanId)}</div><strong>${esc(labelType(e.type))}</strong><div>${esc(e.machineId||e.ruleId||e.skuId||e.sensorId||'Plant')} · ${esc(e.status||e.value||'')}</div></div>`).join(''):empty('No events recorded in this runtime session'))}
   ${card('Existing tabs & governance',`<div class="row">${['Rules','Behavior Profile','AMBP Analytics','SKU','Process Areas'].map(t=>`<button class="btn light" data-master-tab="${esc(t)}">${esc(t)} ↗</button>`).join('')}</div><div class="notice" style="margin-top:13px">Existing tabs remain authoritative. Tenant-scoped, versioned, simulated execution only. No physical PLC writeback.</div>`)}
   </div>`;
 }
 renderValidation(){const d=this.data.validation||{},v=d.validation||{},b=d.bindings||{items:[],total:0};
  const issues=[...(v.issues||[]),...(this.validationResult?.issues||[])];
  return `<div class="metrics">${[
   ['Validation status',v.latestValidationPassed===true?'PASS':v.latestValidationPassed===false?'BLOCKED':'NOT RUN','Current staged configuration'],
   ['Rule coverage',fmt(v.semanticSummary?.ruleCount||d.counts?.rules||0),'Parsed and compiled'],
   ['Bindings',fmt(b.total||0),'Reference graph'],
   ['Issues',fmt(issues.length),'From latest submitted config'],
   ['Cross-PLC / Cross-area',fmt((b.items||[]).filter(x=>x.crossPlc||x.crossArea).length),'Visible current page'],
   ['Activation',v.draftReady&&v.latestValidationPassed?'ELIGIBLE':'NOT ELIGIBLE','Fail closed on errors']].map(x=>metric(...x)).join('')}</div>
   ${card('Semantic validation workspace',`<div class="toolbar">${button('validate-current','Validate & Compile','primary')}${button('activate','Activate Validated Version','positive',!v.draftReady||v.latestValidationPassed!==true)}${button('export','Export Report')}<input class="form" data-filter-input aria-label="Filter binding graph" placeholder="Search rules / assets" value="${esc(this.filter)}"/><button class="btn" data-refresh="1">Search Bindings</button></div><div class="cards-mini">${['Rule semantics','Cross-PLC dependencies','Cross-area references','Symbol thresholds','ELSE branching','BP / AMBP bindings'].map(t=>`<div class="mini"><strong>${esc(t)}</strong><span>Compiler-governed validation</span></div>`).join('')}</div>`)}
   <div class="grid left" style="margin-top:14px">${card(`Reference binding graph (${fmt(b.total)})`,table(['Rule ID','PLC','Reads','Writes'],(b.items||[]).map(x=>[esc(x.ruleId),esc(x.plcId),esc((x.reads||[]).map(r=>r.id).join(', ')),esc((x.writes||[]).map(r=>r.id||r.targetId).join(', '))]),'No configuration compiled yet'))}
   ${card('Validation issues & drill-down',issues.length?table(['Code','Location','Explanation'],issues.slice(0,100).map(e=>[esc(e.code),esc(e.path),esc(e.message)])):empty('No reported issues. A host configuration must still be validated before activation'))}
   </div><div class="notice">Validation and compilation resolve configuration from the existing trusted Smart Manufacturing master-data source. Browser-supplied definitions are never treated as authoritative.</div>`;
 }
 renderLive(){const d=this.data.live||{},r=d.run||{},m=d.machines||[],points=d.points||[];
  const unavailable=m.filter(x=>['UNAVAILABLE','TRIPPED'].includes(x.status)).length;
  return `<div class="metrics">${[['Run status',status(r),r.runId||'No selected run'],['Simulation clock',`${fmt(r.simulationTimeMs||0)} ms`,`${fmt(r.scanId||0)} scans`],['Machine states',fmt(m.length),`${unavailable} unavailable/tripped`],['PLC evaluations',fmt(d.ruleEvaluations?.length||0),'Latest committed scan'],['SKU outputs',fmt(d.sku?.length||0),'Productive + derived'],['Outbox pending',fmt(r.telemetry?.pending||0),'Bounded, requires host ACK']].map(x=>metric(...x)).join('')}</div>
  <div class="grid left">${card('Plant live state',m.length?`<div class="states">${m.map(x=>`<div class="state ${esc((x.status||'').toLowerCase())}"><strong>● ${esc(x.machineId)}</strong><div class="rate">${rate(x)}</div>${pill(x.status)}<div class="subline">${esc((x.causes||[]).map(c=>c.kind).join(', ')||'No active constraints')}</div></div>`).join('')}</div>`:empty('Create and start a run, then commit at least one scan'))}
  ${card('Run & scan controls',`<div class="row">${button('create-run','Create','',!!r.runId)}${button('start','Start','positive',status(r)!=='ready')}${button('pause','Pause','',status(r)!=='running')}${button('resume','Resume','',status(r)!=='paused')}${button('stop','Stop','danger',!['ready','running','paused'].includes(status(r)))}${button('step','Step Cycle','primary',status(r)!=='running')}</div><div class="notice" style="margin-top:16px">This seed exposes a governed Step Cycle action. Automated scan scheduling must be bound to Marek’s existing simulation-clock orchestration; browser polling does not advance plant state.</div>${kv('Tenant',d.scope?.tenantId)}${kv('vCPPS',d.scope?.vcppsId)}${kv('Run ID',r.runId)}${kv('Scan period',r.periodMs?`${r.periodMs} ms`:'—')}`)}
  </div><div class="grid cols2">${card('Live PLC rule evaluations',table(['Rule','PLC','Branch','Matched'],(d.ruleEvaluations||[]).map(x=>[esc(x.ruleId),esc(x.plcId),esc(x.branch),pill(x.matched?'TRUE':'FALSE')]),'Awaiting a scan'))}
  ${card('Current SKU ledger',table(['SKU','Kind','Value','Unit'],(d.sku||[]).map(x=>[esc(x.id),esc(x.kind),fmt(x.kind==='productive'?x.cumulative:x.value),esc(x.unit)]),'No SKU state yet'))}</div>
  <div class="grid cols3">${card('Recent throughput trend',chart(points,'throughput'))}${card('Execution request latency',chart(points,'latencyMs','#a6b7ff'))}${card('Scan event volume',chart(points,'eventCount','#4dd9b1'))}</div>`;
 }
 renderTrace(){const d=this.data.trace||{},records=d.events?.items||[];
  const selection=this.selectedEvent&&records.find(x=>x.id===this.selectedEvent)||records[0];
  const summary=e=>e?[kv('Event ID',e.id),kv('Type',labelType(e.type)),kv('Scan',e.scanId),kv('Simulation timestamp',`${e.simTimeMs} ms`),kv('Asset',e.machineId||e.actuatorId||e.sensorId||e.skuId||e.ruleId||'—')].join(''):empty('Select a trace event');
  return `<div class="metrics">${[['Trace events',fmt(d.events?.total||0),'Bounded session retention'],['Current scan',fmt(d.run?.scanId||0),'Selected run'],['Event classes',fmt(d.eventTypes?.length||0),'Observed during execution'],['AMBP events',fmt(records.filter(e=>e.type?.startsWith('ambp')).length),'Visible current page'],['Machine transitions',fmt(records.filter(e=>e.type==='machine-state').length),'Visible current page'],['Evidence status','SIMULATED','Deterministic, governed']].map(x=>metric(...x)).join('')}</div>
    <div class="grid left">${card('Execution trace timeline',records.length?`<div class="timeline">${records.slice(0,8).reverse().map(e=>`<div class="box"><strong>Scan ${esc(e.scanId)} · ${esc(labelType(e.type))}</strong>${esc(e.machineId||e.ruleId||e.skuId||e.sensorId||e.actuatorId||'Plant')}<div class="subline">${esc(e.status||e.value||e.achievableRate||'')}</div></div>`).join('')}</div>`:empty('No runtime trace yet; step an active run to generate events'))}
    ${card('Root-cause explorer',`<div class="toolbar"><select class="form" data-event-type aria-label="Event type"><option value="">All event types</option>${(d.eventTypes||[]).map(x=>`<option value="${esc(x)}" ${this.filter===x?'selected':''}>${esc(labelType(x))}</option>`).join('')}</select><button class="btn" data-refresh="1">Refresh</button>${button('export','Export Evidence')}</div><div class="notice">Sensor/BP → PLC command → machine or AMBP consequence → SKU impact. Events are observed engine records, not AI-generated explanations.</div>`)}
    </div><div class="grid left">${card('Diagnostic events',table(['Scan','Type','Source','Effect'],records.map(e=>[esc(e.scanId),`<button class="muted-link" data-event-id="${esc(e.id)}">${esc(labelType(e.type))}</button>`,esc(e.ruleId||e.bpProfileId||e.ambpProfileId||e.machineId||'Engine'),esc(e.status||e.value||e.achievableRate||e.quantity||e.rate||'—')]),'No trace events'))}
    ${card('Selected event & linked evidence',`${summary(selection)}<h4>Structured source evidence</h4><pre class="subline" style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(selection?JSON.stringify(selection,null,2):'No event selected')}</pre><div class="notice">Full historical trace retrieval and retention require the existing durable telemetry pipeline (CP06 integration).</div>`)}
    </div>`;
 }
 renderReplay(){const d=this.data.replay||{},run=d.run||{},a=d.runA,b=d.runB;
  const as=new Map((a?.sku||[]).map(x=>[x.id,x])); const bs=new Map((b?.sku||[]).map(x=>[x.id,x]));
  const rows=[...new Set([...as.keys(),...bs.keys()])].map(id=>{const x=as.get(id),y=bs.get(id);const v=t=>t?.kind==='derived'?t.value:t?.cumulative;return [esc(id),esc(x?.unit||y?.unit),fmt(v(x)),fmt(v(y)),typeof v(x)==='number'&&typeof v(y)==='number'?fmt(v(y)-v(x)):'—'];});
  return `<div class="metrics">${[['Replay run',run.runId||'—',status(run)],['Configuration',d.modelVersion||'—',d.configHash?.slice(0,12)||'—'],['Journal length',fmt(run.journalLength||0),'Committed input records'],['Verification',this.replayResult?.match===true?'MATCH':'NOT VERIFIED',`${fmt(this.replayResult?.verifiedScans||0)} scans checked`],['Avg latency',fmt((d.points||[]).length?d.points.reduce((a,p)=>a+p.latencyMs,0)/d.points.length:0)+' ms','UI-observed scan latency'],['Telemetry pending',fmt(run.telemetry?.pending||0),'Requires trusted durable ACK']].map(x=>metric(...x)).join('')}</div>
  <div class="grid left">${card('Scenario replay & comparison',`<div class="toolbar">${button('verify-replay','Verify deterministic replay','primary',!(run.journalLength>0))}${button('checkpoint','Save checkpoint','',!run.runId)}${button('export','Export Run Report')}</div>${this.replayResult?`<div class="notice">Replay result: ${esc(this.replayResult.match?'MATCH':'MISMATCH')} over ${fmt(this.replayResult.verifiedScans)} scans; original run unchanged.</div>`:empty('Replay verification is available once scans have been committed')}<h4>Compare run</h4><div class="toolbar"><input class="form" data-compare-run placeholder="Other run ID (same tenant/vCPPS)" value="${esc(this.compareRunId)}"/><button class="btn" data-refresh="1">Compare</button></div>${table(['SKU','Unit','Run A','Run B','Delta B-A'],rows,'No matching SKU output')}</div>`)}
  ${card('Version & recovery context',`${kv('Engine capability',d.capabilityVersion)}${kv('Configuration hash',d.configHash?.slice(0,24)||'—')}${kv('Run ID',run.runId)}${kv('Scan ID',run.scanId)}${kv('Replay verified',this.replayResult?.match===true?'Yes':'No')}${kv('Checkpoint',this.checkpointResult?.scanId??'Not requested')}<div class="notice warn" style="margin-top:15px">A saved checkpoint is available only if Marek configures the trusted server-side recovery store. In-memory history is bounded.</div>`)}
  </div><div class="grid cols3">${card('Scan duration',chart(d.points,'latencyMs','#91b4ff'))}${card('Throughput history',chart(d.points,'throughput','#2ed7c3'))}${card('Event volume',chart(d.points,'eventCount','#ffba61'))}</div>
  ${card('Input journal & hash evidence',table(['Scan ID','State hash','Sensor overrides'],(d.journal?.items||[]).map(x=>[esc(x.scanId),esc(x.stateHash?.slice(0,30)),esc(x.sensorUpdateCount)]),'No committed journal entries'))}`;
 }
 draw(){const runId=this.runId;
  const body=[()=>this.renderOverview(),()=>this.renderValidation(),()=>this.renderLive(),()=>this.renderTrace(),()=>this.renderReplay()][this.view]();
  this.shadowRoot.innerHTML=`<style>${styles}</style><section class="page ${this.busy?'loading':''}" aria-label="Execution Engine workspace"><div class="head"><div><div class="title">⚙ Execution Engine</div><div class="subtitle">Generalized PLC / BP / AMBP execution · Smart Manufacturing / Node-RED UI Builder</div></div><div class="headright"><span class="chip">SIMULATION ONLY</span><span class="chip ${this.error?'bad':'good'}">${this.error?'Action requires attention':this.transport?'Host transport connected':'Not connected'}</span><input class="form" aria-label="Run ID" data-run-input placeholder="Run ID" value="${esc(runId)}"/><button class="btn" data-refresh="1">↻ Refresh</button></div></div>
    <div class="subtitle">Tenant: <strong>${esc(this.scope?.tenantId||'Not assigned')}</strong> · vCPPS: <strong>${esc(this.scope?.vcppsId||'Not assigned')}</strong> · No physical PLC writeback · Existing tabs remain authoritative</div>
    <nav class="tabs" aria-label="Execution Engine workspace views">${VIEWS.map((name,i)=>`<button data-view="${i}" class="${this.view===i?'active':''}" ${this.view===i?'aria-current="page"':''}>${esc(name)}</button>`).join('')}</nav>
    <div class="errorline" role="alert">${esc(this.error)}</div>${body}<div class="footer">TAAIB–vCPPS • Group 2 CP05 seed • Readiness: host integration and end-to-end non-regression qualification pending • No demonstration values presented as real telemetry</div></section>`;
  this.shadowRoot.querySelectorAll('[data-view]').forEach(el=>el.addEventListener('click',()=>{this.view=Number(el.dataset.view);this.error='';this.draw();this.refresh().catch(()=>{})}));
  this.shadowRoot.querySelectorAll('[data-command]').forEach(el=>el.addEventListener('click',()=>this.action(el.dataset.command)));
  this.shadowRoot.querySelectorAll('[data-refresh]').forEach(el=>el.addEventListener('click',()=>this.refresh().catch(()=>{})));
  this.shadowRoot.querySelector('[data-run-input]')?.addEventListener('change',e=>{this.runId=e.target.value.trim();this.data={};this.refresh().catch(()=>{})});
  this.shadowRoot.querySelector('[data-filter-input]')?.addEventListener('change',e=>{this.filter=e.target.value;this.refresh().catch(()=>{})});
  this.shadowRoot.querySelector('[data-event-type]')?.addEventListener('change',e=>{this.filter=e.target.value;this.refresh().catch(()=>{})});
  this.shadowRoot.querySelector('[data-compare-run]')?.addEventListener('change',e=>{this.compareRunId=e.target.value.trim();this.refresh().catch(()=>{})});
  this.shadowRoot.querySelectorAll('[data-event-id]').forEach(el=>el.addEventListener('click',()=>{this.selectedEvent=el.dataset.eventId;this.draw();}));
  this.shadowRoot.querySelectorAll('[data-master-tab]').forEach(el=>el.addEventListener('click',()=>this.openExistingTab(el.dataset.masterTab)));
 }
}
if(!customElements.get('taaib-engine-workspace'))customElements.define('taaib-engine-workspace',TaaibEngineWorkspace);
export function mountEngineWorkspace(container,{uibuilder,transport,scope,runId='',onOpenExistingTab=()=>{},autoRefreshMs=3500}={}){
 if(!container||typeof container.appendChild!=='function')throw Error('Pass an existing Smart Manufacturing tab content container');
 const ownsTransport=!transport;const connection=transport||createUibuilderTransport(uibuilder);
 const widget=document.createElement('taaib-engine-workspace');container.appendChild(widget);
 widget.configure({transport:connection,scope,runId,openExistingTab:onOpenExistingTab,autoRefreshMs});
 return {element:widget,destroy(){widget.destroy();widget.remove();if(ownsTransport)connection.close()}};
}
