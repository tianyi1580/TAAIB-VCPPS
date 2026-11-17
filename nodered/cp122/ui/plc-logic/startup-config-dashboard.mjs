/* CP01 Startup Configuration: verified-admin only, candidate + safe diagnostics.
 * The UI has no activation, arbitrary network probe, credential editing, or live plant controls.
 * It shares the existing /plc-logic UI Builder session and trusted backend gateway.
 */
import {CP12_LOADING_STYLE,loadingPanel,loadingInline,timeoutPanel,elapsedSeconds,isTimeoutMessage,installAddendumLoading} from './cp12-loading.mjs';
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const statusClass=s=>s==='VERIFIED'?'ok':s==='OPTIONAL_DISABLED'?'optional':s==='BLOCKED'?'blocked':s==='NEEDS_MAPPING'?'attention':'unknown';
class TaaibStartupConfiguration extends HTMLElement {
 constructor(){super();this.attachShadow({mode:'open'});this.visible=false;this.open=false;this.tab='overview';this.data=null;this.dirty={};this.error='';this.busy=false;this.pending=new Map();this.allowed=false;this.v9=null;this.v9Error='';this.v9Audit=[];this.reviewNote='';this.v10=null;this.v10Error='';this.wp03=null;this.wp03Error='';this.wp03Message='';this.wp03Busy=false;this.wp03Draft={};this.wp04=null;this.wp04Busy=false;this.wp04Error='';this.wp04Draft={};this.wp05=null;this.wp05Busy=false;this.wp05Error='';this.wp05Draft={};this.wp06=null;this.wp06Busy=false;this.wp06Error='';this.wp06Draft={};this.wp07=null;this.wp07Busy=false;this.wp07Error="";this.wp07Draft={};this.wp08=null;this.wp08Error="";this.wp08Busy=false;this.wp08Draft={};this.loadStarted=0;this.loadTimer=null;this.v9Busy=false;this.v10Busy=false;}
 connectedCallback(){
  console.info('[taaib-cp122] startup-config launcher mounted');
  this.draw();
  this._receive=msg=>{
   if(!['taaib.nextgen.startup.reply','taaib.cp09.admin.reply','taaib.cp10.reconcile.reply','taaib.cp122.wp03.reply','taaib.cp122.wp04.reply','taaib.cp122.wp05.reply','taaib.cp122.wp06.reply','taaib.cp122.wp07.reply','taaib.cp122.wp08.reply'].includes(msg?.topic)||!msg?.payload)return;
   const p=msg.payload,callback=this.pending.get(p.requestId);if(!callback)return;
   this.pending.delete(p.requestId);callback(p);
  };
  if(typeof window.uibuilder?.onChange==='function'){
   window.uibuilder.onChange('msg',this._receive);
   window.uibuilder.onChange('ioConnected',connected=>{if(connected)this.load().catch(()=>{});});
   // Original editor owns uibuilder.start(); this component never starts a second socket.
   setTimeout(()=>{this.load().catch(()=>{});this.loadV9().catch(()=>{});this.loadV10().catch(()=>{});this.loadWp03().catch(()=>{});this.loadWp04().catch(()=>{});this.loadWp05().catch(()=>{});this.loadWp06().catch(()=>{});this.loadWp07().catch(()=>{});this.loadWp08().catch(()=>{});},1200);
   if(!this._addendumLoadingOff)this._addendumLoadingOff=installAddendumLoading();
  }
 }
 disconnectedCallback(){this.pending.clear();this.stopLoadTick();if(typeof this._addendumLoadingOff==='function'){try{this._addendumLoadingOff();}catch(_){ }this._addendumLoadingOff=null;}}
 isTimeout(err){return isTimeoutMessage(err||this.error);}
 beginLoad(){if(!this.loadStarted)this.loadStarted=Date.now();this.busy=true;this.ensureLoadTick();this.draw();}
 endLoad(){this.busy=false;if(!this.wp03Busy&&!this.wp04Busy&&!this.wp05Busy&&!this.wp06Busy&&!this.wp07Busy&&!this.wp08Busy&&!this.v9Busy&&!this.v10Busy&&!this.pending.size){this.loadStarted=0;this.stopLoadTick();}this.draw();}
 ensureLoadTick(){if(this.loadTimer)return;this.loadTimer=setInterval(()=>{if(!(this.busy||this.pending.size||this.wp03Busy||this.wp04Busy||this.wp05Busy||this.wp06Busy||this.wp07Busy||this.wp08Busy||this.v9Busy||this.v10Busy)){this.stopLoadTick();return;}const n=String(elapsedSeconds(this.loadStarted));this.shadowRoot.querySelectorAll('[data-elapsed]').forEach(el=>{el.textContent=n;});},250);}
 stopLoadTick(){if(this.loadTimer){clearInterval(this.loadTimer);this.loadTimer=null;}}
 gateWait(busy,data,err,detail){const elapsed=elapsedSeconds(this.loadStarted);if(busy&&!data)return loadingPanel({title:'Loading…',detail,elapsed});if(this.isTimeout(err)&&!data)return timeoutPanel({title:'Request timed out',message:err,hint:'No readiness or authorization was assumed. Retry when the server is available.'});return null;}
 request(operation,extra={}){
  return new Promise((resolve,reject)=>{
   const id='ng01.'+Math.random().toString(36).slice(2)+'.'+Date.now().toString(36);
   const timeout=setTimeout(()=>{this.pending.delete(id);reject(new Error('Startup gateway timed out (no reply in 15 s); no authorization or readiness assumed. The server answers only a Keycloak-verified session: log in again or reload this page if it has been open for more than 1 hour.'));},15000);
   this.pending.set(id,p=>{
    clearTimeout(timeout);if(!p.ok)return reject(Object.assign(new Error(p.error?.message||'Request denied'),{code:p.error?.code||'DENIED'}));
    resolve(p.result);
   });
   try{window.uibuilder.send({topic:'taaib.nextgen.startup.request',payload:{requestId:id,operation,...extra}});}catch(e){clearTimeout(timeout);this.pending.delete(id);reject(e);}
  });
 }
 requestV9(operation,extra={}){
  return new Promise((resolve,reject)=>{
   const id='ng09.'+Math.random().toString(36).slice(2)+'.'+Date.now().toString(36);
   const timeout=setTimeout(()=>{this.pending.delete(id);reject(new Error('CP09 governed backend unavailable — activation blocked'));},13000);
   this.pending.set(id,p=>{clearTimeout(timeout);if(!p.ok)return reject(Object.assign(new Error(p.error?.message||'Operation refused'),{code:p.error?.code||'DENIED'}));resolve(p.result);});
   try{window.uibuilder.send({topic:'taaib.cp09.admin.request',payload:{requestId:id,operation,...extra}});}
   catch(e){clearTimeout(timeout);this.pending.delete(id);reject(e);}
  });
 }
 requestV10(){
  return new Promise((resolve,reject)=>{
   const id='ng10.'+Math.random().toString(36).slice(2)+'.'+Date.now().toString(36);
   const timeout=setTimeout(()=>{this.pending.delete(id);reject(new Error('CP10 host diagnostics unavailable — evidence remains BLOCKED'));},11000);
   this.pending.set(id,p=>{clearTimeout(timeout);if(!p.ok)return reject(Object.assign(new Error(p.error?.message||'CP10 host evidence not mapped'),{code:p.error?.code||'CP10_UNAVAILABLE'}));resolve(p.result);});
   try{window.uibuilder.send({topic:'taaib.cp10.reconcile.request',payload:{requestId:id,operation:'inspect'}})}
   catch(e){clearTimeout(timeout);this.pending.delete(id);reject(e);}
  });
 }
 async loadV10(){if(this.v10Busy)return;this.v10Busy=true;if(!this.loadStarted)this.loadStarted=Date.now();this.ensureLoadTick();this.draw();
  try{this.v10=await this.requestV10();this.v10Error='';}
  catch(e){this.v10=null;this.v10Error=`${e.code?e.code+': ':''}${e.message}`;}
  finally{this.v10Busy=false;this.endLoad();}}
 requestWp03(operation,extra={}){
  return new Promise((resolve,reject)=>{
   const id='wp03.'+Math.random().toString(36).slice(2)+'.'+Date.now().toString(36);
   const timeout=setTimeout(()=>{this.pending.delete(id);reject(Error('WP03 guided gateway unavailable: no readiness assumed'));},13000);
   this.pending.set(id,p=>{clearTimeout(timeout);if(!p.ok)return reject(Object.assign(Error(p.error?.message||'WP03 request blocked'),{code:p.error?.code||'BLOCKED'}));resolve(p.result);});
   try{window.uibuilder.send({topic:'taaib.cp122.wp03.request',payload:{requestId:id,operation,...extra}});}
   catch(e){clearTimeout(timeout);this.pending.delete(id);reject(e);}
  });
 }
 async loadWp03(){if(this.wp03Busy)return;this.wp03Busy=true;if(!this.loadStarted)this.loadStarted=Date.now();this.ensureLoadTick();this.draw();
  try{this.wp03=await this.requestWp03('discover');this.wp03Error='';}
  catch(e){this.wp03=null;this.wp03Error=`${e.code?e.code+': ':''}${e.message}`;}
  finally{this.wp03Busy=false;this.draw();}}
 async continueWp03(){if(this.wp03Busy)return;this.wp03Busy=true;if(!this.loadStarted)this.loadStarted=Date.now();this.ensureLoadTick();this.draw();
  try{this.wp03=await this.requestWp03('continue',{expectedRevision:this.wp03?.revision,patch:{...this.wp03Draft}});this.wp03Draft={};this.wp03Error='';
   this.wp03Message='Candidate saved; backend discovery rerun. Automatic inactive preparation occurs only after audited host requirements pass.';}
  catch(e){this.wp03Error=`${e.code?e.code+': ':''}${e.message}`;}
  finally{this.wp03Busy=false;this.draw();}}
 renderWp03(){const _w=this.gateWait(this.wp03Busy,this.wp03,this.wp03Error,'Waiting for a response from the WP03 gateway.');if(_w)return _w;
  const d=this.wp03;if(!d)return `<section class="issue" aria-label="WP03 guided integration"><h3>WP03 · Guided installation and completion</h3><p class="alert">${esc(this.wp03Error||'Awaiting verified host backend. Configuration and production activation remain blocked.')}</p><button data-wp03-action="discover" ${this.wp03Busy?'disabled':''}>Retry read-only discovery</button></section>`;
  const open=d.checks.filter(c=>c.state!=='VERIFIED'),fields=new Map(d.settings.map(x=>[x.id,x]));
  const controls=[];const added=new Set();for(const gate of open)for(const id of gate.requiredInputs){if(added.has(id))continue;added.add(id);const s=fields.get(id);if(!s)continue;
   const vals=d.options?.[id]||[];const existing=this.wp03Draft[id]??d.candidate?.[id]??(vals.length===1?vals[0]:'');
   controls.push(`<label style="display:block;margin:.7rem 0"><strong>${esc(s.title)}</strong><small style="display:block">${esc(s.help)}</small>${vals.length?
    `<select data-wp03-field="${esc(id)}" style="max-width:100%;width:100%"><option value="">Choose approved host profile</option>${vals.map(v=>`<option value="${esc(v)}" ${v===existing?'selected':''}>${esc(v)}</option>`).join('')}</select>`:
    `<input data-wp03-field="${esc(id)}" maxlength="512" style="width:100%;max-width:100%;box-sizing:border-box" autocomplete="off" value="${esc(existing)}" placeholder="${esc(s.example)}">`}</label>`);
  }
  return `<section class="issue" aria-label="WP03 guided integration"><h3>CP12.2 WP03 · Discover → Fill only gaps → Continue</h3>
   <p><strong>${esc(d.completed)} / ${esc(d.total)}</strong> trusted checks passed · Candidate revision ${esc(d.revision)} · <span class="pill ${open.length?'blocked':'ok'}">${open.length?'BLOCKED':'PROBES VERIFIED'}</span></p>
   <p class="secondary">Server performs source, palette, workbook, bindings and security tests. Typed aliases identify existing approved host profiles, not user-supplied pass/fail decisions. Production remains STOP.</p>
   <button data-wp03-action="discover" ${this.wp03Busy?'disabled':''}>Run automatic checks</button>
   <table><thead><tr><th>Check</th><th>Result</th><th>What is still needed</th></tr></thead><tbody>${d.checks.map(c=>`<tr><td><strong>${esc(c.id)}</strong> · ${esc(c.title)}</td><td><span class="pill ${statusClass(c.state)}">${esc(c.state)}</span></td><td>${esc(c.state==='VERIFIED'?c.reason:c.manualAction)}${c.state==='VERIFIED'?'':`<small style="display:block">${esc(c.reason)}</small>`}</td></tr>`).join('')}</tbody></table>
   ${open.length?`<h3>Minimal host-specific inputs</h3><p class="secondary">Only unresolved profiles are shown. All values are inactive, tenant/vCPPS-scoped and checked again on Continue.</p><div class="settings" style="display:block">${controls.join('')}</div>`:'<p>All WP03 trusted probes passed. Independent host G0–G8 and downstream approval remain mandatory.</p>'}
   <p><button class="primary" data-wp03-action="continue" ${this.wp03Busy?'disabled':''}>Continue · save inactive candidate and auto-recheck</button></p>
   <p><strong>Automatic configuration:</strong> ${esc(d.safePreparation.status)}. No PLC, AAS, production writer, WIP or physical output is modified.</p>
   ${this.wp03Error?`<p class="alert">${esc(this.wp03Error)}</p>`:''}${this.wp03Message?`<p class="secondary">${esc(this.wp03Message)}</p>`:''}
   <p class="secondary">C3 remains a developer checkpoint. A signed current-host acceptance, real as-built mapping approval and G0–G8 are separate release gates.</p></section>`;
 }

