import {renderExtendedView} from './nextgen-cp121-extensions.mjs';
import {CP12_LOADING_STYLE,loadingPanel as sharedLoadingPanel,loadingInline,timeoutPanel as sharedTimeoutPanel,elapsedSeconds} from './cp12-loading.mjs';
/* TAAIB–vCPPS CP08 | Five additive Smart Manufacturing operator workbenches.
 * Uses the EXISTING UIBUILDER socket/session and server-scoped read-model gateway.
 * Original editor, Execution Engine, Dashboard, virtual clock, PLC scheduler and writer are untouched.
 * Production metrics are NEVER synthesized on the client. CSS motion is driven ONLY by
 * trusted fresh HOST_COMMITTED rates. Synthetic fixtures are exclusive to offline browser tests.
 */
const VIEWS=[['u1','Multi-Stream Production','Network, conservation and resources'],['u2','Hybrid Process Orchestration','Procedures, event timeline and reservations'],['u3','Distributed PLC Assurance','Controllers, signals and causal decisions'],['u4','Model Fidelity & Calibration','Observed behavior, holdout and model cards'],['u5','Scenario Laboratory','Governed branches, jobs and economic evidence']];
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=x=>typeof x==='number'&&Number.isFinite(x)?new Intl.NumberFormat(undefined,{maximumFractionDigits:3}).format(x):'—';
const units=(x,u)=>`${fmt(x)} ${esc(u||'')}`;
const CLASS_MAP={RUNNING:'good',COMPLETE:'good',APPROVED:'good',VALIDATED:'good',DENIED:'bad',BLOCKED:'bad',FAULT:'bad',FAULTED:'bad',FAILED:'bad',CP08_TIMEOUT:'bad',TIMEOUT:'bad',STALE:'warn',PENDING:'warn',HOLD:'warn',PAUSED:'warn',CANCELLED:'warn',LOADING:'warn',CONNECTING:'warn',NOT_INDEPENDENTLY_VALIDATED:'warn'};
const pill=x=>`<span class="status ${CLASS_MAP[String(x).toUpperCase()]||'neutral'}">${esc(x||'UNKNOWN')}</span>`;
const label=(x,fallback='Unnamed')=>esc(x?.label||x?.name||x?.id||fallback);
const noData=(message='No revision-qualified evidence for this selection.')=>`<section class="empty"><span class="emptyicon" aria-hidden="true">◇</span><strong>Evidence unavailable</strong><p>${esc(message)}</p><p>The existing simulator continues to operate. This view does not generate replacement plant values.</p></section>`;
const loadingPanel=(elapsed=0)=>sharedLoadingPanel({title:'Loading evidence…',detail:'Waiting for a response from the evidence gateway. This view does not invent values.',elapsed});
const timeoutPanel=(message='The evidence gateway did not respond in time.')=>sharedTimeoutPanel({title:'Evidence request timed out',message,hint:'No values were invented. Use Refresh evidence to try again.'});
const isEpochMs=t=>Number.isFinite(t)&&t>=1e12&&t<1e14;
const fmtClock=t=>{const d=new Date(t);return Number.isNaN(d.getTime())?'—':d.toLocaleTimeString(undefined,{hour12:false,hour:'2-digit',minute:'2-digit',second:'2-digit'});};
const fmtDay=t=>{const d=new Date(t);return Number.isNaN(d.getTime())?'—':d.toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'});};
const sameLocalDay=(a,b)=>{const da=new Date(a),db=new Date(b);return da.getFullYear()===db.getFullYear()&&da.getMonth()===db.getMonth()&&da.getDate()===db.getDate();};
const fmtTimeRange=(a,b)=>{if(!isEpochMs(a)||!isEpochMs(b))return `${String(a)} — ${String(b)}`;return sameLocalDay(a,b)?`${fmtClock(a)} — ${fmtClock(b)}`:`${fmtDay(a)} ${fmtClock(a)} — ${fmtDay(b)} ${fmtClock(b)}`;};
const table=(columns,rows,empty='No records in this authorized snapshot.')=>{
 if(!rows?.length)return noData(empty);
 return `<div class="table-scroll"><table><thead><tr>${columns.map(x=>`<th scope="col">${esc(x[0])}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${columns.map(x=>`<td>${x[1](r)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
};
const safeAttr=x=>esc(x);
// Records from the CP12.2 simulation evidence reader carry these provenance markers.
const isSimulation=(m)=>m?.aasRevision==='SIMULATION-UNAPPROVED'&&m?.commitVerified!==true;
const current=(s)=>{const m=s?.meta;if(!m?.canAnimate||m.stale||m.source!=='HOST_COMMITTED'||m.commitVerified!==true)return false;const observed=Date.parse(m.observedAt);return Number.isFinite(observed)&&Date.now()-observed<=Math.max(1000,Math.min(120000,Number(m.maxAgeMs)||15000));};
function title(heading,subtitle){return `<div class="section-heading"><div><h2>${esc(heading)}</h2><p>${esc(subtitle)}</p></div></div>`;}
function compact(r,fields){return fields.filter(f=>r[f]!==undefined).map(f=>`${f}: ${typeof r[f]==='number'?fmt(r[f]):esc(r[f])}`).join(' · ');}
function metric(k,v,description){return `<article class="metric"><span>${esc(k)}</span><strong>${v}</strong><small>${esc(description||'')}</small></article>`;}
function renderStreamGraph(d,meta,motion){
 const ins=d.inputs||[],outs=d.outputs||[];
 if(!ins.length||!outs.length)return noData('A process stream graph requires actual input and output projections.');
 const inShown=ins.slice(0,5),outShown=outs.slice(0,5),height=Math.max(300,95+Math.max(inShown.length,outShown.length)*65);
 const maxRate=Math.max(1,...[...ins,...outs].map(x=>Math.abs(Number(x.rate)||0)));
 const entries=[];
 const processLabel=Array.isArray(d.groups)&&d.groups.length===1?label(d.groups[0]):'Selected process area';
 const y=(i,n)=>65+(i+1)*(height-100)/(n+1);
 inShown.forEach((r,i)=>{const yy=y(i,inShown.length),stroke=Math.max(1.5,Math.min(10,Math.abs(Number(r.rate)||0)/maxRate*10));
  entries.push(`<rect x="15" y="${yy-24}" width="152" height="49" rx="8" class="stream-box"/><text x="26" y="${yy-5}" class="g-name">${label(r).slice(0,25)}</text><text x="26" y="${yy+13}" class="g-value">${units(r.quantity,r.unit)}</text>`);
  entries.push(`<path d="${r.reversed&&r.rate<0?`M335 ${height/2} C255 ${height/2},235 ${yy},167 ${yy}`:`M167 ${yy} C235 ${yy},255 ${height/2},335 ${height/2}`}" stroke="#26a7b7" stroke-width="${stroke}" marker-end="url(#cp08arrow)" class="stream-path ${motion&&r.rate!==0?'pulse':''}"/>`);
 });
 outShown.forEach((r,i)=>{const yy=y(i,outShown.length),stroke=Math.max(1.5,Math.min(10,Math.abs(Number(r.rate)||0)/maxRate*10));
  entries.push(`<path d="${r.reversed&&r.rate<0?`M660 ${yy} C580 ${yy},558 ${height/2},500 ${height/2}`:`M500 ${height/2} C558 ${height/2},580 ${yy},660 ${yy}`}" stroke="${r.kind==='BYPRODUCT'||r.kind==='SCRAP'?'#b98545':'#55d7af'}" stroke-width="${stroke}" marker-end="url(#cp08arrow)" class="stream-path ${motion&&r.rate!==0?'pulse':''}"/>`);
  entries.push(`<rect x="660" y="${yy-24}" width="190" height="49" rx="8" class="stream-box"/><text x="673" y="${yy-5}" class="g-name">${label(r).slice(0,27)}</text><text x="673" y="${yy+13}" class="g-value">${units(r.quantity,r.unit)}</text>`);
 });
 return `<div class="diagram" role="img" aria-label="Committed material stream directions and reported quantities; full accessible table follows"><svg viewBox="0 0 870 ${height}" width="100%" height="${height}" aria-hidden="true"><defs><marker id="cp08arrow" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto"><path d="M0 0 L6 3 L0 6" fill="none" stroke="#5db3c0" stroke-width="1"/></marker></defs>${entries.join('')}<rect x="335" y="${height/2-50}" width="165" height="100" rx="14" class="process-box"/><text x="418" y="${height/2-12}" text-anchor="middle" class="process-title">${processLabel.slice(0,22)}</text><text x="418" y="${height/2+12}" text-anchor="middle" class="process-sub">${esc(meta.aasRevision||'AAS unverified').slice(0,22)}</text><text x="418" y="${height/2+31}" text-anchor="middle" class="process-sub">${esc(meta.lifecycle)}</text></svg></div><p class="footnote">Visual movement is ${motion?'enabled by recent committed rates':'stopped (paused, stale, uncommitted or no approved rate)'}. Arrows summarize this selected process area, not a whole-plant model.</p>`;
}
function renderU1(s,motion){const d=s.data,m=s.meta,inp=d.inputs||[],out=d.outputs||[],groups=d.groups||[],balances=d.balances||[];
 return `${title('Multi-Stream Production & Resource Flow','Independently accounted incoming materials, products, byproducts, WIP and inherited machine groups.')}
 <div class="metrics">${metric('Input streams',esc(inp.length),'Distinct recorded material ports')}${metric('Output streams',esc(out.length),'Not a same-SKU split assumption')}${metric('Machine groups',esc(groups.length),'Inherited approved group IDs')}${metric('Balance checks',esc(balances.length),'By compatible unit/dimension')}</div>
 <section class="surface"><h3>Directional material network</h3>${renderStreamGraph(d,m,motion)}</section>
 <div class="pair"><section class="surface"><h3>Inputs — actual source accounts</h3>${table([['Input',r=>label(r)],['SKU / material',r=>esc(r.materialId||r.sku||'—')],['Quantity',r=>units(r.quantity,r.unit)],['Rate',r=>units(r.rate,r.rateUnit||r.unit)],['Account',r=>esc(r.accountId||'—')]],inp)}</section>
 <section class="surface"><h3>Products, co-products, scrap and return</h3>${table([['Output',r=>label(r)],['Type',r=>esc(r.kind||'UNSPECIFIED')],['SKU',r=>esc(r.sku||r.materialId||'—')],['Quantity',r=>units(r.quantity,r.unit)],['Rate',r=>units(r.rate,r.rateUnit||r.unit)]],out)}</section></div>
 <div class="pair"><section class="surface"><h3>Material and energy balances</h3>${table([['Dimension',r=>esc(r.dimension||'—')],['Residual',r=>units(r.residual,r.unit)],['Tolerance',r=>units(r.tolerance,r.unit)],['Outcome',r=>pill(Math.abs(r.residual)<=Math.abs(Number(r.tolerance)||0)?'VALIDATED':'BLOCKED')]],balances,'No dimension-compatible balance evidence available.')}</section>
 <section class="surface"><h3>Shared group capacity and bottlenecks</h3>${table([['Group',r=>label(r)],['Used',r=>units(r.used,r.unit)],['Capacity',r=>units(r.capacity,r.unit)],['Utilization',r=>`${fmt(r.utilization)}%`],['State',r=>pill(r.status)]],groups)}</section></div>`;
}
function renderU2(s){const d=s.data;const events=(d.events||[]).slice().sort((a,b)=>(a.at||0)-(b.at||0)||String(a.id).localeCompare(b.id));
 const min=Math.min(...events.map(e=>e.at||0),0),max=Math.max(...events.map(e=>e.at||0),1),span=Math.max(1,max-min);
 const line=events.length?`<div class="timeline" aria-label="Virtual time event positions">${events.slice(0,70).map((e,i)=>`<div title="${safeAttr((e.type||'EVENT')+' at '+fmt(e.at))}" class="tick" style="left:${Math.max(1,Math.min(98,(e.at-min)/span*95+2))}%;top:${7+i%3*17}px}"></div>`).join('')}<div class="timebase">Virtual ${fmt(min)} → ${fmt(max)}</div></div>`:noData('No approved events in this virtual time window.');
 return `${title('Hybrid Process Orchestration & Event Flow','Node-RED-owned virtual time, approved recipe phases, equipment reservations and process-event causality.')}
 <div class="metrics">${metric('Phases',esc((d.phases||[]).length),'Recorded recipe states')}${metric('Events',esc(events.length),'Deterministic ordering')}${metric('Resource claims',esc((d.reservations||[]).length),'Explicit reservations')}${metric('Queues',esc((d.queues||[]).length),'Bounded WIP and lots')}</div>
 <section class="surface"><h3>Process & event timeline</h3>${line}</section>
 <div class="pair"><section class="surface"><h3>Recipe phases</h3>${table([['Equipment / phase',r=>label(r)],['Phase',r=>pill(r.phase||r.status)],['Started',r=>esc(r.startedAt??'—')],['Remaining',r=>units(r.remaining,r.timeUnit)],['Prerequisite',r=>esc(r.permissive||'—')]],d.phases||[])}</section>
 <section class="surface"><h3>Shared-resource reservations</h3>${table([['Resource',r=>label(r)],['Owner',r=>esc(r.owner||'—')],['Start',r=>fmt(r.start)],['End',r=>fmt(r.end)],['Status',r=>pill(r.status)]],d.reservations||[])}</section></div>
 <div class="pair"><section class="surface"><h3>Ordered procedure events</h3>${table([['Virtual time',r=>fmt(r.at)],['Event',r=>label(r)],['Type',r=>esc(r.type)],['Result',r=>pill(r.status||r.result)]],events)}</section>
 <section class="surface"><h3>Queues and buffers</h3>${table([['Buffer',r=>label(r)],['Occupancy',r=>units(r.quantity,r.unit)],['Capacity',r=>units(r.capacity,r.unit)],['State',r=>pill(r.status)]],d.queues||[])}</section></div>`;
}
function renderU3(s){const d=s.data;return `${title('Distributed PLC & Control Assurance','Virtual-only controller communication, source attribution, interlocks, watchdogs and command arbitration.')}
 <div class="metrics">${metric('Controllers',esc((d.controllers||[]).length),'Timing profiles')}${metric('Observed signals',esc((d.signals||[]).length),'TTL and delivery evidence')}${metric('Interlocks',esc((d.interlocks||[]).length),'Approved assertions')}${metric('Commands',esc((d.commands||[]).length),'Grant / rejection traces')}</div>
 <div class="pair"><section class="surface"><h3>Controller topology and timing</h3>${table([['PLC',r=>label(r)],['Scan period',r=>units(r.scanPeriodMs,'ms')],['Phase offset',r=>units(r.phaseOffsetMs,'ms')],['Status',r=>pill(r.status)]],d.controllers||[])}</section>
 <section class="surface"><h3>Signal provenance, age & delivery</h3>${table([['Signal',r=>label(r)],['Source',r=>esc(r.producer||'—')],['Age',r=>units(r.ageMs,'ms')],['TTL',r=>units(r.ttlMs,'ms')],['Status',r=>pill(r.status)]],d.signals||[])}</section></div>
 <div class="pair"><section class="surface"><h3>Interlock / permissive decisions</h3>${table([['Assertion',r=>label(r)],['Rule',r=>esc(r.ruleId||'—')],['Result',r=>pill(r.status)],['Reason',r=>esc(r.reason||'—')]],d.interlocks||[])}</section>
 <section class="surface"><h3>Command arbitration & causality</h3>${table([['Command',r=>label(r)],['Controller',r=>esc(r.controllerId||'—')],['Result',r=>pill(r.status)],['Causal evidence',r=>esc(r.reason||r.ruleId||'—')]],d.commands||[])}</section></div>
 <section class="surface"><h3>Virtual fault campaigns</h3>${table([['Fault',r=>label(r)],['Target',r=>esc(r.targetId||'—')],['Type',r=>esc(r.type||'—')],['Status',r=>pill(r.status)],['Evidence',r=>esc(r.reason||'—')]],d.faults||[])}</section>
 <p class="footnote warn">Control-assurance evidence is virtual only. No screen implies safety certification or permission to command physical equipment.</p>`;}
function chartSeries(series){const out=[];
 for(const s of series||[]){const observed=s.observed||[],pred=s.predicted||[];const pts=[...observed,...pred];if(pts.length<2)continue;
  const minX=Math.min(...pts.map(p=>p.t)),maxX=Math.max(...pts.map(p=>p.t)),minY=Math.min(...pts.map(p=>p.v)),maxY=Math.max(...pts.map(p=>p.v)),dx=Math.max(1,maxX-minX),dy=Math.max(1,maxY-minY);
  const poly=arr=>arr.map(p=>`${40+(p.t-minX)/dx*730},${193-(p.v-minY)/dy*150}`).join(' ');
  out.push(`<div class="chart"><h4>${esc(s.label||s.id)} <small>${esc(s.unit)}</small></h4><svg viewBox="0 0 810 220" role="img" aria-label="Observed versus simulated time-series graph"><path d="M40 20V194H775" stroke="#49647e" fill="none"/><polyline points="${poly(observed)}" fill="none" stroke="#3edcc0" stroke-width="3"/><polyline points="${poly(pred)}" fill="none" stroke="#e3ab53" stroke-width="2" stroke-dasharray="7 5"/><text x="50" y="209" fill="#95b6ca" font-size="13">${esc(fmtTimeRange(minX,maxX))} · ${esc(s.unit)} · observed (teal) / model (amber)</text></svg></div>`);
 }
 return out.length?out.join(''):noData('Observed and simulated series must be provided with matching units and timestamps.');
}
function renderU4(s){const d=s.data;return `${title('Model Fidelity & Calibration Workbench','Observed-versus-simulated trends, independent holdout, per-output residuals and approved model provenance.')}
 <section class="surface"><h3>Observed vs simulated signals</h3>${chartSeries(d.series||[])}</section>
 <section class="surface"><h3>Model cards and holdout evidence</h3>${table([['Model',r=>label(r)],['Stream / group',r=>esc(r.streamId||r.groupId||'—')],['MAE',r=>fmt(r.mae)],['RMSE',r=>fmt(r.rmse)],['Holdout',r=>pill(r.holdoutStatus)],['Credibility',r=>pill(r.credibility||'NOT_INDEPENDENTLY_VALIDATED')],['Revision',r=>esc(r.modelRevision||'—')]],d.models||[])}</section>
 <p class="footnote">A fit to synthetic or training-only observations is NOT independently validated. This view cannot silently promote model parameters.</p>`;}
function renderU5(s){const d=s.data;const econ=d.economics;
 return `${title('Scenario Laboratory & Decision Intelligence','Immutable baseline branches, isolated Python jobs, stream impacts and sourced economic assumptions.')}
 <div class="metrics">${metric('Branches',esc((d.branches||[]).length),'Approved baseline variants')}${metric('Jobs',esc((d.jobs||[]).length),'Durable analysis evidence')}${metric('Model revision',esc(s.meta.aasRevision),'Pinned AAS identity')}${metric('Economics',econ?.approved?'SOURCED':'UNQUALIFIED','Never assumed ERP accounting')}</div>
 <div class="pair"><section class="surface"><h3>Immutable scenario tree</h3><div class="branch-root">Baseline <span>${esc(d.baselineId||s.meta.commitId)}</span></div><div class="branches">${(d.branches||[]).length?(d.branches||[]).map(r=>`<div class="branch"><strong>${label(r)}</strong>${pill(r.status)}<small>${esc(r.interventionSummary||r.description||'No intervention summary')}</small></div>`).join(''):noData('No approved scenario branches are available.')}</div></section>
 <section class="surface"><h3>Branch and operating KPI comparison</h3>${table([['Scenario',r=>label(r)],['Product mix',r=>esc(r.productMix||'—')],['WIP delta',r=>units(r.wipDelta,r.unit)],['Group capacity',r=>units(r.groupUsed,r.groupUnit)],['Risk',r=>pill(r.riskStatus||'UNKNOWN')]],d.branches||[])}</section></div>
 <div class="pair"><section class="surface"><h3>Scenario and calibration job queue</h3>${table([['Job',r=>label(r)],['Kind',r=>esc(r.type||'SCENARIO')],['Trials',r=>esc(r.trialsCompleted===undefined?'—':`${r.trialsCompleted}/${r.trialsTotal??'?'}`)],['Status',r=>pill(r.status)]],d.jobs||[])}</section>
 <section class="surface"><h3>Economic evidence</h3>${econ?.approved?`<p>Currency: <strong>${esc(econ.currency)}</strong></p><p>Approved source: <strong>${esc(econ.sourceRef)}</strong></p>${table([['Stream / KPI',r=>label(r)],['Amount',r=>units(r.value,r.unit)],['Status',r=>pill(r.status)]],econ.kpis||[],'No approved economic KPIs provided.')}`:noData('No approved ERP/ISG or reviewed economic source. No prices or margins are inferred.')}</section></div>
 <p class="footnote">Scenario results never modify live WIP/SKU, production events, AAS structure, ERP accounting or physical equipment.</p>`;}
const V_RENDER={u1:renderU1,u2:renderU2,u3:renderU3,u4:renderU4,u5:renderU5};
class TaaibOperatorWorkbench extends HTMLElement{
 constructor(){super();this.attachShadow({mode:'open'});this.open=false;this.eligible=false;this.view='u1';this.areaId=null;this.manifest=null;this.viewData=null;this.status='CONNECTING';this.error='';this.paused=false;this.motionOff=false;this.pending=new Map();this.seq=0;this.dead=false;this.busy=false;this.requestEpoch=0;this.connected=false;this.candidate='';this.analysisMessage='';this.lastResponse=0;this.nextCursor=null;this.moreBusy=false;this.loadStarted=0;this.loadTimer=null;}
 connectedCallback(){this.dead=false;console.info('[taaib-cp122] operator workbenches launcher mounted');this.draw();this.reply=msg=>{if(this.dead||msg?.topic!=='taaib.operator.reply'||!msg.payload)return;const p=msg.payload,entry=this.pending.get(p.requestId);if(!entry)return;this.pending.delete(p.requestId);clearTimeout(entry.timer);p.ok?entry.resolve(p.result):entry.reject(Object.assign(new Error(p.error?.message||'Evidence unavailable'),{code:p.error?.code||'CP08_UNAVAILABLE'}));};
  if(typeof window.uibuilder?.onChange==='function'){
    this.unsubscribe=window.uibuilder.onChange('msg',this.reply);
    this.connectionUnsubscribe=window.uibuilder.onChange('ioConnected',c=>{this.connected=!!c;if(c)this.loadManifest();else{this.status='DISCONNECTED';this.draw();}});
    // Existing application starts UIBUILDER; do not start a competing socket.
    this.connected=true;this.loadManifest();
  }else{this.status='UNAVAILABLE';this.draw();}
  this.timer=setInterval(()=>{if(!this.dead && this.open&&!this.paused&&this.connected){this.loadView();}},12000);
  this.visibility=()=>{if(!document.hidden&&this.open&&!this.paused&&this.connected)this.loadView();};document.addEventListener('visibilitychange',this.visibility);
  this.keyListener=e=>{if(e.key==='Escape'&&this.open){this.open=false;this.draw();this.focusLauncher();}};document.addEventListener('keydown',this.keyListener);
 }
 disconnectedCallback(){this.dead=true;clearInterval(this.timer);this.stopLoadTick();document.removeEventListener('visibilitychange',this.visibility);document.removeEventListener('keydown',this.keyListener);this.pending.forEach(p=>{clearTimeout(p.timer);p.reject(new Error('Operator view closed'));});this.pending.clear();for(const cb of [this.unsubscribe,this.connectionUnsubscribe]){if(typeof cb==='function')try{cb();}catch(_){}}}
 elapsedSec(){return this.loadStarted?Math.max(0,Math.floor((Date.now()-this.loadStarted)/1000)):0;}
 ensureLoadTick(){if(this.loadTimer||this.dead)return;this.loadTimer=setInterval(()=>{if(this.dead||!(this.busy||this.pending.size||this.moreBusy)){this.stopLoadTick();return;}const n=String(this.elapsedSec());this.shadowRoot.querySelectorAll('[data-elapsed]').forEach(el=>{el.textContent=n;});},250);}
 stopLoadTick(){if(this.loadTimer){clearInterval(this.loadTimer);this.loadTimer=null;}}
 beginLoad(){if(!this.loadStarted)this.loadStarted=Date.now();this.busy=true;if(!this.viewData)this.status='LOADING';this.ensureLoadTick();this.draw();}
 endLoad(epoch){if(epoch!==undefined&&epoch!==this.requestEpoch)return;this.busy=false;this.loadStarted=0;this.stopLoadTick();this.draw();}
 request(operation,fields={}){if(!window.uibuilder?.send)return Promise.reject(new Error('UI Builder session unavailable'));const requestId=`op08.${Date.now().toString(36)}.${++this.seq}`;
  return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(requestId);reject(Object.assign(new Error('Scoped evidence request timed out'),{code:'CP08_TIMEOUT'}));},14000);
   this.pending.set(requestId,{timer,resolve,reject});try{window.uibuilder.send({topic:'taaib.operator.request',payload:{requestId,operation,...fields}});}catch(e){clearTimeout(timer);this.pending.delete(requestId);reject(e);}
  });}
 async loadManifest(){const epoch=++this.requestEpoch;this.beginLoad();
  try{const manifest=await this.request('manifest');if(epoch!==this.requestEpoch)return;this.eligible=true;this.manifest=manifest;
  if(!this.areaId||!manifest.areas.some(a=>a.id===this.areaId))this.areaId=manifest.areas[0]?.id||null;
  this.status=manifest.stale?'STALE':'READY';this.error='';if(this.open&&this.areaId&&this.connected)await this.loadView({force:true});else this.endLoad(epoch);}
  catch(e){if(epoch!==this.requestEpoch)return;this.eligible=e.code==='CP08_NOT_MAPPED';this.status=e.code==='CP08_TIMEOUT'?'CP08_TIMEOUT':e.code==='CP08_NOT_MAPPED'?'NEEDS_MAPPING':'DENIED';this.error=e.message;this.endLoad(epoch);}}
 async loadView(opts={}){if(!this.open||!this.areaId||!this.connected)return;if(this.busy&&!opts.force)return;const view=this.view,areaId=this.areaId,epoch=++this.requestEpoch;this.beginLoad();
  try{const res=await this.request('view',{view,areaId,take:40});if(epoch!==this.requestEpoch||view!==this.view||areaId!==this.areaId)return;
   this.viewData=res;this.nextCursor=res.record?.paging?.nextCursor||null;this.lastResponse=Date.now();this.status=res.meta.stale?'STALE':'READY';this.error='';}
  catch(e){if(epoch!==this.requestEpoch)return;this.viewData=null;this.status=e.code==='CP08_NO_DATA'?'NO_DATA':e.code||'UNAVAILABLE';this.error=e.message;}
  finally{this.endLoad(epoch);}}
 async action(op){if(op==='nextPage'){await this.loadMore();return;}if(op==='pause'){this.paused=!this.paused;if(!this.paused)this.loadView();this.draw();return;}
  if(op==='motion'){this.motionOff=!this.motionOff;this.draw();return;}
  if(op==='export'){if(!this.viewData)return;const blob=new Blob([JSON.stringify(this.viewData.record,null,2)],{type:'application/json'});const u=URL.createObjectURL(blob);const a=document.createElement('a');a.href=u;a.download=`taaib-${this.view}-sanitized-projection.json`;a.click();URL.revokeObjectURL(u);return;}
  if(op==='refresh'){await this.loadView();return;}
  if(op==='submitAnalysis'||op==='cancelAnalysis'){
    const view=this.view;if(!['u4','u5'].includes(view))return;
    try{if(op==='submitAnalysis'&&!window.confirm('Submit a reviewed, isolated non-production analysis? This does not activate production or physical equipment.'))return;
     const result=await this.request(op,{view,candidateId:this.candidate,confirmed:op==='submitAnalysis',jobId:this.candidate});
     this.analysisMessage=`${result.status} · ${result.jobId}`;await this.loadView();}
    catch(e){this.analysisMessage=`${e.code||'DENIED'}: ${e.message}`;this.draw();}
  }
 }
 async loadMore(){if(!this.nextCursor||this.moreBusy||!this.viewData)return;
  const old=this.viewData,view=this.view,areaId=this.areaId,cursor=this.nextCursor;
  this.moreBusy=true;if(!this.loadStarted)this.loadStarted=Date.now();this.ensureLoadTick();this.draw();try{
    const next=await this.request('view',{view,areaId,take:40,cursor});
    if(this.view!==view||this.areaId!==areaId||this.viewData!==old) return;
    const a=old.record,b=next.record;
    for(const k of ['tenantId','vcppsId'])if(a.scope[k]!==b.scope[k])throw Error('Cross-scope continuation refused');
    for(const k of ['configHash','commitId','aasRevision','epoch','sequence'])if(a.meta[k]!==b.meta[k])throw Error('Revision-changed continuation refused; refresh');
    const combined=structuredClone(a);
    for(const [k,v] of Object.entries(b.data||{})){
      if(Array.isArray(v)){
       const initial=combined.data[k]||[],keys=new Set(initial.map(x=>x.id));
       combined.data[k]=initial.concat(v.filter(x=>!keys.has(x.id))).slice(0,2000);
      }
    }
    this.viewData={...old,record:combined};this.nextCursor=b.paging?.nextCursor||null;
  }catch(e){this.error=e.message;this.nextCursor=null;}finally{this.moreBusy=false;if(!this.busy&&!this.pending.size){this.loadStarted=0;this.stopLoadTick();}this.draw();}
 }
 focusLauncher(){this.shadowRoot.querySelector('[data-launch]')?.focus();}
 setView(view){if(!V_RENDER[view])return;this.view=view;this.viewData=null;this.nextCursor=null;this.error='';this.loadView({force:true});}
 renderContent(){const waiting=!!(this.busy||this.pending.size),elapsed=this.elapsedSec();
  if(waiting&&!this.viewData)return loadingPanel(elapsed);
  if(!this.manifest){if(this.status==='CP08_TIMEOUT')return timeoutPanel(this.error||'The evidence gateway did not respond in time.');if(this.status==='CONNECTING'&&!this.error)return loadingPanel(elapsed);return noData(this.error||'Evidence unavailable / not mapped.');}
  if(!this.areaId)return noData('There are no authorized process areas in the scoped plant evidence manifest.');
  if(!this.viewData)return this.status==='CP08_TIMEOUT'?timeoutPanel(this.error||'The evidence gateway did not respond in time.'):noData(this.error||'Awaiting source-verified evidence.');
  const s=this.viewData,meta=s.meta||{},sim=isSimulation(meta),motion=this.connected&&this.status==='READY'&&current(s)&&!this.motionOff&&!this.paused&&!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const refreshBar=(waiting||this.moreBusy)?loadingInline({title:'Loading evidence…',elapsed}):'';
  return `${refreshBar}<div class="context"><div><small>Data source</small><strong>${esc(meta.source)}</strong></div><div><small>Lifecycle</small>${pill(meta.lifecycle)}</div><div><small>AAS revision</small><strong>${esc(meta.aasRevision)}</strong></div><div><small>Committed sequence</small><strong>${sim?'none (simulation)':`${esc(meta.epoch)}/${esc(meta.sequence)}`}</strong></div><div><small>Observed at</small><strong>${esc(meta.observedAt)}</strong></div><div><small>Freshness</small>${pill(meta.stale?'STALE':'CURRENT')}</div></div>
  ${meta.stale?'<p class="banner warn">This evidence is stale. Flow animation is stopped. Historical values are not presented as live.</p>':''}
  ${sim?`<p class="banner warn" data-simulation="1"><strong>SIMULATION · UNAPPROVED</strong> — read-only values from the running vCPPS simulator (PLC Logic), last written ${esc(meta.observedAt)}. Not plant evidence: no approved AAS revision, commit or run sequence exists, nothing is verified, and flow motion stays off.</p>`:''}
  ${meta.source==='NONLIVE_TEST'?'<p class="banner warn">NONLIVE TEST DATA — not independently validated plant evidence.</p>':''}
  ${V_RENDER[this.view]({...s.record,meta},motion)}
  ${renderExtendedView(this.view,{...s.record,meta},motion)}`;
 }
 draw(){this.style.display='block';const open=this.open;
  this.shadowRoot.innerHTML=`<style>
  :host{position:fixed;right:18px;bottom:78px;z-index:2147483000;color:#eaf6ff;font-family:Inter,system-ui,sans-serif;font-size:14px}*{box-sizing:border-box}button,select,input{font:inherit}button{cursor:pointer;border-radius:8px;border:1px solid #365b78;background:#173a56;color:#edf9ff;padding:9px 13px}button:focus-visible,select:focus-visible,input:focus-visible{outline:3px solid #3fd6c7;outline-offset:2px}button:disabled{opacity:.45;cursor:not-allowed}button:hover:not(:disabled){border-color:#4fd1ce;background:#1d4b66}
  .launch{background:#0d314a;color:#fff;border:1px solid #42c9ca;box-shadow:0 7px 22px #0007;font-weight:650}.overlay{position:fixed;inset:2.5vh 2.5vw;background:#09192a;color:#e4f2ff;border:1px solid #325572;border-radius:15px;box-shadow:0 14px 65px #000a;display:flex;flex-direction:column;overflow:hidden;min-width:0}
  .top{padding:14px 20px;background:linear-gradient(100deg,#0c2843,#0c2038);border-bottom:1px solid #284d6b;display:flex;align-items:center;gap:16px;flex-wrap:wrap}.brand{font-weight:750;letter-spacing:.04em;color:#4fe0d0}.headlabel{font-size:19px;font-weight:720;flex:1;min-width:250px}.tiny{color:#a9bfd1;font-size:12px}.close{min-width:88px}.tabbar{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));border-bottom:1px solid #2a4c65;background:#0b253e}.tabbar button{border:0;border-right:1px solid #29455b;border-radius:0;background:transparent;padding:13px 9px;text-align:left;font-size:13px;min-height:68px}.tabbar button.active{background:#174666;box-shadow:inset 0 3px #40d2c3}.tabbar button small{display:block;color:#aec2d2;margin-top:3px;font-size:10px}.toolbar{display:flex;gap:12px;align-items:center;flex-wrap:wrap;border-bottom:1px solid #233f58;padding:10px 18px;background:#102b45}.toolbar select,.toolbar input{background:#0d2136;color:#e5f5fe;border:1px solid #3c5c76;border-radius:7px;padding:9px;max-width:290px}.toolbar label{display:flex;gap:8px;align-items:center}.spacer{flex:1}.body{overflow:auto;flex:1;padding:20px;background:#091c30}.body h2{font-size:21px;margin:0 0 5px}.body h3{font-size:15px;margin:0 0 16px}.body h4{font-size:13px;margin:0 0 8px}.body p{line-height:1.55}.section-heading{display:flex;align-items:center;justify-content:space-between;margin-bottom:15px}.section-heading p{color:#a9c1d6;margin:0}.context{display:grid;grid-template-columns:repeat(6,minmax(90px,1fr));gap:9px;margin:0 0 14px}.context>div{padding:11px;background:#112e48;border:1px solid #2d526c;border-radius:8px;min-width:0}.context small,.metric span,.metric small{display:block;color:#9dbad0;font-size:11px;margin-bottom:5px}.context strong{font-size:12px;overflow-wrap:anywhere}.metrics{display:grid;grid-template-columns:repeat(4,minmax(140px,1fr));gap:12px;margin-bottom:14px}.metric{background:#112c45;border:1px solid #2c5370;border-radius:9px;padding:15px}.metric strong{display:block;font-size:24px;line-height:1.35;font-variant-numeric:tabular-nums;color:#fff;margin:8px 0}.metric small{margin-top:3px}.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin-bottom:14px}.surface{background:#0f2942;border:1px solid #2c4d67;border-radius:10px;padding:15px;margin-bottom:14px;min-width:0}.table-scroll{max-height:360px;overflow:auto}table{border-collapse:collapse;width:100%;font-size:12px;min-width:450px}td,th{text-align:left;padding:10px 9px;border-bottom:1px solid #2b455c;vertical-align:top}th{color:#8acccf;position:sticky;top:0;background:#14314a}td{color:#e0edf7;font-variant-numeric:tabular-nums}.status{display:inline-flex;padding:3px 7px;border-radius:20px;font-size:10px;font-weight:760;border:1px solid #4f6980;white-space:nowrap}.status.good{border-color:#278e73;background:#0e4c41;color:#98efcf}.status.bad{border-color:#a45b66;background:#602b3e;color:#ffbec9}.status.warn{border-color:#a78547;background:#594321;color:#f8d998}.status.neutral{background:#203e58}.diagram{overflow:auto;background:radial-gradient(circle at center,#153e58,#0b2239);border-radius:8px}.diagram svg{min-width:560px}.stream-box{fill:#11354f;stroke:#47839b;stroke-width:1.4}.process-box{fill:#13526a;stroke:#44d7ca;stroke-width:2}.g-name{font:600 13px system-ui,sans-serif;fill:#e9fbff}.g-value{font:12px system-ui,sans-serif;fill:#9bcbe0}.process-title{font:600 16px system-ui,sans-serif;fill:white}.process-sub{font:12px system-ui,sans-serif;fill:#acdfec}.stream-path{fill:none;stroke-linecap:round;opacity:.8}.stream-path.pulse{stroke-dasharray:10 8;animation:move 1.3s linear infinite}@keyframes move{to{stroke-dashoffset:-36}}.footnote{font-size:12px;color:#a6bbce}.footnote.warn,.banner.warn{color:#f5d58f}.empty{padding:32px 15px;text-align:center;border:1px dashed #4b6880;border-radius:9px;color:#b5cadb;background:#102b43}.emptyicon{font-size:32px;display:block;color:#46c3c4}.banner{padding:12px;border-left:4px solid #bb8b46;background:#49341d;margin:0 0 14px}.timeline{height:100px;position:relative;background:linear-gradient(90deg,#163047 0%,#132c46 100%);border:1px solid #37617b;border-radius:8px;margin-bottom:10px}.timebase{position:absolute;left:14px;bottom:10px;color:#9bbcd0}.tick{position:absolute;width:9px;height:24px;border-radius:3px;background:#36cec8;box-shadow:0 0 7px #25c6c655}.chart{background:#092239;border:1px solid #325169;border-radius:8px;padding:12px;margin-bottom:14px}.chart svg{width:100%;height:auto;max-height:260px}.branch-root{background:#17455f;border:1px solid #39b9b8;padding:15px;border-radius:8px;font-weight:bold}.branch-root span{display:block;color:#90cfcf;font-size:11px;font-weight:normal;margin-top:5px}.branches{padding:12px 0 0 18px;border-left:2px solid #2b6e7b;margin-left:18px}.branch{padding:12px;border:1px solid #34586d;background:#14354d;border-radius:8px;margin:10px 0}.branch strong{display:block;margin-bottom:7px}.branch small{display:block;margin-top:6px;color:#abc5d5}.foot{padding:10px 18px;background:#102a41;display:flex;align-items:center;gap:10px;border-top:1px solid #2a4963;flex-wrap:wrap}.foot .hint{font-size:11px;color:#b1c6d6}.error{color:#ffb1bc}.action-msg{color:#a4e5d0}.pill{border-radius:18px;padding:6px 10px;border:1px solid #386078;color:#afcddd;font-size:11px}${CP12_LOADING_STYLE}
  @media(max-width:1100px){.context{grid-template-columns:repeat(3,1fr)}.metrics{grid-template-columns:repeat(2,1fr)}.pair{grid-template-columns:1fr}}
  @media(max-width:700px){.overlay{inset:1vh 1vw}.tabbar{display:flex;overflow:auto}.tabbar button{min-width:170px}.context{grid-template-columns:repeat(2,1fr)}.toolbar{padding:8px}.body{padding:10px}.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}
  @media(prefers-reduced-motion:reduce){.stream-path.pulse,.loading-spinner,.loading-bar{animation:none!important}.loading-bar{width:100%;opacity:.55}*{scroll-behavior:auto!important}}
  </style><button class="launch" data-launch="1" aria-expanded="${open}">Five Advanced Operator Workbenches</button>
  ${open?`<section class="overlay" role="dialog" aria-label="TAAIB next-generation Smart Manufacturing operator workbenches" aria-modal="true"><header class="top"><div class="brand">TAAIB / vCPPS</div><div class="headlabel">Smart Manufacturing · Operator Workbenches <span class="pill">CP12.2 WP04</span></div><div class="tiny">Evidence-led · Server-authorized · No duplicate production runtime</div><button class="close" data-close="1" aria-label="Close operator workbenches">Close ×</button></header>
  <nav class="tabbar" role="tablist" aria-label="Five operator workbenches">${VIEWS.map(([id,name,sub])=>`<button role="tab" data-view="${id}" aria-selected="${this.view===id}" class="${this.view===id?'active':''}">${esc(id.toUpperCase())} · ${esc(name)}<small>${esc(sub)}</small></button>`).join('')}</nav>
  <section class="toolbar"><label>Process area<select data-area="1" aria-label="Process area">${(this.manifest?.areas||[]).map(a=>`<option value="${safeAttr(a.id)}" ${this.areaId===a.id?'selected':''}>${esc(a.name)}</option>`).join('')}</select></label><button data-action="refresh" ${this.busy?'disabled':''}>Refresh evidence</button><button data-action="pause">${this.paused?'Resume updates':'Pause updates'}</button><button data-action="motion">${this.motionOff?'Enable motion':'Freeze motion'}</button><button data-action="export" ${!this.viewData?'disabled':''}>Export scoped JSON</button><button data-action="nextPage" ${!this.nextCursor||this.moreBusy?'disabled':''}>Next area chunk</button><span class="spacer"></span>${pill(this.status)}<small class="tiny">${this.busy||this.pending.size||this.moreBusy?`Loading evidence… <span data-elapsed>${this.elapsedSec()}</span> s`:this.lastResponse?'Last verified '+new Date(this.lastResponse).toLocaleTimeString():'No scoped evidence yet'}</small></section>
  <main class="body">${this.renderContent()}</main>
  <footer class="foot"><span class="hint">Node-RED clock + host-owned commit only · Virtual assurance · Read-only evidence</span>${['u4','u5'].includes(this.view)?`<span class="spacer"></span><label>Approved analysis candidate ID <input data-candidate="1" placeholder="Host-approved ID" maxlength="128" value="${esc(this.candidate)}"></label><button data-action="submitAnalysis" ${!(this.manifest?.capabilities?.['analysis'+this.view.toUpperCase()])?'disabled title="Host analysis not authorized"':''}>Run isolated analysis</button><button data-action="cancelAnalysis" ${!this.candidate?'disabled':''}>Request job cancellation</button>`:''}${this.analysisMessage?`<span class="action-msg" role="status">${esc(this.analysisMessage)}</span>`:''}</footer></section>`:''}`;
  const q=this.shadowRoot;
  q.querySelector('[data-launch]')?.addEventListener('click',()=>{this.open=!this.open;this.draw();if(this.open)this.loadView();});
  q.querySelector('[data-close]')?.addEventListener('click',()=>{this.open=false;this.draw();this.focusLauncher();});
  q.querySelectorAll('[data-view]').forEach(b=>{b.addEventListener('click',()=>this.setView(b.dataset.view));b.addEventListener('keydown',e=>{if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();const i=VIEWS.findIndex(v=>v[0]===this.view);this.setView(VIEWS[(i+(e.key==='ArrowRight'?1:4))%5][0]);this.shadowRoot.querySelector('[data-view="'+this.view+'"]')?.focus();}});});
  q.querySelector('[data-area]')?.addEventListener('change',e=>{this.areaId=e.target.value;this.viewData=null;this.nextCursor=null;this.error='';this.loadView({force:true});});
  q.querySelectorAll('[data-action]').forEach(b=>b.addEventListener('click',()=>this.action(b.dataset.action)));
  q.querySelector('[data-candidate]')?.addEventListener('change',e=>{this.candidate=e.target.value;});
 }
}
if(!customElements.get('taaib-operator-workbenches'))customElements.define('taaib-operator-workbenches',TaaibOperatorWorkbench);
const mount=()=>{if(!document.querySelector('taaib-operator-workbenches'))document.body.appendChild(document.createElement('taaib-operator-workbenches'));};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount);else mount();
