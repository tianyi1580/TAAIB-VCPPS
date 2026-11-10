'use strict';
/** Two new, opt-in, separately-wired Node-RED nodes. No mutation of host execution. */
const {HostEvidenceStore,HostEngineUiService}=require('./host-service');
const stores=new WeakMap();
function register(RED){
 const settings=RED.settings||{};
 let store=stores.get(RED);
 if(!store){store=new HostEvidenceStore();stores.set(RED,store);}
 function Collector(config){
  RED.nodes.createNode(this,config);const node=this;
  if(config.enabled!==true){node.status({fill:'grey',shape:'ring',text:'disabled (opt-in)'});return;}
  if(typeof settings.taaibGroup2VerifySnapshot!=='function'){
   node.status({fill:'red',shape:'ring',text:'trusted snapshot hook required'});node.warn('CP06 collector fail-closed: taaibGroup2VerifySnapshot missing');return;
  }
  node.on('input',async(msg,send,done)=>{
   try{
    if(msg.topic!=='taaib.engine.host.snapshot')return done?.();
    // This collector MUST be wired only from the existing cyclic subflow output 1.
    // The browser cannot supply verified scope, even if it forges a topic.
    const verified=await settings.taaibGroup2VerifySnapshot(msg);
    if(!verified||typeof verified.tenantId!=='string'||typeof verified.vcppsId!=='string')throw Error('Trusted snapshot binding missing');
    const r=store.record(msg.payload,verified);
    node.status({fill:'green',shape:'dot',text:`Scan ${r.scanId} observed`});done?.();
   }catch(e){node.error(`Read-only host snapshot rejected: ${e.message}`);done?.(e)}
  });
 }
 function Gateway(config){
  RED.nodes.createNode(this,config);const node=this;
  if(config.enabled!==true){node.status({fill:'grey',shape:'ring',text:'disabled (opt-in)'});return;}
  let service;
  try{
   service=new HostEngineUiService({store,
    resolveActor:settings.taaibGroup2ResolveActor,
    resolveTarget:settings.taaibGroup2TrustedUiTarget,
    validateCurrent:settings.taaibGroup2ValidateCurrent,
    control:settings.taaibGroup2UiControl,
    replay:settings.taaibGroup2Replay,
    audit:settings.taaibGroup2Audit
   });
  }catch(e){node.status({fill:'red',shape:'ring',text:'verified host hooks required'});node.warn(`CP06 gateway fail-closed: ${e.message}`);return;}
  node.status({fill:'green',shape:'dot',text:'authorized read views ready'});
  node.on('input',async(msg,send,done)=>{
   send=send||((m)=>node.send(m));
   if(msg.topic!=='taaib.engine.ui.request')return done?.();
   // correlationId is never allowed to authorize scope or routing.
   let target=null;
   try{
    const request={...msg.payload,correlationId:msg.correlationId};
    const r=await service.handle(request,msg);
    target=r.target;
    send([{topic:'taaib.engine.reply',correlationId:r.correlationId,payload:{ok:true,result:r.result},_uib:{clientId:target}},null]);done?.();
   }catch(e){
    // For errors: re-resolve verified actor/target, never use browser-supplied target.
    try{
     const actor=await settings.taaibGroup2ResolveActor?.(msg,msg.payload?.operation);
     target=actor&&await settings.taaibGroup2TrustedUiTarget?.(msg,actor);
     if(target&&target===actor.clientId)send([{topic:'taaib.engine.reply',correlationId:String(msg.correlationId||'').slice(0,128),payload:{ok:false,error:{code:e.code||'REQUEST_REJECTED',message:String(e.message).slice(0,240)}},_uib:{clientId:target}},null]);
    }catch{}
    send([null,{topic:'taaib.engine.audit-error',payload:{code:e.code||'REQUEST_REJECTED',operation:String(msg.payload?.operation||'').slice(0,64)}}]);
    done?.();
   }
  });
 }
 RED.nodes.registerType('taaib-group2-evidence-collector',Collector);
 RED.nodes.registerType('taaib-group2-engine-ui-gateway',Gateway);
}
module.exports=register;
