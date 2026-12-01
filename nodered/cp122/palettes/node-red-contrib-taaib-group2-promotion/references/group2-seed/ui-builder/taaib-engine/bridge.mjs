/** Client message transport. A trusted host must authorize and route every request. */
export function createUibuilderTransport(client, {timeoutMs=15000}={}) {
  if (!client || typeof client.send!=='function'||typeof client.onChange!=='function') throw Error('A running existing UIBUILDER client is required');
  const pending=new Map();let seq=0,closed=false;
  const callback=(msg)=>{
    if(!msg||msg.topic!=='taaib.engine.reply'||typeof msg.correlationId!=='string')return;
    const entry=pending.get(msg.correlationId);if(!entry)return;
    clearTimeout(entry.timer);pending.delete(msg.correlationId);
    if(!msg.payload?.ok){const e=new Error(msg.payload?.error?.message||'Engine request rejected');e.code=msg.payload?.error?.code||'ENGINE_ERROR';entry.reject(e);}
    else entry.resolve(msg.payload.result);
  };
  const unsubscribe=client.onChange('msg',callback);
  return {
    request(payload){
      if(closed)return Promise.reject(Error('Transport closed'));
      if(!payload||typeof payload.operation!=='string')return Promise.reject(Error('Missing operation'));
      const id=`eng-ui-${Date.now().toString(36)}-${++seq}`;
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{pending.delete(id);const error=new Error('Engine response timed out');error.code='ENGINE_TIMEOUT';reject(error)},timeoutMs);
        pending.set(id,{resolve,reject,timer});
        try{client.send({topic:'taaib.engine.ui.request',correlationId:id,payload});}
        catch(e){clearTimeout(timer);pending.delete(id);reject(e)}
      });
    },
    close(){closed=true;for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error('Transport closed'))}pending.clear();
      if(typeof client.cancelChange==='function')try{client.cancelChange('msg',unsubscribe)}catch(_){}
      else if(unsubscribe&&typeof unsubscribe.cancel==='function')unsubscribe.cancel()
    }
  };
}
