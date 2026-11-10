'use strict';
/* Bundled installable gateway. No execution/write authority. Existing UIBUILDER
 * router already owns the session; this node sends scoped replies to that socket.
 */
const {createWp04StartupService}=require('../lib/startup-readiness');
module.exports=function(RED){
 function Wp04Readiness(config){
  RED.nodes.createNode(this,config);
  const node=this;
  node.on('input',async msg=>{
   if(msg?.topic!=='taaib.cp122.wp04.request')return;
   if(config.enabled!==true)return; // disabled-by-default unless host owner enables after staging
   const r=RED.settings?.taaibWp04Runtime;
   if(!r||typeof r.resolveActor!=='function'||typeof r.resolveTarget!=='function'||!r.store){node.warn('WP04_TRUSTED_RUNTIME_UNAVAILABLE');return;}
   try{
    const service=createWp04StartupService(r);
    const result=await service.handle(msg);
    if(!result?.target)return;
    node.send([{topic:'taaib.cp122.wp04.reply',_socketId:result.target,payload:{requestId:result.requestId,ok:true,result:result.result}}]);
   }catch(e){
    // Only host-owned socket identity may receive a non-sensitive refusal.
    try{
     const actor=await r.resolveActor(msg),target=await r.resolveTarget(msg,actor);
     if(!actor?.verified||!target)return;
     node.send([{topic:'taaib.cp122.wp04.reply',_socketId:target,payload:{requestId:String(msg.payload?.requestId||'invalid').slice(0,100),ok:false,error:{code:e.code||'WP04_UNAVAILABLE',message:'Host-scope read-model validation refused'}}}]);
    }catch(_){/* never broadcast an unverified refusal */}
   }
  });
 }
 RED.nodes.registerType('taaib-wp04-readiness',Wp04Readiness);
};