 requestWp04(operation,extra={}){
  return new Promise((resolve,reject)=>{
   const id='wp04.'+Math.random().toString(36).slice(2)+'.'+Date.now().toString(36);
   const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('WP04 approved read-model service unavailable; no readiness inferred'));},13000);
   this.pending.set(id,p=>{clearTimeout(timer);if(!p.ok)reject(Object.assign(Error(p.error?.message||'WP04 trusted read blocked'),{code:p.error?.code||'BLOCKED'}));else resolve(p.result);});
   try{window.uibuilder.send({topic:'taaib.cp122.wp04.request',payload:{requestId:id,operation,...extra}});}catch(e){clearTimeout(timer);this.pending.delete(id);reject(e);}
  });
 }
 async loadWp04(){if(this.wp04Busy)return;this.wp04Busy=true;if(!this.loadStarted)this.loadStarted=Date.now();this.ensureLoadTick();this.draw();
  try{this.wp04=await this.requestWp04('discover');this.wp04Error='';}
  catch(e){this.wp04=null;this.wp04Error=`${e.code?e.code+': ':''}${e.message}`;}
  finally{this.wp04Busy=false;this.draw();}
 }
 async continueWp04(){if(this.wp04Busy)return;this.wp04Busy=true;if(!this.loadStarted)this.loadStarted=Date.now();this.ensureLoadTick();this.draw();
  try{this.wp04=await this.requestWp04('continue',{expectedRevision:this.wp04?.revision,patch:{...this.wp04Draft}});this.wp04Draft={};this.wp04Error='';}
  catch(e){this.wp04Error=`${e.code?e.code+': ':''}${e.message}`;}
  finally{this.wp04Busy=false;this.draw();}
 }
 renderWp04(){const _w=this.gateWait(this.wp04Busy,this.wp04,this.wp04Error,'Waiting for a response from the WP04 gateway.');if(_w)return _w;
  const d=this.wp04;if(!d)return `<section class="issue" aria-label="WP04 verified U1–U5 startup"><h3>WP04 · U1–U5 source-qualified operator workbenches</h3><p class="alert">${esc(this.wp04Error||'Trusted WP04 host evidence not configured. No production metrics or readiness are inferred.')}</p><button data-wp04-action="discover">Discover approved read models</button></section>`;
  const blocked=d.checks.filter(c=>c.state!=='VERIFIED'),mapping=blocked.map(c=>{
   const field=c.field,values=d.options?.[field]||[],selected=this.wp04Draft[field]??d.candidate?.[field]??'';
   return `<label><span>${esc(c.view.toUpperCase())} · Host-approved evidence profile</span><select data-wp04-field="${esc(field)}"><option value="">Select approved alias</option>${values.map(x=>`<option value="${esc(x)}" ${x===selected?'selected':''}>${esc(x)}</option>`).join('')}</select><small>${esc(c.reason)}</small></label>`;
  }).join('');
  return `<section class="issue" aria-label="WP04 verified U1–U5 startup"><h3>CP12.2 WP04 · Discover → Configure → Continue</h3><p><strong>${esc(d.verified)}/${esc(d.total)}</strong> read-only source-verified workbenches · candidate revision ${esc(d.revision)}</p><p class="secondary">Only server-registered aliases appear. The backend checks Keycloak, AAS/config/commit revision, canonical evidence, data quality and industrial integrity. No guessed metrics or machine topology.</p><button data-wp04-action="discover" ${this.wp04Busy?'disabled':''}>Run automatic U1–U5 checks</button><table><thead><tr><th>Workbench</th><th>State</th><th>Automatic evidence check</th></tr></thead><tbody>${d.checks.map(c=>`<tr><td>${esc(c.view.toUpperCase())}</td><td><span class="pill ${statusClass(c.state)}">${esc(c.state)}</span></td><td>${esc(c.reason)}</td></tr>`).join('')}</tbody></table>${blocked.length?`<h3>Only missing approved profile selectors</h3><div class="settings">${mapping}</div>`:'<p>All five read-only checks passed. Production G0–G8 approval is still STOP.</p>'}<p><button class="primary" data-wp04-action="continue" ${this.wp04Busy?'disabled':''}>Continue · Save inactive aliases and auto-recheck</button></p><p class="secondary">${esc(d.nextAction||'')} No active PLC/production/AAS/Machine I/O modifications.</p>${this.wp04Error?`<p class="alert">${esc(this.wp04Error)}</p>`:''}</section>`;
 }

 requestWp05(operation,extra={}){
  return new Promise((resolve,reject)=>{
   const id='wp05.'+Math.random().toString(36).slice(2)+'.'+Date.now().toString(36);
   const timeout=setTimeout(()=>{this.pending.delete(id);reject(Error('WP05 calculator gateway unavailable; no readiness assumed'));},15000);
   this.pending.set(id,p=>{clearTimeout(timeout);if(!p.ok)reject(Object.assign(Error(p.error?.message||'WP05 refused'),{code:p.error?.code||'BLOCKED'}));else resolve(p.result);});
   try{window.uibuilder.send({topic:'taaib.cp122.wp05.request',payload:{requestId:id,operation,...extra}});}
   catch(e){clearTimeout(timeout);this.pending.delete(id);reject(e);}
  });
 }
 async loadWp05(){if(this.wp05Busy)return;this.wp05Busy=true;if(!this.loadStarted)this.loadStarted=Date.now();this.ensureLoadTick();this.draw();
  try{this.wp05=await this.requestWp05('discover');this.wp05Error='';}
  catch(e){this.wp05=null;this.wp05Error=`${e.code?e.code+': ':''}${e.message}`;}
  finally{this.wp05Busy=false;this.draw();}
 }
 async continueWp05(){if(this.wp05Busy)return;this.wp05Busy=true;if(!this.loadStarted)this.loadStarted=Date.now();this.ensureLoadTick();this.draw();
  try{this.wp05=await this.requestWp05('continue',{expectedRevision:this.wp05?.revision,patch:{...this.wp05Draft}});this.wp05Draft={};this.wp05Error='';}
  catch(e){this.wp05Error=`${e.code?e.code+': ':''}${e.message}`;}
  finally{this.wp05Busy=false;this.draw();}
 }
 renderWp05(){const _w=this.gateWait(this.wp05Busy,this.wp05,this.wp05Error,'Waiting for a response from the WP05 gateway.');if(_w)return _w;
  const d=this.wp05;if(!d)return `<section class="issue" aria-label="WP05 Calculator/Spark guided integration"><h3>WP05 · Python Calculator & existing Spark</h3><p class="alert">${esc(this.wp05Error||'No trusted host calculator gateway found. Python and Spark qualification remain BLOCKED.')}</p><button data-wp05-action="discover">Retry automatic discovery</button></section>`;
  const mapping=['calculatorProfile','sparkProfile'].map(field=>{
   const opts=d.options?.[field]||[],selected=this.wp05Draft[field]??d.candidate?.[field]??'';
   return `<label><span>${field==='calculatorProfile'?'Existing Python Calculator service':'Optional existing Spark profile'}</span><select data-wp05-field="${field}"><option value="">${field==='sparkProfile'?'Python-only (Spark disabled)':'Choose approved host service'}</option>${opts.map(x=>`<option value="${esc(x)}" ${selected===x?'selected':''}>${esc(x)}</option>`).join('')}</select></label>`;
  }).join('');
  return `<section class="issue" aria-label="WP05 Calculator/Spark guided integration"><h3>CP12.2 WP05 · Discover → Configure → Continue</h3>
   <p><span class="pill ${d.pythonLocalReadiness==='READY_FOR_HOST_GATES'?'ok':'blocked'}">${esc(d.pythonLocalReadiness)}</span> · revision ${esc(d.revision)}</p>
   <p class="secondary">The backend invokes the actual signed Python /v1/capabilities, worker /v1/selftest and Spark compatibility probe. Mere user input cannot mark a check passed.</p>
   <button data-wp05-action="discover">Run automatic checks</button><table><thead><tr><th>Component</th><th>Status</th><th>Next action</th></tr></thead><tbody>
   ${d.checks.map(c=>`<tr><td>${esc(c.id)}</td><td><span class="pill ${statusClass(c.state)}">${esc(c.state)}</span></td><td>${esc(c.message)}</td></tr>`).join('')}</tbody></table>
   <div class="settings">${mapping}</div><p><button class="primary" data-wp05-action="continue">Continue · Save inactive profiles, rerun checks</button></p>
   <p class="secondary">${esc(d.instruction)} No Spark job routing or plant activation is performed by this dashboard. Production STOP.</p>
   ${this.wp05Error?`<p class="alert">${esc(this.wp05Error)}</p>`:''}</section>`;
 }


 requestWp06(operation,extra={}){
  return new Promise((resolve,reject)=>{
   const id='wp06.'+Math.random().toString(36).slice(2)+'.'+Date.now().toString(36);
   const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('WP06 trusted production-integrity gateway unavailable; STOP'));},13000);
   this.pending.set(id,p=>{clearTimeout(timer);if(!p.ok)reject(Object.assign(Error(p.error?.message||'WP06 gated operation refused'),{code:p.error?.code||'WP06_BLOCKED'}));else resolve(p.result);});
   try{window.uibuilder.send({topic:'taaib.cp122.wp06.request',payload:{requestId:id,operation,...extra}});}catch(e){clearTimeout(timer);this.pending.delete(id);reject(e);}
  });
 }
 async loadWp06(){if(this.wp06Busy)return;this.wp06Busy=true;if(!this.loadStarted)this.loadStarted=Date.now();this.ensureLoadTick();this.draw();
  try{this.wp06=await this.requestWp06('discover');this.wp06Error='';}
  catch(e){this.wp06=null;this.wp06Error=`${e.code?e.code+': ':''}${e.message}`;}
  finally{this.wp06Busy=false;this.draw();}
 }
 async continueWp06(){if(this.wp06Busy)return;this.wp06Busy=true;if(!this.loadStarted)this.loadStarted=Date.now();this.ensureLoadTick();this.draw();
  try{this.wp06=await this.requestWp06('continue',{expectedRevision:this.wp06?.revision,patch:{...this.wp06Draft}});this.wp06Draft={};this.wp06Error='';}
  catch(e){this.wp06Error=`${e.code?e.code+': ':''}${e.message}`;}
  finally{this.wp06Busy=false;this.draw();}
 }
 renderWp06(){const _w=this.gateWait(this.wp06Busy,this.wp06,this.wp06Error,'Waiting for a response from the WP06 gateway.');if(_w)return _w;
  const d=this.wp06;
  if(!d)return `<section class="issue" aria-label="WP06 Mongo transaction and eight-output readiness"><h3>WP06 · Mongo production integrity and eight output contracts</h3><p class="alert">${esc(this.wp06Error||'Trusted existing-host probes have not been registered. Production STOP.')}</p><button data-wp06-action="discover">Retry automatic discovery</button></section>`;
  const labels={mongoProfile:'Approved existing Mongo transaction topology',writerProfile:'Approved original Node-RED writer / legacy-branch gate',consumerProfile:'Original eight-output adapter mappings',recoveryProfile:'Verified backup and failure-recovery procedure'};
  const controls=Object.entries(labels).map(([field,label])=>{const opts=d.options?.[field]||[],chosen=this.wp06Draft[field]??d.candidate?.[field]??'';
   return `<label><span>${esc(label)}</span><select data-wp06-field="${esc(field)}"><option value="">Select trusted registered profile</option>${opts.map(x=>`<option value="${esc(x)}" ${x===chosen?'selected':''}>${esc(x)}</option>`).join('')}</select></label>`;}).join('');
  return `<section class="issue" aria-label="WP06 Mongo transaction and eight-output readiness"><h3>CP12.2 WP06 · Discover → Supply host references → Continue</h3>
  <p><span class="pill ${d.blockingCount?'blocked':'ok'}">${esc(d.blockingCount)} / 6 checks blocked</span> · Inactive candidate revision ${esc(d.revision)} · <strong>Production STOP</strong></p>
  <p class="secondary">All results require current trusted backend observations and independent approval. The browser cannot set a gate to VERIFIED, select a live writer, migrate Mongo or publish physical outputs.</p>
  <button data-wp06-action="discover">Run automatic read-only checks</button>
  <table><thead><tr><th>Gate</th><th>Status</th><th>Marek's next action</th></tr></thead><tbody>
  ${d.checks.map(c=>`<tr><td>${esc(c.id)} · ${esc(c.title)}</td><td><span class="pill ${statusClass(c.state)}">${esc(c.state)}</span></td><td>${esc(c.nextAction)}</td></tr>`).join('')}</tbody></table>
  <div class="settings">${controls}</div><p><button class="primary" data-wp06-action="continue">Continue · Save inactive references and rerun trusted probes</button></p>
  <p class="secondary">${esc(d.instruction)}</p>${this.wp06Error?`<p class="alert">${esc(this.wp06Error)}</p>`:''}</section>`;
 }


 requestWp07(operation,extra={}){
  return new Promise((resolve,reject)=>{
   const id='wp07.'+Math.random().toString(36).slice(2)+'.'+Date.now().toString(36);
   const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('WP07 trusted host gateway unavailable; STOP'));},13000);
   this.pending.set(id,p=>{clearTimeout(timer);if(!p.ok)reject(Object.assign(Error(p.error?.message||'WP07 refused'),{code:p.error?.code||'WP07_BLOCKED'}));else resolve(p.result);});
   try{window.uibuilder.send({topic:'taaib.cp122.wp07.request',payload:{requestId:id,operation,...extra}});}catch(e){clearTimeout(timer);this.pending.delete(id);reject(e);}
  });
 }
 async loadWp07(){if(this.wp07Busy)return;this.wp07Busy=true;if(!this.loadStarted)this.loadStarted=Date.now();this.ensureLoadTick();this.draw();
  try{this.wp07=await this.requestWp07('discover');this.wp07Error='';}
  catch(e){this.wp07=null;this.wp07Error=`${e.code?e.code+': ':''}${e.message}`;}
  finally{this.wp07Busy=false;this.draw();}
 }
 async continueWp07(){if(this.wp07Busy)return;this.wp07Busy=true;if(!this.loadStarted)this.loadStarted=Date.now();this.ensureLoadTick();this.draw();
  try{this.wp07=await this.requestWp07('continue',{expectedRevision:this.wp07?.revision,patch:{...this.wp07Draft}});this.wp07Draft={};this.wp07Error='';}
  catch(e){this.wp07Error=`${e.code?e.code+': ':''}${e.message}`;}
  finally{this.wp07Busy=false;this.draw();}
 }
 renderWp07(){const _w=this.gateWait(this.wp07Busy,this.wp07,this.wp07Error,'Waiting for a response from the WP07 gateway.');if(_w)return _w;
  const d=this.wp07;
  if(!d)return `<section class="issue" aria-label="WP07 AAS, security and Timescale assurance"><h3>WP07 · AAS, Keycloak, Timescale and Operational Assurance</h3><p class="alert">${esc(this.wp07Error||'No current trusted host evidence; all eight WP07 checks BLOCKED.')}</p><button data-wp07-action="discover">Retry automatic discovery</button></section>`;
  const labels={aasProfile:'Existing authorized Scaffolding/Smart Manufacturing AAS + BaSyx service',identityProfile:'Existing Keycloak verified JWKS / N9 test profile',telemetryProfile:'Existing Timescale governed read-only window adapter',operationsProfile:'Existing telemetry/backup/evidence/tenant operational profile'};
  const selectors=Object.entries(labels).map(([field,label])=>{const aliases=d.options?.[field]||[],chosen=this.wp07Draft[field]??d.candidate?.[field]??'';
   return `<label><span>${esc(label)}</span><select data-wp07-field="${esc(field)}"><option value="">Select approved registered host alias</option>${aliases.map(x=>`<option value="${esc(x)}" ${x===chosen?'selected':''}>${esc(x)}</option>`).join('')}</select></label>`;}).join('');
  return `<section class="issue" aria-label="WP07 AAS, security and Timescale assurance"><h3>CP12.2 WP07 · Discover → Supply approved references → Continue</h3>
  <p><span class="pill ${d.blockingCount?'blocked':'ok'}">${esc(d.blockingCount)} / 8 checks blocked</span> · Inactive candidate revision ${esc(d.revision)} · <strong>Production STOP</strong></p>
  <p class="secondary">Read-only host probes must independently establish current source, tenant/vCPPS, authorization, BaSyx revision, Timescale quality, JWKS/N9 and verified rollback evidence. Browser input can never supply VERIFIED evidence.</p>
  <button data-wp07-action="discover">Run automatic read-only discovery</button>
  <table><thead><tr><th>Requirement</th><th>Status</th><th>Marek's minimum next action</th></tr></thead><tbody>
  ${(d.checks||[]).map(c=>`<tr><td>${esc(c.id)} · ${esc(c.title)}</td><td><span class="pill ${statusClass(c.state)}">${esc(c.state)}</span></td><td>${esc(c.nextAction)}</td></tr>`).join('')}</tbody></table>
  <div class="settings">${selectors}</div><p><button class="primary" data-wp07-action="continue" ${this.wp07Busy?'disabled':''}>Continue · Save inactive host aliases and rerun checks</button></p>
  <p class="secondary">${esc(d.instruction)} No AAS or Keycloak mutation, Timescale migration, PLC actuation, or production writer changes.</p>${this.wp07Error?`<p class="alert">${esc(this.wp07Error)}</p>`:''}</section>`;
 }

 renderCP10(){const _w=this.gateWait(this.v10Busy,this.v10,this.v10Error,'Waiting for a response from the CP10 gateway.');if(_w)return _w;
  const gates=[
   ['HOST-10-01','host','Group 2 installed source and eight-port wiring'],
   ['HOST-10-02','data','One existing Mongo transactional writer and outbox'],
   ['HOST-10-03','host','Eight consumer projections and parity'],
   ['HOST-10-04','aas','Both structural-edit and AAS cache-rebind workflows'],
   ['HOST-10-05','security','Keycloak/JWKS, cross-tenant and N9 expiry'],
   ['HOST-10-06','importer','Four-workbook import and approved rule promotion'],
   ['HOST-10-07','data','U1–U5 governed evidence and no duplicate telemetry'],
   ['HOST-10-08','validation','G0–G8, rollback and recovery proof']];
  const current=gates.filter(g=>g[1]===this.tab||(this.tab==='overview'&&true));
  if(!current.length)return '';
  const byId=new Map((this.v10?.checks||[]).map(c=>[c.id,c]));
  const blockers=gates.filter(g=>byId.get(g[0])?.status!=='VERIFIED').length;
  return `<section class="issue" aria-label="CP10 host reconciliation"><h3>CP10 · End-to-End Host Reconciliation</h3>
    <p><span class="pill ${blockers?'blocked':'ok'}">${blockers} / 8 unverified</span>
      <strong>Source:</strong> ${esc(this.v10?.hostSourceHash?.slice(0,12)||'not mapped')} ·
      <strong>Last checked:</strong> ${esc(this.v10?.asOf||'never')}</p>
    <p class="secondary">Real deployed-source checks only. Synthetic, expired, cross-tenant or unsigned proof never becomes a pass. This panel has no commit, AAS write or physical-I/O capability.</p>
    ${this.v10Error?`<p class="alert">${esc(this.v10Error)} — configure backend host evidence callbacks before proceeding.</p>`:''}
    <button data-cp10-refresh="1" ${this.busy?'disabled':''}>Refresh trusted host evidence (read only)</button>
    <table><thead><tr><th>Gate</th><th>Verification</th><th>Status</th><th>Next action</th></tr></thead><tbody>
    ${current.map(g=>{const z=byId.get(g[0]);return `<tr><td>${esc(g[0])}</td><td>${esc(g[2])}</td>
      <td><span class="pill ${statusClass(z?.status||'BLOCKED')}">${esc(z?.status||'BLOCKED')}</span></td>
      <td>${z?.collected?.length?`<small>Collected: ${esc(z.collected.join('; '))}</small><br>`:''}${esc(z?.remediation||'Marek: map approved probe and collect current signed live-host acceptance')}</td></tr>`}).join('')}</tbody></table>${this.v10?.proof?`<p class="notice">Evidence bundle ${esc(String(this.v10.proof.sha256||'').slice(0,12))} · ${esc(this.v10.proof.note)}</p>`:''}</section>`;
 }
 async loadV9(){if(this.v9Busy)return;this.v9Busy=true;if(!this.loadStarted)this.loadStarted=Date.now();this.ensureLoadTick();this.draw();
  try{this.v9=await this.requestV9('read');this.v9Error='';}
  catch(e){this.v9Error=`${e.code?e.code+': ':''}${e.message}`;}
  finally{this.v9Busy=false;this.endLoad();}}
 async govern(op){if(this.busy)return;this.beginLoad();this.error='';
  try{
   const rev=this.v9?.revision??0;let args={expectedRevision:rev};
   if(op==='stage') {if(!Object.keys(this.dirty).length)throw Error('Change one or more candidate mappings first');args.patch={...this.dirty};}
   if(op==='approve'){args.reviewNote=this.reviewNote;if(!args.reviewNote||args.reviewNote.trim().length<8)throw Error('A substantial independent review note is required');}
   if(op==='activate'||op==='rollback'){
    if(!window.confirm?.(`Confirm governed ${op} of this exact versioned candidate. The server requires independent operator authorization, signed G0–G8 evidence and verified backup/restore.`))return;
   }
   const result=await this.requestV9(op,args);
   if(op==='stage')this.dirty={};
   if(op==='audit')this.v9Audit=result.events||[];
   if(op==='exportSanitized'){const blob=new Blob([JSON.stringify(result,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='taaib-cp09-sanitized-config.json';a.click();URL.revokeObjectURL(url);}
   if(op!=='audit'&&op!=='exportSanitized')this.v9=await this.requestV9('read');
   this.message=`CP09 ${op}: ${result.state||'complete'}; actual production authority remains host-owned.`;
  }catch(e){this.error=`${e.code?e.code+': ':''}${e.message}`;}
  finally{this.endLoad();}
 }
 renderGovernance(){const _w=this.gateWait(this.v9Busy,this.v9,this.v9Error,'Waiting for a response from the CP09 gateway.');if(_w)return _w;
  const v=this.v9;
  if(!v)return `<section class="issue" aria-label="CP09 governance unavailable"><strong>CP09 Governed Deployment · BLOCKED</strong><p>${esc(this.v9Error||'Awaiting signed host integration and existing Mongo configuration')}</p><p>No activation privileges are inferred from the earlier CP08 diagnostic dashboard.</p></section>`;
  const steps=['CANDIDATE','VALIDATED','APPROVED','ACTIVE'];
  const ci=Math.max(0,steps.indexOf(v.state));
  const blockers=v.validation?.blocking||[];
  const status=esc(v.state||'BLOCKED');
  let panel=`<section class="issue cp09-governance" aria-label="CP09 governed workflow"><h3>CP09 · Governed configuration lifecycle</h3>
   <div class="cp09-steps">${steps.map((t,i)=>`<span class="cp09-step ${v.state===t?'cp09-current':''}">${esc(t)}</span>`).join('')}</div>
   <p><strong>State:</strong> <span class="pill ${v.state==='ACTIVE'?'ok':v.state.includes('BLOCKED')||v.pendingRecovery?'blocked':'attention'}">${status}</span>
   <strong>Revision:</strong> ${esc(v.revision)} · <strong>Required gates:</strong> ${esc(v.requiredGateCount)} · <strong>Deployment:</strong> ${v.active?'Approved host receipt recorded':'not activated'}</p>
   <p class="secondary">Only backend-signed, current-revision G0–G8, SPIPAC, industrial edge-case and mapped-source evidence can qualify for approval. Spark remains optional.</p>`;
  if(['overview','validation'].includes(this.tab)&&v.configDiff?.length){
   panel+=`<h3>Candidate ↔ active configuration · ${v.configDiff.length} changes</h3><table><thead><tr><th>Setting</th><th>Active</th><th>Candidate</th></tr></thead><tbody>${v.configDiff.slice(0,14).map(x=>`<tr><td>${esc(x.id)}</td><td>${esc(x.before??'Not mapped')}</td><td>${esc(x.after??'Unset')}</td></tr>`).join('')}</tbody></table>`;
  }
  if(this.tab==='overview'||this.tab==='validation'){
   panel+=`<div class="cp09-actions"><button data-govern="validate" ${this.busy?'disabled':''}>Validate signed host evidence</button>`;
   if(v.state==='VALIDATED')panel+=`<label>Independent review note <input data-review-note="1" minlength="8" maxlength="300" placeholder="Review evidence, scope and deployment risk" value="${esc(this.reviewNote)}"></label><button data-govern="approve" ${this.busy?'disabled':''}>Approve reviewed candidate</button>`;
   if(v.state==='APPROVED')panel+=`<button class="primary" data-govern="activate" ${this.busy||!v.activationEnabled?'disabled':''}>Activate approved revision (host-gated)</button>`;
   if(['ACTIVE','ROLLBACK_REQUIRED','ACTIVATING','PREPARING'].includes(v.state))panel+=`<button data-govern="rollback" ${this.busy?'disabled':''}>Verify restore / rollback</button>`;
   panel+=`<button data-govern="exportSanitized">Export versioned audit & readiness</button></div>`;
   if(blockers.length)panel+=`<h3>Blocking evidence — ${blockers.length} outstanding</h3><div class="cp09-blockers">${blockers.slice(0,30).map(b=>`<div class="cp09-blocker"><b>${esc(b.id)}</b><span>${esc(b.reason)}</span></div>`).join('')}${blockers.length>30?`<p>${blockers.length-30} additional requirements in sanitized export.</p>`:''}</div>`;
  }
  if(this.tab==='audit')panel+=`<button data-govern="audit">Load scoped audit history</button><table><thead><tr><th>Action</th><th>Revision</th><th>Actor</th><th>Correlation</th></tr></thead><tbody>${this.v9Audit.map(x=>`<tr><td>${esc(x.operation)}</td><td>${esc(x.revision)}</td><td>${esc(x.actorId)}</td><td>${esc(x.correlationId)}</td></tr>`).join('')}</tbody></table>`;
  return panel+'</section>';
 }
 discoveredPatch(){const d=this.data,found=d?.discovery?.discovered||{},patch={};
  for(const [k,x] of Object.entries(found))if(x&&typeof x.value==='string'&&d.candidate?.[k]!==x.value)patch[k]=x.value;return patch;}
 tally(domain){const d=this.data;if(!d)return null;const items=[...d.requirements,...d.carryforward].filter(x=>!domain||x.domain===domain);
  const human=new Set(d.discovery?.humanOnly||[]);
  return {ok:items.filter(x=>x.status==='VERIFIED').length,optional:items.filter(x=>x.status==='OPTIONAL_DISABLED').length,
   open:items.filter(x=>!['VERIFIED','OPTIONAL_DISABLED'].includes(x.status)).length,human:items.filter(x=>x.status!=='VERIFIED'&&human.has(x.id)).length,total:items.length};}
 badge(domain){const t=this.tally(domain);if(!t||!t.total)return '';
  return ` <span class="pill ${t.open?(t.ok?'attention':'blocked'):'ok'}" title="${t.ok} verified automatically, ${t.optional} optional, ${t.open} open">${t.open?`${t.ok}/${t.total-t.optional}`:'✓'}</span>`;}
 renderOptionalModules(domain){
  const mods=[['CP09 governed lifecycle','v9',['overview','validation','audit']],['WP03 guided installation','wp03',['importer','overview']],['WP04 U1–U5 readiness','wp04',['importer','overview']],
   ['WP05 calculator gateway','wp05',['python','spark','overview']],['WP06 data/topology','wp06',['data','validation','overview']],['WP07 AAS/security probes','wp07',['aas','security','data','audit','validation','overview']],
   ['WP08 final acceptance','wp08',['overview','validation','audit']]].filter(m=>m[2].includes(domain)&&!this[m[1]]);
  if(!mods.length)return '';
  const waiting=mods.filter(m=>!this[m[1]+'Error']);
  return `<details class="issue modules"><summary><span class="pill unknown">${waiting.length?'CHECKING…':'NOT INSTALLED'}</span> ${mods.length} optional module(s) ${waiting.length?'not answering yet':'did not answer (no node in this host\'s flows)'}: ${mods.map(m=>esc(m[0])).join(', ')}</summary><p class="secondary">They are not part of the automatic checks above and block nothing on this page. Installing them is a separate step (new nodes are imported into flows by Marek, never by this panel).</p></details>`;}
 renderDiscovery(domain){const dis=this.data?.discovery;if(!dis)return `<p class="alert">Automatic host discovery is not mapped on this server; checks stay UNKNOWN.</p>`;
  const facts=(dis.facts||[]).filter(f=>f.domain===domain||(domain==='overview'&&f.domain==='overview'));
  const t=this.tally(domain==='overview'?null:domain);
  const head=domain==='overview'?'':`<p><span class="pill ${t?.open?(t.ok?'attention':'blocked'):'ok'}">${t?`${t.ok} verified automatically · ${t.optional} optional · ${t.open} open${t.human?` (${t.human} need a person)`:''}`:''}</span></p>`;
  return `${head}${facts.length?`<h3>Found automatically on the server</h3><table class="facts"><tbody>${facts.map(f=>`<tr><td><span class="pill ${f.status==='VERIFIED'?'ok':f.status==='BLOCKED'?'blocked':'unknown'}">${f.status==='VERIFIED'?'OK':f.status==='BLOCKED'?'NO':'INFO'}</span></td><td><strong>${esc(f.label)}</strong></td><td>${esc(f.value)}</td></tr>`).join('')}</tbody></table><p class="notice">Read-only server probes · ${esc(dis.observedAt||'')} · ${esc(dis.durationMs??'?')} ms. Nothing here was typed in.</p>`:''}`;}
 async load(){if(this.busy)return;
  this.beginLoad();
  try{const d=await this.request('read');this.allowed=true;this.data=d;this.error='';}
  catch(e){this.allowed=false;this.data=null;this.error=e?.code==='FORBIDDEN'?'FORBIDDEN: only a Keycloak-verified platform super admin or the tenant admin of this vCPPS can open Startup Configuration.':e?.code==='CP122_STORE_NOT_MAPPED'?'CP122_STORE_NOT_MAPPED: the startup candidate store is not mapped on this host.':((e?.code&&e.code!=='DENIED'?e.code+': ':'')+(e?.message||'Not authorized / not mapped')); }
  finally{this.endLoad();}
 }
 async action(op){if(this.busy)return;this.beginLoad();this.error='';
  try{
   if(op==='stageCandidate'||op==='acceptDiscovered'){
    const patch=op==='acceptDiscovered'?this.discoveredPatch():{...this.dirty};if(!Object.keys(patch).length)throw new Error(op==='acceptDiscovered'?'Nothing new discovered: candidate already matches the host':'No changed settings to stage');
    const response=await this.request('stageCandidate',{expectedRevision:this.data.revision,patch});
    this.dirty={};this.data=await this.request('read');this.allowed=true;this.message=`${op==='acceptDiscovered'?'Discovered values approved — ':''}Candidate revision ${response.revision} saved. Production configuration unchanged.`;
   }else if(op==='exportSanitized'){
    const d=await this.request(op);const blob=new Blob([JSON.stringify(d,null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='taaib-ng-cp07-sanitized-readiness.json';a.click();URL.revokeObjectURL(url);
    this.message='Sanitized readiness report exported.';
   }else{this.data=await this.request(op);this.message='Read-only diagnostics completed; unresolved gates remain blocked.';}
  }catch(e){this.error=`${e.code?e.code+': ':''}${e.message}`;}
  finally{this.endLoad();}
 }
 requestWp08(operation,extra={}){
  return new Promise((resolve,reject)=>{
   const id='wp08.'+Math.random().toString(36).slice(2)+'.'+Date.now().toString(36);
   const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('WP08 signed host readiness unavailable; STOP retained'));},16000);
   this.pending.set(id,p=>{clearTimeout(timer);if(!p.ok)reject(Object.assign(Error(p.error?.message||'WP08 blocked'),{code:p.error?.code||'BLOCKED'}));else resolve(p.result);});
   try{window.uibuilder.send({topic:'taaib.cp122.wp08.request',payload:{requestId:id,operation,...extra}});}
   catch(e){clearTimeout(timer);this.pending.delete(id);reject(e);}
  });
 }
 async loadWp08(){if(this.wp08Busy)return;this.wp08Busy=true;if(!this.loadStarted)this.loadStarted=Date.now();this.ensureLoadTick();this.draw();
  try{this.wp08=await this.requestWp08('discover');this.wp08Error='';}
  catch(e){this.wp08=null;this.wp08Error=`${e.code?e.code+': ':''}${e.message}`;}
  finally{this.wp08Busy=false;this.draw();}}
 async continueWp08(){if(this.wp08Busy)return;this.wp08Busy=true;if(!this.loadStarted)this.loadStarted=Date.now();this.ensureLoadTick();this.draw();
  try{this.wp08=await this.requestWp08('continue',{expectedRevision:this.wp08?.revision,patch:{...this.wp08Draft}});this.wp08Draft={};this.wp08Error='';}
  catch(e){this.wp08Error=`${e.code?e.code+': ':''}${e.message}`;}
  finally{this.wp08Busy=false;this.draw();}}
 renderWp08(){const _w=this.gateWait(this.wp08Busy,this.wp08,this.wp08Error,'Waiting for a response from the WP08 gateway.');if(_w)return _w;
  const d=this.wp08;
  if(!d)return `<section class="issue" aria-label="CP12.2 final readiness"><h3>WP08 · Final industrial acceptance</h3><p class="alert">${esc(this.wp08Error||'Awaiting independently signed live-host evidence. Production remains STOP.')}</p><button data-wp08-action="discover">Retry read-only checks</button></section>`;
  const t=d.tally||{},requirements=d.requirements||[];
  const missing=requirements.filter(c=>c.status!=='VERIFIED');
  const fields=['releaseProfile','industrialEvidenceProfile','recoveryProfile'].map(k=>{
   const values=d.approvedAliases?.[k]||[],selected=this.wp08Draft[k]??d.candidate?.[k]??'';
   return `<label style="display:block;margin:.55rem 0"><strong>${esc(k)}</strong><select data-wp08-field="${esc(k)}" style="max-width:100%;width:100%"><option value="">Approved host alias required</option>${values.map(v=>`<option value="${esc(v)}" ${v===selected?'selected':''}>${esc(v)}</option>`).join('')}</select></label>`;
  }).join('');
  return `<section class="issue" aria-label="CP12.2 final readiness"><h3>WP08 · Final C1–C7 industrial acceptance</h3>
   <p><strong>${esc(t.cases??0)}/40</strong> edge cases · <strong>${esc(t.industries??0)}/5</strong> industry workflows · <strong>${esc(t.gates??0)}/9</strong> host G0–G8 gates</p>
   <p class="alert">${esc(d.status||'STOP')} — Local tests, approved aliases and browser flags never substitute for signed real-host acceptance.</p>
   <button data-wp08-action="discover" ${this.wp08Busy?'disabled':''}>Recheck independently signed host evidence</button>
   <details><summary>Outstanding industrial requirements (${esc(missing.length)})</summary>
    <table><thead><tr><th>Evidence ID</th><th>Requirement</th><th>Status</th></tr></thead><tbody>${missing.map(c=>`<tr><td>${esc(c.id)}</td><td>${esc(c.label||c.id)}</td><td>${esc(c.reason||c.status)}</td></tr>`).join('')}</tbody></table></details>
   <h3>Minimal approved host input</h3><p class="secondary">Select registered profiles only. The server owns all evidence, test execution and independent signatures.</p>
   ${fields}<p><button class="primary" data-wp08-action="continue" ${this.wp08Busy?'disabled':''}>Continue — save inactive aliases and run all checks</button></p>
   <p class="secondary">Configuration revision: ${esc(d.revision)} · This panel cannot activate the plant or alter the original Node-RED writer.</p>
   ${this.wp08Error?`<p class="alert">${esc(this.wp08Error)}</p>`:''}</section>`;
 }
 renderSection(){const elapsed=elapsedSeconds(this.loadStarted);const waiting=this.busy||this.pending.size||(!this.data&&!this.error);if(waiting&&!this.data)return loadingPanel({title:'Loading…',detail:'Waiting for a response from the startup gateway.',elapsed});if(this.isTimeout()&&!this.data)return timeoutPanel({title:'Startup request timed out',message:this.error,hint:'No authorization or readiness was assumed. Log in again or retry.'});if(!this.allowed||!this.data)return `<section class="issue" role="status"><strong>Not authorized / not mapped</strong><p>${esc(this.error||'The startup gateway refused this session or is not mapped. This panel is visible only; the server still enforces authorization and no writes are offered.')}</p></section>`;
  const d=this.data,domain=this.tab;const wp03Guide=['importer','overview'].includes(domain)?this.renderWp03():'';const wp04Guide=['importer','overview'].includes(domain)?this.renderWp04():'';const wp05Guide=['calculator','spark','overview'].includes(domain)?this.renderWp05():'';const wp06Guide=['data','validation','overview'].includes(domain)?this.renderWp06():'';const wp07Guide=['aas','security','data','audit','validation','overview'].includes(domain)?this.renderWp07():'';const wp08Guide=['overview','validation','audit'].includes(domain)?this.renderWp08():'';const discovered=d.discovery?.discovered||{};const acceptable=Object.keys(this.discoveredPatch()).length;
  const requirements=d.requirements.filter(x=>x.domain===domain),carry=d.carryforward.filter(x=>x.domain===domain),settings=(this.v9?.settings||d.settings).filter(x=>x.domain===domain);
  const all=this.tally(null);
  const overview=domain==='overview'?`<div class="overview"><div class="okcard"><strong>${all.ok}</strong><span>Checks verified automatically by the server</span></div><div><strong>${all.open-all.human}</strong><span>Open, waiting for host evidence or data</span></div><div><strong>${all.human}</strong><span>Need a person (approval, test, sign-off)</span></div><div><strong>OFF</strong><span>Advanced execution activation</span></div></div>
   <h3>Status per area</h3><table><tbody>${d.domains.filter(x=>x.id!=='overview').map(x=>{const t=this.tally(x.id);return `<tr><td><button class="linkish" data-domain="${esc(x.id)}">${esc(x.title)}</button></td><td>${t&&t.total?`<span class="pill ${t.open?(t.ok?'attention':'blocked'):'ok'}">${t.ok} OK · ${t.optional} optional · ${t.open} open</span>`:''}</td></tr>`;}).join('')}</tbody></table>
   ${acceptable?`<p class="issue"><strong>${acceptable} value(s) found on the server are not yet approved.</strong> One click saves them as the inactive candidate (audited, revision-checked): <button class="primary" data-action="acceptDiscovered" ${this.busy?'disabled':''}>Accept discovered values</button></p>`:''}
   <p class="alert">${esc(d.readiness.reason)} Activation stays OFF until a person signs G0–G8.</p>`:'';
  const hybrid=domain==='validation'?`<section class="issue" aria-label="CP04 hybrid procedure readiness"><strong>U2 Hybrid Procedures — CP04</strong><p>One approved Node-RED virtual clock, deterministic phase/event ordering, reviewed AAS-bound resource claims, mid-window stops, and a single atomic material + procedure + outbox commit. A missing approval or host evidence remains BLOCKED, never implicitly enabled.</p><p>Confirm CFG-20, CFG-19, CF-12 and G0–G8. Spark is optional.</p></section>`:'';
  const assurance=domain==='security'?`<section class="issue" aria-label="CP05 distributed PLC assurance readiness"><strong>U3 Distributed PLC & Control Assurance — CP05</strong><p>Approved controller scans and phases; signed signal source/delivery, TTL/watchdogs; deterministic drop, delay, duplicate, stuck-signal and offline-controller faults; reviewed no-code interlocks; virtual command arbitration. No second PLC runtime or physical actuator permission.</p><p><span class="pill blocked">U3-01 BLOCKED</span> <span class="pill blocked">U3-02 BLOCKED</span> <span class="pill blocked">U3-03 BLOCKED</span> — until actual scoped host proof and G0–G8. The dashboard cannot authorize a PLC or remove these gates.</p></section>`:'';
  const fidelity=domain==='data'?`<section class="issue" aria-label="CP06 U4 Model Fidelity and Calibration readiness"><strong>U4 Model Fidelity &amp; Calibration — CP06</strong><p>Read-only governed Timescale / approved production and quality windows. AAS-bound stream identity, unit conversion, timestamp alignment, declared exclusions, forward-in-time training/tuning/holdout, per-output error, uncertainty, drift and candidate model cards.</p><p><span class="pill blocked">U4-01 BLOCKED</span> <span class="pill blocked">U4-02 BLOCKED</span> <span class="pill blocked">U4-03 BLOCKED</span> — until actual source provenance, independent real-observation holdout and operator review are evidenced. Synthetic demonstrations are NOT independently validated; calibration cannot change PLC, AAS or live production.</p></section>`:'';
  const ruleReviewUi=domain==='importer'?`<section class="issue" aria-label="Addendum 2 rule review"><strong>Rule review — Addendum 2 PLC rules</strong><p>Narrative Excel rules stay blocked until an engineer enters the typed rule and a different reviewer approves it (row hash bound). Approval only lets the next import preview compile that row; nothing is activated.</p><button data-rule-review-open>Open rule review</button></section>`:'';
  const operatorUi=domain==='importer'?`<section class="issue" aria-label="CP08 Five Operator Workbenches readiness"><strong>U1–U5 Smart Manufacturing Operator Workbenches — CP08</strong><p>One additive UI Builder component runs in BOTH existing <code>/plc-logic</code> (pre-commit authoring) and <code>/dashboard</code> (post-commit operations). Five views: concurrent material flow, hybrid event timeline, distributed control assurance, model fidelity/holdout, and immutable Scenario Laboratory. Current/revision-bound committed projections only; no per-frame Node-RED requests, no duplicate renderer clock and no generated live metrics.</p><p><span class="pill blocked">U8-01 BLOCKED</span> <span class="pill blocked">U8-02 BLOCKED</span> <span class="pill blocked">U8-03 BLOCKED</span> <span class="pill blocked">U8-04 BLOCKED</span> — retain until real approved host evidence, Keycloak scope, large-plant measurements, browser lifecycle parity and signed G0–G8 checks.</p><p>Evidence mappings require exact approved Mongo/AAS/Timescale model revisions. Isolated U4/U5 analysis needs its own server authorization. Browser data is not an authority, and this screen does not enable Group 2.</p></section>`:'';
  const scenario=domain==='spark'?`<section class="issue" aria-label="CP07 U5 Scenario Laboratory and optional Spark readiness"><strong>U5 Scenario Laboratory &amp; Decision Intelligence — CP07</strong><p>Immutable host-approved baseline and model revision; independently scoped branches, deterministic fixed seeds, approved interventions, Python-local checkpointed trials, cancellation/retry and quantitative 2+ input / 2+ output comparisons. Economic margins require approved ERP/ISG or reviewed source assumptions; no accounting or physical control authority.</p><p><span class="pill blocked">U5-01 BLOCKED</span> <span class="pill blocked">U5-02 BLOCKED</span> <span class="pill blocked">U5-03 BLOCKED</span> <span class="pill optional">U5-SPARK OPTIONAL_DISABLED</span></p><p>Existing Spark is optional; no new cluster/container, no dependent PLC scans, and no activation without worker/kernel/driver parity and G0–G8. Default is Python-only with no scenario production writer.</p></section>`:'';
  const cards=carry.length?`<h3>CP00.1 carry-forward | operational closure</h3>${carry.map(x=>`<section class="issue"><div><span class="pill ${statusClass(x.status)}">${esc(x.status)}</span> <strong>${esc(x.id)}</strong> ${esc(x.issue)}</div><p>${esc(x.remediation)}</p>${x.observation?.reason?`<small>Observed: ${esc(x.observation.reason)} · ${esc(x.observation.observedAt)}</small>`:''}</section>`).join('')}`:'';
  const gates=requirements.length?`<h3>Blueprint v3.0 readiness requirements</h3><table><thead><tr><th>Gate</th><th>Requirement</th><th>Evidence / remediation</th></tr></thead><tbody>${requirements.map(x=>`<tr><td>${esc(x.id)}</td><td>${esc(x.title)}</td><td><span class="pill ${statusClass(x.status)}">${esc(x.status)}</span>${x.observation?.reason?`<small> ${esc(x.observation.reason)}</small>`:''}</td></tr>`).join('')}</tbody></table>`:'';
  const edit=settings.length?`<h3>Candidate environment mappings</h3><p class="secondary">Values marked <span class="pill ok">AUTO</span> were found on the server and need no typing. Saving stores an inactive, revisioned candidate only (no secrets, no activation). Empty fields have no automatic source yet.</p>${acceptable?`<p><button class="primary" data-action="acceptDiscovered" ${this.busy?'disabled':''}>Accept discovered values (${acceptable})</button></p>`:''}<div class="settings">${settings.map(s=>`<label><span>${esc(s.description)}${discovered[s.id]?` <span class="pill ok" title="${esc(discovered[s.id].source)}">AUTO</span>`:''}</span>${s.type==='enum'?`<select data-setting="${esc(s.id)}"><option value="">Not specified</option>${['OFF','AUTO','ON'].map(v=>`<option value="${v}" ${(this.dirty[s.id]??this.v9?.candidate?.[s.id]??d.candidate[s.id]??discovered[s.id]?.value)===v?'selected':''}>${v}</option>`).join('')}</select>`:`<input data-setting="${esc(s.id)}" maxlength="180" value="${esc(this.dirty[s.id]??this.v9?.candidate?.[s.id]??d.candidate[s.id]??discovered[s.id]?.value??'')}" autocomplete="off" placeholder="${discovered[s.id]?'':'No automatic source — optional for now'}">`}</label>`).join('')}</div>${this.v9?`<button data-govern="stage" ${this.busy?'disabled':''}>Stage governed CP09 candidate revision</button>`:`<button data-action="stageCandidate" ${this.busy?'disabled':''}>Save edited values as candidate</button>`}`:'';
  const notes=hybrid+assurance+fidelity+scenario+operatorUi;const background=notes?`<details class="issue"><summary>Package background notes (static text from the CP04–CP08 package)</summary>${notes}</details>`:'';
  const g=(x,v)=>v?x:'';
  const inline=(this.busy||this.pending.size)?loadingInline({title:'Loading…',elapsed:elapsedSeconds(this.loadStarted)}):'';
  return inline+overview+this.renderDiscovery(domain)+gates+ruleReviewUi+cards+edit+this.renderCP10()+g(this.renderGovernance(),(this.v9||this.v9Busy||this.isTimeout(this.v9Error))&&['overview','validation','audit'].includes(domain))+g(wp03Guide,this.wp03||this.wp03Busy||this.isTimeout(this.wp03Error))+g(wp04Guide,this.wp04||this.wp04Busy||this.isTimeout(this.wp04Error))+g(wp05Guide,this.wp05||this.wp05Busy||this.isTimeout(this.wp05Error))+g(wp06Guide,this.wp06||this.wp06Busy||this.isTimeout(this.wp06Error))+g(wp07Guide,this.wp07||this.wp07Busy||this.isTimeout(this.wp07Error))+g(wp08Guide,this.wp08||this.wp08Busy||this.isTimeout(this.wp08Error))+this.renderOptionalModules(domain)+background+(!overview&&!cards&&!gates&&!edit?'<p>No checks registered for this domain.</p>':'');
 }
 draw(){
  this.style.display='block';
  const d=this.data;
  this.shadowRoot.innerHTML=`<style>
   :host{position:fixed;right:18px;bottom:18px;z-index:2147483000;font:14px system-ui,sans-serif;color:#142238}
   button,select,input{font:inherit}button{cursor:pointer;border:1px solid #7c99ac;background:#fff;border-radius:7px;padding:8px 11px;color:#113047}
   button:hover{border-color:#078c93}button:disabled{opacity:.5;cursor:not-allowed}.launcher{background:#10334f;color:#fff;border-color:#36a6b1;box-shadow:0 4px 12px #0005}
   .panel{position:fixed;inset:4vh 4vw;width:auto;height:92vh;display:flex;flex-direction:column;background:#fbfdff;color:#192d43;box-shadow:0 13px 44px #0009;border:1px solid #6d9fac;border-radius:12px;overflow:hidden}
   .head{background:#0c2238;color:#fff;padding:16px 22px;display:flex;align-items:center;gap:10px;flex-wrap:wrap}.head h2{font-size:21px;margin:0;flex:1}.head small{opacity:.8}.head button{background:#24435a;color:#fff}
   .main{display:grid;grid-template-columns:240px 1fr;overflow:hidden;flex:1}.side{overflow:auto;border-right:1px solid #d1e1e9;background:#edf4f8;padding:12px}.side button{display:block;width:100%;text-align:left;margin-bottom:7px;background:transparent;border-color:transparent}.side button.selected{background:#d4eaf0;border-color:#53b2ba;font-weight:700}
   .content{overflow:auto;padding:22px;min-width:0}.content h3{font-size:16px;margin:20px 0 10px}.content p{line-height:1.55}.secondary{color:#52697c}.notice{font-size:12px;opacity:.85}.alert{padding:12px;border-left:4px solid #c46a2b;background:#fff2e6}
   .overview{display:grid;grid-template-columns:repeat(4,minmax(110px,1fr));gap:10px}.overview>div{background:white;border:1px solid #c9dce9;padding:14px;border-radius:8px;min-width:0}.overview strong{display:block;font-size:24px}.overview span{font-size:12px}
   .issue{margin:9px 0;padding:12px;background:#fff;border:1px solid #ccd9e2;border-radius:8px}.issue p{margin:8px 0}.issue small{color:#53677c}.pill{display:inline-block;padding:3px 7px;border:1px solid;border-radius:20px;font-size:11px;font-weight:650}.blocked{color:#b22f34;background:#fff3f3;border-color:#d99}.attention{color:#8a5700;background:#fff3d8;border-color:#c8a34a}.unknown{color:#53687b;border-color:#a1b1bf}.ok{color:#127050;background:#e4f8ed;border-color:#8ccaac}.optional{color:#4357a4;background:#e7eafa;border-color:#b2b9e2}.okcard{border-color:#8ccaac!important;background:#f1fbf5!important}.facts td{padding:6px 9px;vertical-align:top}.linkish{border:0;background:none;padding:0;color:#0b5f7a;text-decoration:underline}details.issue summary{cursor:pointer}.side .pill{float:right}
   table{border-collapse:collapse;width:100%;background:#fff}th,td{border-bottom:1px solid #d8e2e9;text-align:left;padding:9px}th{background:#eef4f7}
   .settings{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px}.settings label{display:flex;flex-direction:column;gap:4px}.settings input,.settings select{padding:9px;border:1px solid #aec3d1;border-radius:6px;background:white;min-width:0}
   .cp09-steps{display:flex;flex-wrap:wrap;gap:7px;margin:10px 0}.cp09-step{padding:7px 11px;border-radius:7px;background:#eef1f5;color:#40546b;font-size:12px;font-weight:700}.cp09-current{background:#d5e8e9;color:#006875;border:1px solid #2996a0}.cp09-actions{display:flex;gap:9px;flex-wrap:wrap;align-items:end;margin:14px 0}.cp09-actions label{display:grid;gap:5px;flex:1;min-width:210px}.cp09-actions input{padding:8px;border-radius:6px;border:1px solid #a9bfcb}.cp09-blockers{max-height:280px;overflow-y:auto;border:1px solid #d9e0e5;border-radius:8px}.cp09-blocker{display:grid;grid-template-columns:75px 1fr;gap:10px;padding:7px 10px;border-bottom:1px solid #e0e6ea;font-size:12px}.cp09-blocker b{color:#a3333c}
   .foot{padding:12px 22px;background:#e7f0f5;border-top:1px solid #c3d6e4;display:flex;gap:12px;align-items:center;flex-wrap:wrap}.primary{background:#027f88;color:white;border:0}.error{color:#ab2535;font-weight:bold}.message{color:#216c54}
   @media(max-width:760px){.main{grid-template-columns:1fr}.side{display:flex;flex-wrap:nowrap;overflow:auto;min-height:48px;padding:5px}.side button{white-space:nowrap;width:auto}.overview{grid-template-columns:repeat(2,1fr)}}
   ${CP12_LOADING_STYLE}
  </style><button class="launcher" data-toggle="1" aria-expanded="${this.open}">Startup Configuration · CP10</button>
  ${this.open?`<div class="panel" role="dialog" aria-modal="true" aria-label="TAAIB Startup Configuration Dashboard"><div class="head"><h2>Integration & Configuration Workbench</h2><small>CP10 host reconciliation · U1–U5 · ${esc(d?.scope?.vcppsId||'Scope unverified')} · Candidate only</small><button data-toggle="1" aria-label="Close dashboard">Close ×</button></div>
  <div class="main"><nav class="side" aria-label="Startup configuration domains">${(d?.domains||[]).map(x=>`<button data-domain="${esc(x.id)}" class="${x.id===this.tab?'selected':''}">${esc(x.title)}${x.id==='overview'?'':this.badge(x.id)}</button>`).join('')}</nav><article class="content"><h2>${esc(d?.domains?.find(x=>x.id===this.tab)?.title||'Loading')}</h2><p class="secondary">${esc(d?.domains?.find(x=>x.id===this.tab)?.description||'')}</p>${this.renderSection()}</article></div>
  <div class="foot">${this.allowed?`<button data-action="runChecks" ${this.busy?'disabled':''}>Run safe read-only checks</button><button data-action="exportSanitized" ${this.busy?'disabled':''}>Export sanitized evidence</button>`:''}<span class="notice">CP09 governed lifecycle; no activation without signed host G0–G8, independent reviewer and verified backup.</span>${this.error?`<span class="error" role="alert">${esc(this.error)}</span>`:this.message?`<span class="message" role="status">${esc(this.message)}</span>`:''}</div></div>`:''}`;
  this.shadowRoot.querySelectorAll('[data-cp10-refresh]').forEach(e=>e.addEventListener('click',()=>this.loadV10()));
  this.shadowRoot.querySelectorAll('[data-wp03-action]').forEach(e=>e.addEventListener('click',()=>{if(e.dataset.wp03Action==='continue')this.continueWp03();else this.loadWp03();}));
  this.shadowRoot.querySelectorAll('[data-wp08-action]').forEach(e=>e.addEventListener('click',()=>{if(e.dataset.wp08Action==='continue')this.continueWp08();else this.loadWp08();}));
  this.shadowRoot.querySelectorAll('[data-wp08-field]').forEach(e=>e.addEventListener('change',()=>{this.wp08Draft[e.dataset.wp08Field]=e.value;}));
  this.shadowRoot.querySelectorAll('[data-wp07-action]').forEach(e=>e.addEventListener('click',()=>{if(e.dataset.wp07Action==='continue')this.continueWp07();else this.loadWp07();}));
  this.shadowRoot.querySelectorAll('[data-wp07-field]').forEach(e=>e.addEventListener('change',()=>{this.wp07Draft[e.dataset.wp07Field]=e.value;}));
  this.shadowRoot.querySelectorAll('[data-wp06-action]').forEach(e=>e.addEventListener('click',()=>{if(e.dataset.wp06Action==='continue')this.continueWp06();else this.loadWp06();}));
  this.shadowRoot.querySelectorAll('[data-wp06-field]').forEach(e=>e.addEventListener('change',()=>{this.wp06Draft[e.dataset.wp06Field]=e.value;}));
  this.shadowRoot.querySelectorAll('[data-wp05-action]').forEach(e=>e.addEventListener('click',()=>{if(e.dataset.wp05Action==='continue')this.continueWp05();else this.loadWp05();}));
  this.shadowRoot.querySelectorAll('[data-wp05-field]').forEach(e=>e.addEventListener('change',()=>{this.wp05Draft[e.dataset.wp05Field]=e.value;}));
  this.shadowRoot.querySelectorAll('[data-wp04-action]').forEach(e=>e.addEventListener('click',()=>{if(e.dataset.wp04Action==='continue')this.continueWp04();else this.loadWp04();}));
  this.shadowRoot.querySelectorAll('[data-wp04-field]').forEach(e=>e.addEventListener('change',()=>{this.wp04Draft[e.dataset.wp04Field]=e.value;}));
  this.shadowRoot.querySelectorAll('[data-wp03-field]').forEach(e=>e.addEventListener('input',()=>{this.wp03Draft[e.dataset.wp03Field]=e.value;}));
  this.shadowRoot.querySelectorAll('[data-toggle]').forEach(e=>e.addEventListener('click',()=>{this.open=!this.open;this.draw();}));
  this.shadowRoot.querySelectorAll('[data-domain]').forEach(e=>e.addEventListener('click',()=>{this.tab=e.dataset.domain;this.draw();}));
  this.shadowRoot.querySelectorAll('[data-rule-review-open]').forEach(e=>e.addEventListener('click',()=>{if(window.taaibRuleReview)window.taaibRuleReview.open();else{this.error='Rule review UI is not loaded; reload the page.';this.draw();}}));
  this.shadowRoot.querySelectorAll('[data-action]').forEach(e=>e.addEventListener('click',()=>this.action(e.dataset.action)));
  this.shadowRoot.querySelectorAll('[data-govern]').forEach(e=>e.addEventListener('click',()=>this.govern(e.dataset.govern)));
  this.shadowRoot.querySelectorAll('[data-review-note]').forEach(e=>e.addEventListener('input',()=>{this.reviewNote=e.value;}));
  this.shadowRoot.querySelectorAll('[data-setting]').forEach(e=>e.addEventListener('change',()=>{this.dirty[e.dataset.setting]=e.value||null;}));
 }
}
customElements.define('taaib-startup-config',TaaibStartupConfiguration);
const mount=()=>{if(!document.querySelector('taaib-startup-config'))document.body.append(document.createElement('taaib-startup-config'));};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount);else mount();
// CP12.2: Addendum 2 rule review overlay (typed rule + independent approval), opened from the importer domain.
// Loaded separately so a missing or failing file can never break this panel.
import('./rule-review.mjs').catch(e=>console.warn('[taaib-cp122] rule review UI not loaded: '+e.message));
