/* Shared CP12 loading / timeout UI (dark theme).
 * Imported by plc-logic and dashboard copies; keep both files identical.
 * Production values are never invented while a gateway request is in flight.
 */
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export const CP12_LOADING_STYLE=`
.loading{padding:40px 20px;text-align:center;border:1px solid #2c5370;border-radius:9px;color:#e4f2ff;background:#102b43}
.loading strong{display:block;font-size:18px;margin:14px 0 6px;color:#4fe0d0}
.loading p{color:#b5cadb;margin:0 0 14px}
.loading-elapsed{font-variant-numeric:tabular-nums;color:#a9bfd1}
.loading-spinner{width:36px;height:36px;margin:0 auto;border:3px solid #234860;border-top-color:#40d2c3;border-radius:50%;animation:spin .8s linear infinite}
.loading-spinner.sm{width:18px;height:18px;border-width:2px;margin:0}
.loading-track{height:6px;background:#0d2136;border:1px solid #3c5c76;border-radius:99px;overflow:hidden;max-width:360px;margin:0 auto 16px}
.loading-bar{height:100%;width:35%;background:linear-gradient(90deg,#1a6f70,#40d2c3);border-radius:99px;animation:indet 1.4s ease-in-out infinite}
.loading-inline{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 12px;margin:0 0 14px;border:1px solid #2c5370;border-radius:8px;background:#102b43;color:#e4f2ff}
.loading-inline strong{color:#4fe0d0;font-size:14px}
.loading-inline .loading-track{margin:0;flex:1;min-width:120px;max-width:none}
.empty{padding:32px 15px;text-align:center;border:1px dashed #4b6880;border-radius:9px;color:#b5cadb;background:#102b43}
.emptyicon{font-size:32px;display:block;color:#46c3c4}
.timeout{border-color:#a45b66;background:#3a1d28}
.timeout strong{color:#ffbec9;display:block;margin:8px 0}
.timeout p{color:#ffbec9}
@keyframes spin{to{transform:rotate(360deg)}}
@keyframes indet{0%{transform:translateX(-120%)}100%{transform:translateX(320%)}}
@media(prefers-reduced-motion:reduce){.loading-spinner,.loading-bar{animation:none!important}.loading-bar{width:100%;opacity:.55}}
`.replace(/\n/g,'');

export const CP12_TIMEOUT_RE=/timed out|did not respond/i;

export function isTimeoutMessage(x){return CP12_TIMEOUT_RE.test(String(x||''));}

export function elapsedSeconds(startedAt,now=Date.now()){return Math.max(0,Math.floor((now-(startedAt||now))/1000));}

export function loadingPanel({title='Loading…',detail='',elapsed=0}={}){
  return `<section class="loading" role="status" aria-live="polite" aria-busy="true"><div class="loading-spinner" aria-hidden="true"></div><strong>${esc(title)}</strong><p class="loading-elapsed">Elapsed <span data-elapsed>${esc(String(elapsed))}</span> s</p><div class="loading-track" aria-hidden="true"><div class="loading-bar"></div></div>${detail?`<p>${esc(detail)}</p>`:''}</section>`;
}

export function loadingInline({title='Loading…',elapsed=0}={}){
  return `<div class="loading-inline" role="status" aria-live="polite" aria-busy="true"><div class="loading-spinner sm" aria-hidden="true"></div><strong>${esc(title)}</strong><span>Elapsed <span data-elapsed>${esc(String(elapsed))}</span> s</span><div class="loading-track"><div class="loading-bar"></div></div></div>`;
}

export function timeoutPanel({title='Request timed out',message='',hint=''}={}){
  return `<section class="empty timeout" role="alert"><span class="emptyicon" aria-hidden="true">!</span><strong>${esc(title)}</strong>${message?`<p>${esc(message)}</p>`:''}${hint?`<p>${esc(hint)}</p>`:''}</section>`;
}

export function startElapsedTicker(getRoot,{isActive,getStarted,intervalMs=250}={}){
  const tick=()=>{
    if(typeof isActive==='function'&&!isActive())return false;
    const root=typeof getRoot==='function'?getRoot():getRoot;
    if(!root)return true;
    const started=typeof getStarted==='function'?getStarted():getStarted;
    const n=String(elapsedSeconds(started));
    root.querySelectorAll('[data-elapsed]').forEach(el=>{el.textContent=n;});
    return true;
  };
  const id=setInterval(()=>{if(tick()===false)clearInterval(id);},intervalMs);
  tick();
  return ()=>clearInterval(id);
}

function unwrapState(wiz){
  if(!wiz)return null;
  const st=wiz.state;
  if(!st)return null;
  return st.value||st;
}

export function findAddendumWizard(root=document){
  if(globalThis.addendumWizard&&unwrapState(globalThis.addendumWizard))return globalThis.addendumWizard;
  if(globalThis.taaibAddendumWizard&&unwrapState(globalThis.taaibAddendumWizard))return globalThis.taaibAddendumWizard;
  const app=root.querySelector?.('#app');
  const inst=app?.__vue_app__?._instance;
  const seen=new Set();
  const walk=n=>{
    if(!n||seen.has(n))return null;
    seen.add(n);
    for(const p of [n.proxy,n.setupState,n.ctx,n.proxy?.$]){
      if(p?.addendumWizard&&unwrapState(p.addendumWizard))return p.addendumWizard;
    }
    if(n.subTree?.component){
      const found=walk(n.subTree.component);if(found)return found;
    }
    const ch=n.subTree?.children;
    if(Array.isArray(ch)){
      for(const c of ch){const found=walk(c.component||c);if(found)return found;}
    }
    return null;
  };
  return walk(inst);
}

export function installAddendumLoading({root=document,getWizard=findAddendumWizard}={}){
  if(root.getElementById?.('cp12-loading-style')||root.querySelector?.('#cp12-loading-style')){
    /* style may already be present */
  }else{
    const style=root.createElement('style');
    style.id='cp12-loading-style';
    style.textContent=CP12_LOADING_STYLE;
    (root.head||root.documentElement||root).appendChild(style);
  }
  let started=0;
  const tick=()=>{
    const host=root.querySelector('.addendum2-body')||root.querySelector('.addendum2-import');
    if(!host)return;
    const wiz=getWizard(root);
    const st=unwrapState(wiz);
    let slot=host.querySelector('[data-cp12-addendum-loading]');
    const busy=!!st?.isBusy;
    const err=st?.error||'';
    const timed=isTimeoutMessage(err);
    if(busy){
      if(!started)started=Date.now();
      if(!slot){slot=root.createElement('div');slot.setAttribute('data-cp12-addendum-loading','1');host.insertBefore(slot,host.firstChild);}
      const step=st.step||'';
      const title=step==='review'||st.preview?'Loading…':(st.uploadProgress>0&&st.uploadProgress<100?'Loading…':'Loading…');
      slot.innerHTML=loadingPanel({title,detail:'Waiting for a response from the import gateway.',elapsed:elapsedSeconds(started)});
    }else if(timed){
      started=0;
      if(!slot){slot=root.createElement('div');slot.setAttribute('data-cp12-addendum-loading','1');host.insertBefore(slot,host.firstChild);}
      slot.innerHTML=timeoutPanel({title:'Import request timed out',message:err,hint:'Nothing was committed. Retry the preview when the server is available.'});
    }else{
      started=0;
      slot?.remove();
    }
  };
  const id=setInterval(tick,250);
  tick();
  return ()=>clearInterval(id);
}
