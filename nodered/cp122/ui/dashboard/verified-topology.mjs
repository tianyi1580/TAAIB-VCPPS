/* CP12.2 WP04 — read-only diagrams. Edges exist ONLY when an approved source
 * explicitly binds the endpoint IDs. No inferred adjacent-cell connections,
 * fictitious balance, counts, capacities, motion or physical-I/O operations.
 */
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const val=x=>typeof x==='number'&&Number.isFinite(x)?x.toLocaleString('en-US',{maximumFractionDigits:3}):'—';
const label=r=>esc(r?.label||r?.id||'Unknown');
function node(id,r,x,y,kind){return {id,x,y,kind,label:r.label||r.id||id,rate:r.rate,quantity:r.quantity,unit:r.unit,status:r.status};}
function directedSvg({nodes,edges,allowMotion=false,title='Approved evidence network',limit=72,edgeLimit=160}={}){
 const visible=(nodes||[]).slice(0,limit),known=new Map(visible.map(n=>[n.id,n])),actual=(edges||[]).filter(e=>known.has(e.from)&&known.has(e.to)&&typeof e.sourceRef==='string'&&e.sourceRef.length>0).slice(0,edgeLimit);
 if(!visible.length)return '<p class="cx-empty" role="status">No source-qualified topology is available for this scope.</p>';
 const height=Math.max(240,...visible.map(n=>n.y+82));
 const svgNodes=visible.map(n=>`<g><rect x="${n.x}" y="${n.y}" width="202" height="64" rx="10" fill="#143e56" stroke="${n.status==='FAULT'?'#d17b8b':'#55bbaa'}"/><text x="${n.x+10}" y="${n.y+20}" fill="#e5f7ff" font-size="13">${esc(n.label).slice(0,27)}</text><text x="${n.x+10}" y="${n.y+41}" fill="#b4d6e4" font-size="11">${n.rate===undefined?'':val(n.rate)+' / time'} ${n.quantity===undefined?'':' · '+val(n.quantity)+' '+esc(n.unit||'')}</text></g>`).join('');
 const svgEdges=actual.map(e=>{
  const f=known.get(e.from),t=known.get(e.to),fx=f.x+202,fy=f.y+32,tx=t.x,ty=t.y+32;
  const active=allowMotion&&e.status==='RUNNING'&&Number.isFinite(e.rate)&&e.rate>0;
  const description=esc(`${e.from} → ${e.to}; rate ${val(e.rate)} ${e.rateUnit||''}; source ${e.sourceRef}`);
  // Curves render in the exact source-defined direction even for shared group/branch edges.
  return `<path d="M${fx} ${fy} C${fx+65} ${fy},${tx-65} ${ty},${tx} ${ty}" fill="none" stroke="#43c8b9" stroke-width="${Math.min(9,Math.max(2,Number.isFinite(e.rate)?Math.abs(e.rate)/20:2)).toFixed(2)}" marker-end="url(#wp04-arrow)" ${active?'class="cx-moving"':''}><title>${description}</title></path>`;
 }).join('');
 const rows=actual.map(e=>`<tr><td>${esc(e.from)}</td><td>${esc(e.to)}</td><td>${val(e.rate)} ${esc(e.rateUnit||'')}</td><td>${esc(e.status||'UNKNOWN')}</td><td>${esc(e.sourceRef)}</td></tr>`).join('');
 const denied=(edges||[]).length-actual.length;
 return `<div class="cx-graph" aria-label="${esc(title)}"><svg viewBox="0 0 1140 ${height}" role="img" aria-label="${esc(title)}; ${visible.length} approved nodes and ${actual.length} explicit links"><defs><marker id="wp04-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0 L7 4 L0 8" stroke="#49cebe" fill="none"/></marker></defs>${svgEdges}${svgNodes}</svg></div><p class="cx-note">${actual.length} explicit source-qualified links. ${denied>0?`${denied} unsupported/unresolved link(s) were withheld. `:''}Motion requires a fresh verified committed RUNNING transition and positive approved rate. No missing topology is inferred.</p><div class="cx-scroll"><table aria-label="Accessible topology edges"><thead><tr><th>From</th><th>To</th><th>Rate</th><th>State</th><th>Evidence</th></tr></thead><tbody>${rows||'<tr><td colspan="5">No verified links</td></tr>'}</tbody></table></div>`;
}
function renderVerifiedNetwork(d,motion=false){
 const ins=(d.inputs||[]).slice(0,24),outputs=(d.outputs||[]).slice(0,24),cells=(d.machineCells||[]).slice(0,24);
 const nodes=[...ins.map((r,i)=>node(r.id,r,18,35+i*86,'input')),...cells.map((r,i)=>node(r.id,r,446,35+i*86,'machine')),...outputs.map((r,i)=>node(r.id,r,885,35+i*86,'output'))];
 const edges=(d.branches||[]).map(b=>({from:b.inputId,to:b.outputId,rate:b.rate,rateUnit:b.rateUnit,sourceRef:b.sourceRef,status:b.status}));
 return directedSvg({nodes,edges,allowMotion:motion,title:'U1 explicit approved multistream flow'});
}
function renderVerifiedTransfers(d,motion=false){
 const rows=d.transfers||[],name=new Map();
 for(const r of rows){for(const id of [r.sourceId,r.targetId])if(typeof id==='string'&&!name.has(id))name.set(id,{id,label:id});}
 const nodes=[...name.values()].slice(0,60).map((r,i)=>node(r.id,r,22+(i%4)*275,35+Math.floor(i/4)*102,'resource'));
 const edges=rows.map(r=>({from:r.sourceId,to:r.targetId,sourceRef:r.sourceRef,rate:r.rate,rateUnit:r.rateUnit,status:r.status}));
 return directedSvg({nodes,edges,allowMotion:motion,title:'U2 documented material transfers'});
}
function branchCoverage(impacts){
 const groups={};for(const r of impacts||[]){
  if(!r.branchId||!r.streamId)continue;
  const x=groups[r.branchId]||(groups[r.branchId]={inputs:new Set(),outputs:new Set(),invalid:[]});
  if(r.direction==='INPUT')x.inputs.add(r.streamId);else if(r.direction==='OUTPUT')x.outputs.add(r.streamId);
  else x.invalid.push(r.id||r.streamId);
 }
 return Object.fromEntries(Object.entries(groups).map(([k,v])=>[k,{inputs:v.inputs.size,outputs:v.outputs.size,eligible:v.inputs.size>=2&&v.outputs.size>=2&&v.invalid.length===0}]));
}
function renderBranchCoverage(d){
 const coverage=branchCoverage(d.scenarioImpacts),records=Object.entries(coverage);
 if(!records.length)return '<p class="cx-empty">No independently qualified scenario stream impact ledger.</p>';
 return `<div class="cx-scroll"><table aria-label="Scenario branch stream coverage"><thead><tr><th>Branch</th><th>Distinct inputs</th><th>Distinct outputs</th><th>Evidence</th></tr></thead><tbody>${records.map(([k,v])=>`<tr><td>${esc(k)}</td><td>${v.inputs}</td><td>${v.outputs}</td><td>${v.eligible?'Complete 2+ / 2+':'Incomplete — withheld from full comparison'}</td></tr>`).join('')}</tbody></table></div>`;
}
export {renderVerifiedNetwork,renderVerifiedTransfers,branchCoverage,renderBranchCoverage,directedSvg};
