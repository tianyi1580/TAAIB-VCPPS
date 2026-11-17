import {renderVerifiedNetwork,renderVerifiedTransfers,branchCoverage,renderBranchCoverage} from './verified-topology.mjs';
/* TAAIB CP12.1 additive wireframe-completeness extension.
 * Only consumes revision-qualified, sanitized projection fields accepted by
 * operator-projections-v2. DOES NOT calculate or fabricate industrial metrics.
 * Existing CP08 panels are retained; this renders the additional information
 * required by Blueprint v3.0, or an explicit source-not-mapped state.
 */
const escapeHtml=x=>String(x??'—').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=x=>typeof x==='number'&&Number.isFinite(x)?new Intl.NumberFormat('en-US',{maximumFractionDigits:3}).format(x):'—';
const isEpochMs=t=>Number.isFinite(t)&&t>=1e12&&t<1e14;
const fmtClock=t=>{const d=new Date(t);return Number.isNaN(d.getTime())?'—':d.toLocaleTimeString(undefined,{hour12:false,hour:'2-digit',minute:'2-digit',second:'2-digit'});};
const fmtDay=t=>{const d=new Date(t);return Number.isNaN(d.getTime())?'—':d.toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'});};
const sameLocalDay=(a,b)=>{const da=new Date(a),db=new Date(b);return da.getFullYear()===db.getFullYear()&&da.getMonth()===db.getMonth()&&da.getDate()===db.getDate();};
const fmtTimeRange=(a,b)=>{if(!isEpochMs(a)||!isEpochMs(b))return `${fmt(a)} — ${fmt(b)}`;return sameLocalDay(a,b)?`${fmtClock(a)} — ${fmtClock(b)}`:`${fmtDay(a)} ${fmtClock(a)} — ${fmtDay(b)} ${fmtClock(b)}`;};
const unit=(n,u)=>n===null||n===undefined?'—':`${fmt(n)} ${escapeHtml(u||'')}`;
const L=(x,k='label')=>escapeHtml(x?.[k]||x?.id||'Unnamed');
const status=v=>`<span class="cx-status ${/^(GOOD|OK|VALIDATED|RUNNING|APPROVED|ACTIVE|PASS)$/i.test(v)?'pass':/^(BLOCKED|FAILED|DENIED|FAULT|CONFLICT|REJECTED)$/i.test(v)?'fail':'wait'}">${escapeHtml(v||'UNVERIFIED')}</span>`;
const missing=(name)=>`<div class="cx-empty" role="status">${escapeHtml(name)}: source adapter not mapped or no approved evidence in this scope. No substitute figure is generated.</div>`;
const heading=(title,sub='')=>`<header class="cx-head"><div><h3>${escapeHtml(title)}</h3><small>${escapeHtml(sub)}</small></div></header>`;
const section=(title,content,sub='')=>`<article class="cx-card">${heading(title,sub)}${content}</article>`;
const table=(cols,rows,label)=>!rows?.length?missing(label):`<div class="cx-scroll"><table><thead><tr>${cols.map(c=>`<th>${escapeHtml(c[0])}</th>`).join('')}</tr></thead><tbody>${rows.slice(0,600).map(r=>`<tr>${cols.map(c=>`<td>${c[1](r)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const metric=(r)=>`<div class="cx-kpi"><small>${L(r)}</small><strong>${r.value===null||r.value===undefined?'—':typeof r.value==='number'?fmt(r.value):escapeHtml(r.value)} <span>${escapeHtml(r.unit||'')}</span></strong><em>${status(r.status||'MEASURED')} ${escapeHtml(r.window||'')}</em><small class="cx-source">${escapeHtml(r.sourceRef||'')}</small></div>`;
const required=(data,labels)=>{
 const rows=data.metrics||[];
 return `<div class="cx-metrics">${labels.map(([id,title])=>{
  const m=rows.find(r=>r.id===id);
  return m?metric(m):`<div class="cx-kpi cx-unmapped"><small>${escapeHtml(title)}</small><strong>—</strong><em>NEEDS SOURCE MAPPING</em></div>`;
 }).join('')}</div>`;
};
const axes=(w=760,h=225)=>`<path d="M42 12 V${h-28} H${w-12}" fill="none" stroke="#47637d" stroke-width="1.5"/>`;
function plotSeries(series,{bands=false}={}){
 if(!series?.length)return missing('Trend/evidence chart');
 return series.slice(0,8).map(s=>{
  const pts=(s.points||[]).filter(p=>Number.isFinite(p.t)&&Number.isFinite(p.v));
  if(pts.length<2)return missing('Series '+(s.label||s.id));
  const all=[...pts.flatMap(p=>[p.v,...(bands?[p.lower??p.v,p.upper??p.v]:[])])];
  const minX=Math.min(...pts.map(p=>p.t)),maxX=Math.max(...pts.map(p=>p.t)),minY=Math.min(...all),maxY=Math.max(...all),dx=Math.max(1,maxX-minX),dy=Math.max(1e-9,maxY-minY);
  const xy=(p,y=p.v)=>[45+(p.t-minX)/dx*675,192-(y-minY)/dy*158];
  const line=pts.map(p=>xy(p).map(v=>v.toFixed(2)).join(',')).join(' ');
  const band=bands&&pts.every(p=>Number.isFinite(p.lower)&&Number.isFinite(p.upper))?`<polygon fill="#218ca244" stroke="none" points="${[...pts.map(p=>xy(p,p.upper)),...pts.slice().reverse().map(p=>xy(p,p.lower))].map(x=>x.join(',')).join(' ')}"/>`:'';
  return `<div class="cx-chart"><strong>${L(s)} · ${escapeHtml(s.unit||'')}</strong><svg viewBox="0 0 760 225" width="100%" role="img" aria-label="Measured ${escapeHtml(s.label||s.id)} line trend with ${bands?'available approved uncertainty band':'source evidence'}">${axes()}${band}<polyline fill="none" stroke="#45d5c1" stroke-width="2.5" points="${line}"/><text x="45" y="215" fill="#abc9d9" font-size="12">${escapeHtml(fmtTimeRange(minX,maxX))} · ${fmt(minY)} to ${fmt(maxY)} ${escapeHtml(s.unit||'')}</text></svg></div>`;
 }).join('');
}
function bars(rows){
 if(!rows?.length)return missing('Machine or buffer utilization');
 return rows.slice(0,40).map(r=>{
  const ratio=Number.isFinite(r.utilization)?r.utilization:Number.isFinite(r.quantity)&&Number.isFinite(r.capacity)&&r.capacity>0?100*r.quantity/r.capacity:null;
  return `<div class="cx-bar"><span>${L(r)}</span><div class="cx-track"><div style="width:${ratio===null?0:Math.min(100,Math.max(0,ratio))}%"></div></div><strong>${ratio===null?'—':fmt(ratio)+'%'}</strong>${status(r.status)}</div>`;
 }).join('');
}
function gantt(rows){
 if(!rows?.length)return missing('Resource/recipe Gantt schedule');
 const good=rows.filter(r=>Number.isFinite(r.start)&&Number.isFinite(r.end)&&r.end>=r.start);
 if(!good.length)return missing('Verified resource start/end time window');
 const min=Math.min(...good.map(r=>r.start)),max=Math.max(...good.map(r=>r.end)),span=Math.max(1,max-min);
 return `<div class="cx-gantt">${good.slice(0,50).map(r=>`<div class="cx-gantt-row"><span>${L(r)}</span><div class="cx-gantt-track"><i style="left:${((r.start-min)/span*100).toFixed(2)}%;width:${Math.max(.6,(r.end-r.start)/span*100).toFixed(2)}%;background:${/CIP|CLEAN/i.test(r.phase)?'#d7a655':/FAULT|BLOCK/i.test(r.status)?'#be777b':'#37bfb1'}"></i></div><b>${escapeHtml(r.phase||r.status||'—')}</b></div>`).join('')}<p class="cx-note">Node-RED virtual time ${fmt(min)}–${fmt(max)} · no independent event clock</p></div>`;
}
function processInset(streams,motion){
 const ins=(streams||[]).filter(x=>x.direction==='INPUT'),out=(streams||[]).filter(x=>x.direction==='OUTPUT');
 if(ins.length<2||out.length<2)return missing('Control-linked process inset requires ≥2 distinct inputs and ≥2 outputs');
 return `<div class="cx-inset"><div><b>Input materials</b>${ins.slice(0,8).map(r=>`<p>${L(r)} · ${unit(r.quantity,r.unit)}</p>`).join('')}</div><div class="cx-mid ${motion?'cx-moving':''}">Controlled<br>process</div><div><b>Output streams</b>${out.slice(0,8).map(r=>`<p>${L(r)} · ${unit(r.quantity,r.unit)}</p>`).join('')}</div></div>`;
}
function topology(nodes,edges){
 if(!nodes?.length)return missing('PLC/control network topology');
 const maxNodes=nodes.slice(0,24),ids=new Map(maxNodes.map((x,i)=>[x.id,i])),entries=[];
 const pos=i=>[70+(i%6)*147,53+Math.floor(i/6)*98];
 for(const l of (edges||[]).slice(0,80)){
  if(!ids.has(l.sourceId)||!ids.has(l.targetId))continue;
  const [x,y]=pos(ids.get(l.sourceId)),[xx,yy]=pos(ids.get(l.targetId));
  entries.push(`<path d="M${x} ${y} L${xx} ${yy}" stroke="${l.status==='STALE'?'#d49d5e':'#38c5b7'}" fill="none" stroke-width="2"/><text x="${(x+xx)/2}" y="${(y+yy)/2-5}" fill="#a4c3d9" font-size="11">${l.latencyMs===undefined?'':fmt(l.latencyMs)+' ms'}</text>`);
 }
 for(let i=0;i<maxNodes.length;i++){
  const [x,y]=pos(i),r=maxNodes[i];entries.push(`<rect x="${x-50}" y="${y-25}" width="110" height="52" rx="8" stroke="${r.status==='RUNNING'?'#43cba9':'#d09e64'}" fill="#123d58"/><text x="${x-40}" y="${y-3}" fill="#e8f9fc" font-size="12">${L(r).slice(0,17)}</text><text x="${x-40}" y="${y+15}" fill="#a2c6d9" font-size="10">${escapeHtml(r.kind||'PLC')} ${escapeHtml(r.status||'')}</text>`);
 }
 return `<div class="cx-graph"><svg viewBox="0 0 960 ${95+Math.ceil(maxNodes.length/6)*97}" role="img" aria-label="Inter-controller topology with delivery latency and status">${entries.join('')}</svg></div>`;
}
function renderU1(d,motion){
 return `${required(d,[['productionRate','Production rate'],['wip','Work in process'],['yield','Yield'],['scrapRate','Scrap / byproduct'],['energy','Energy'],['capacity','Available capacity'],['bottleneck','Bottleneck'],['inventory','Inventory']])}
 <div class="cx-two">${section('Machine-group process network',renderVerifiedNetwork(d,motion),'Actual inherited physical bindings; no phantom assets')}${section('Machine and buffer utilization',bars([...(d.machineCells||[]),...(d.buffers||[])]) ,'Buffer fill, group load and derating')}</div>
 <div class="cx-two">${section('Production and energy trends',plotSeries(d.trendSeries),'Measured series only')}${section('Branch-level flow and conservation',table([['Branch',L],['Input',r=>escapeHtml(r.inputId||'—')],['Output',r=>escapeHtml(r.outputId||'—')],['Rate',r=>unit(r.rate,r.rateUnit)],['State',r=>status(r.status)],['Provenance',r=>escapeHtml(r.sourceRef||'—')]],d.branches,'Branch mapping'))}</div>
 <div class="cx-two">${section('Buffers and storage',table([['Buffer',L],['Occupied',r=>unit(r.quantity,r.unit)],['Capacity',r=>unit(r.capacity,r.unit)],['State',r=>status(r.status)]],d.buffers,'Buffer/inventory binding'))}${section('Scrap, byproducts and losses',table([['Reason / stream',L],['Quantity',r=>unit(r.quantity,r.unit)],['Class',r=>escapeHtml(r.kind)],['Source',r=>escapeHtml(r.sourceRef)]],d.losses,'Loss genealogy'))}</div>`;
}
function renderU2(d,motion){
 return `${required(d,[['cycleTime','Cycle time'],['batchDuration','Batch duration'],['queueDepth','Queue depth'],['transferRate','Transfer rate'],['downtime','Downtime'],['changeover','Changeover'],['throughput','Throughput'],['utilization','Resource utilization']])}
 <div class="cx-two">${section('Synchronized resource and phase Gantt',gantt(d.resourceSchedule),'Fill · process · transfer · hold · CIP · maintenance')}${section('Shared resource / queue loading',bars(d.queues),'Actual reservations/occupied capacity')}</div>
 <div class="cx-two">${section('Dynamic resource-to-resource transfers',table([['From',r=>escapeHtml(r.sourceId)],['To',r=>escapeHtml(r.targetId)],['Quantity',r=>unit(r.quantity,r.unit)],['Rate',r=>unit(r.rate,r.rateUnit)],['State',r=>status(r.status)]],d.transfers,'Approved transfer stream topology'))}${section('Reservation collisions and blocks',table([['Resource',r=>escapeHtml(r.resourceId)],['Owners',r=>escapeHtml(`${r.owner||'—'} / ${r.otherOwner||'—'}`)],['Reason',r=>escapeHtml(r.reason)],['Outcome',r=>status(r.status)]],d.conflicts,'Reservation conflict evidence'))}</div>
 <div class="cx-two">${section('Approved source-qualified material transfers',renderVerifiedTransfers(d,motion),'Only explicit connections; no inferred routing')}${section('Cleaning/CIP and changeovers',gantt(d.changeovers),'No production through locked intervals')}${section('Operating-rate trend',plotSeries(d.trendSeries),'Event-aligned production intervals')}</div>`;
}
function renderU3(d,motion){
 return `${required(d,[['controlHealth','Control health'],['activeInterlocks','Active interlocks'],['messageLatency','Message latency'],['staleSignals','Stale signals'],['commandConflicts','Command conflicts'],['controllerAvailability','PLC availability'],['faultCount','Fault count'],['permissiveCount','Permissives']])}
 <div class="cx-two">${section('Controller network & execution topology',topology(d.topologyNodes,d.topologyLinks),'Approved PLCs, messaging links, latency and status')}${section('Two-input/two-output process inset',processInset(d.processStreams,motion),'Virtual control causality / source-bound quantities')}</div>
 <div class="cx-two">${section('Command path — request to safe result',table([['Stage',r=>escapeHtml(r.stage)],['At virtual time',r=>fmt(r.at)],['Controller',r=>escapeHtml(r.controllerId)],['Decision',r=>status(r.status)],['Source',r=>escapeHtml(r.sourceRef)]],d.commandPath,'Command trace'))}${section('PLC timers and latches',table([['Timer',L],['PLC',r=>escapeHtml(r.controllerId)],['Value',r=>unit(r.value,r.unit)],['Status',r=>status(r.status)]],d.timers,'Timers')+table([['Latch',L],['PLC',r=>escapeHtml(r.controllerId)],['Value',r=>escapeHtml(r.value)],['Status',r=>status(r.status)]],d.latches,'Latches'))}</div>
 ${section('Cross-PLC variables and published values',table([['Variable',L],['Source PLC',r=>escapeHtml(r.controllerId)],['Value',r=>unit(r.value,r.unit)],['Status',r=>status(r.status)]],d.variables,'Cross-PLC state'))}
 <p class="cx-note">Multi-scan safety proof requires committed PLC history; this display does not certify physical safety.</p>`;
}
function renderU4(d){
 return `${required(d,[['fitness','Model fit'],['wape','WAPE'],['drift','Model drift'],['uncertainty','Uncertainty'],['holdout','Holdout score'],['validation','Validation'],['lastCalibration','Last calibration'],['modelRevision','Model revision']])}
 <div class="cx-two">${section('Candidate parameters and approved bounds',table([['Parameter',L],['Model',r=>escapeHtml(r.modelId)],['Current',r=>unit(r.value,r.unit)],['Candidate',r=>unit(r.candidate,r.unit)],['Range',r=>`${fmt(r.lower)} to ${fmt(r.upper)}`],['Status',r=>status(r.status)]],d.parameters,'Parameter constraints'))}${section('Training / tuning / independent holdout',gantt((d.validationWindows||[]).map(r=>({...r,start:r.startMs,end:r.endMs,phase:r.kind}))), 'Forward-in-time scope; no leakage')}</div>
 <div class="cx-two">${section('Observed residual diagnostics',table([['Signal',r=>escapeHtml(r.signalId)],['Time',r=>fmt(r.timestampMs)],['Residual',r=>unit(r.value,r.unit)],['Quality',r=>status(r.status)]],d.residuals,'Residual observations'))}${section('Confidence intervals and uncertainty',plotSeries(d.confidenceBands,{bands:true}),'Qualified uncertainty only, not automatic model certification')}</div>
 <div class="cx-two">${section('Calibration history and model versions',table([['Model revision',r=>escapeHtml(r.modelRevision)],['When',r=>escapeHtml(r.at)],['Train fit',r=>fmt(r.fit)],['Holdout',r=>fmt(r.holdout)],['State',r=>status(r.status)]],d.calibrationHistory,'Governed model evidence'))}${section('Scope, drift and calibration warnings',table([['Warning',L],['Severity',r=>escapeHtml(r.severity)],['Detail',r=>escapeHtml(r.reason)],['Status',r=>status(r.status)]],d.warnings,'Validation warnings'))}</div>`;
}
function renderU5(d){
 const impacts=d.scenarioImpacts||[],coverage=branchCoverage(impacts);
 const qualifiedImpacts=impacts.filter(r=>coverage[r.branchId]?.eligible);
 const complete=qualifiedImpacts.length>0;
 return `${required(d,[['scenarioCount','Scenarios'],['netValue','Estimated net value'],['productionDelta','Throughput delta'],['inventoryDelta','Inventory impact'],['risk','Risk'],['confidence','Confidence'],['utilization','Utilization'],['completedTrials','Completed trials']])}
 <div class="cx-two">${section('Compared operational and financial KPIs',table([['Branch',r=>escapeHtml(r.branchId)],['Measure',r=>escapeHtml(r.metric)],['Baseline',r=>unit(r.baseline,r.unit)],['Proposed',r=>unit(r.candidate,r.unit)],['Change',r=>unit(r.delta,r.unit)],['Source',r=>escapeHtml(r.sourceRef)]],d.comparisons,'Comparative approved KPIs'))}${section('Scenario stream impacts',complete?table([['Branch',r=>escapeHtml(r.branchId)],['Stream',r=>escapeHtml(r.streamId)],['Direction',r=>escapeHtml(r.direction)],['Kind',r=>escapeHtml(r.kind)],['Baseline',r=>unit(r.baseline,r.unit)],['Trial',r=>unit(r.candidate,r.unit)],['Delta',r=>unit(r.delta,r.unit)]],qualifiedImpacts,'Per-stream impacts'):missing('Complete 2+ input and 2+ output comparison for a reviewed scenario'))}</div>
 ${section('Per-branch 2+ input / 2+ output validation',renderBranchCoverage(d),'No cross-branch input/output pooling')}
 <div class="cx-two">${section('Uncertainty distributions and downside risk',table([['Scenario',r=>escapeHtml(r.branchId)],['Risk type',r=>escapeHtml(r.riskType)],['P05',r=>unit(r.p05,r.unit)],['Median',r=>unit(r.p50,r.unit)],['P95',r=>unit(r.p95,r.unit)],['State',r=>status(r.status)]],d.risks,'Risk quantiles'))}${section('Economic and throughput trends',plotSeries(d.trendSeries),'Quantitative scenario outcomes; source-qualified')}</div>
 ${section('Governed recommendation review — never automatic activation',table([['Recommendation',L],['Scenario',r=>escapeHtml(r.branchId)],['Rationale',r=>escapeHtml(r.rationale)],['Review',r=>status(r.status)],['Reviewer',r=>escapeHtml(r.reviewer||'PENDING')],['Source',r=>escapeHtml(r.sourceRef)]],d.recommendations,'Review and approval record'))}
 <p class="cx-note">Scenario computations are advisory and isolated. No scenario branch directly writes plant production state, ERP or physical equipment.</p>`;
}
const style=`<style>
.cx121{margin-top:20px;padding-top:12px;border-top:2px solid #26a6ab;color:#e8f5ff;font-family:Inter,system-ui,sans-serif}.cx121 h2{font-size:21px;margin:8px 0 4px}.cx121>p{margin:0 0 16px;color:#9cbccf}.cx-head{display:flex;align-items:start;justify-content:space-between;margin-bottom:12px}.cx-head h3{margin:0 0 4px;font-size:15px}.cx-head small{font-size:11px;color:#9bb9ce}.cx-metrics{display:grid;grid-template-columns:repeat(4,minmax(140px,1fr));gap:10px;margin-bottom:14px}.cx-kpi{min-height:98px;background:#14334d;padding:12px;border:1px solid #2f6680;border-radius:9px}.cx-kpi>small{display:block;color:#a1c6db;font-size:11px}.cx-kpi strong{font-size:22px;display:block;margin:7px 0}.cx-kpi strong span{font-size:12px;color:#90bdd4}.cx-kpi em{font-size:10px;font-style:normal;color:#88d3c8}.cx-kpi.cx-unmapped{border-style:dashed;color:#c6cccf}.cx-kpi.cx-unmapped em{color:#e3bb85}.cx-source{overflow-wrap:anywhere}.cx-two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:13px}.cx-card{padding:14px;border:1px solid #2e516b;background:#102941;border-radius:9px;min-width:0;margin-bottom:13px}.cx-empty{padding:20px;border:1px dashed #4d647a;color:#d6b67f;border-radius:8px;font-size:12px}.cx-scroll{max-height:345px;overflow:auto}.cx-scroll table{border-collapse:collapse;width:100%;font-size:12px;min-width:500px}.cx-scroll th{position:sticky;top:0;background:#153a54;color:#76d3cf}.cx-scroll td,.cx-scroll th{border-bottom:1px solid #31536b;text-align:left;padding:9px}.cx-status{display:inline-block;padding:3px 7px;border:1px solid #647b91;border-radius:15px;font-size:10px;white-space:nowrap}.cx-status.pass{border-color:#3db68f;color:#8ee8c5}.cx-status.fail{border-color:#c96772;color:#f7b2b7}.cx-status.wait{border-color:#c59b65;color:#ebca9b}.cx-note{font-size:11px;color:#a1bed0;line-height:1.5}.cx-graph{overflow-x:auto;background:#0b2439;border:1px solid #2d556b;padding:8px;border-radius:8px}.cx-graph svg{width:100%;min-width:630px}.cx-chart{background:#0b243a;border:1px solid #31556f;border-radius:7px;padding:8px;margin-bottom:10px}.cx-chart strong{font-size:12px}.cx-bar{display:grid;grid-template-columns:125px 1fr 55px 90px;gap:9px;align-items:center;font-size:11px;margin:7px 0}.cx-track{height:13px;background:#28455b;border-radius:8px;overflow:hidden}.cx-track>div{height:100%;background:#36c6ae}.cx-gantt-row{display:grid;grid-template-columns:100px 1fr 95px;gap:9px;margin:8px 0;align-items:center;font-size:11px}.cx-gantt-track{height:23px;border-radius:4px;background:#1d384e;position:relative}.cx-gantt-track i{display:block;position:absolute;height:18px;top:2px;border-radius:3px}.cx-gantt-row b{font-weight:normal}.cx-inset{display:grid;grid-template-columns:1fr 115px 1fr;gap:14px;align-items:center;border:1px solid #346078;background:#102f46;padding:16px;border-radius:8px}.cx-inset p{font-size:12px}.cx-mid{border:1px solid #35c1ae;border-radius:13px;text-align:center;padding:17px 9px;color:#a0f1df}.cx-moving{animation:cx121pulse 1.6s linear infinite;stroke-dasharray:11 8}@keyframes cx121pulse{to{stroke-dashoffset:-32}}@media(max-width:1120px){.cx-metrics{grid-template-columns:repeat(2,minmax(150px,1fr))}.cx-two{grid-template-columns:1fr}}@media(max-width:700px){.cx-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.cx-inset{grid-template-columns:1fr}.cx-bar{grid-template-columns:75px 1fr 50px 70px}}@media(prefers-reduced-motion:reduce){.cx-moving{animation:none!important}}
</style>`;
export function renderExtendedView(view,s,motion=false){
 if(!s?.data||!s.meta)return '';
 const d=s.data,viewRender={u1:renderU1,u2:renderU2,u3:renderU3,u4:renderU4,u5:renderU5}[view];
 if(!viewRender)return '';
 const sim=s.meta.aasRevision==='SIMULATION-UNAPPROVED'&&s.meta.commitVerified!==true;
 const live=motion===true&&s.meta.source==='HOST_COMMITTED'&&s.meta.lifecycle==='RUNNING'&&s.meta.commitVerified===true&&s.meta.canAnimate===true&&s.meta.stale!==true;
 return `<section class="cx121" aria-label="CP12.2 source-qualified industrial workbench">${style}<h2>${sim?'Simulation Evidence — unapproved, not verified plant evidence':'Verified Industrial Operating Evidence'}</h2><p>Blueprint v3.0 evidence-bound workbench containers · ${escapeHtml(s.meta.source||'UNKNOWN')} · ${escapeHtml(s.meta.commitId||'No commit')} · ${live?'Committed motion qualified':'Motion paused/unqualified'}</p>${viewRender(d,live)}</section>`;
}
