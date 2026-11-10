'use strict';
const {createWp05StartupService}=require('../lib/wp05-guided-service');
module.exports=function(RED){
 function WP05(config){
  RED.nodes.createNode(this,config);const node=this;
  node.on('input',async msg=>{
   if(msg?.topic!=='taaib.cp122.wp05.request'||config.enabled!==true)return;
   const r=RED.settings?.taaibWp05Runtime;
   if(!r){node.warn('WP05_NO_TRUSTED_HOST_CALLBACKS');return;}
   try{
    const out=await createWp05StartupService(r).handle(msg);
    if(out?.target)node.send([{topic:'taaib.cp122.wp05.reply',_socketId:out.target,payload:{requestId:out.requestId,ok:true,result:out.result}}]);
   }catch(e){
    try{
     const actor=await r.resolveActor(msg);const target=await r.resolveTarget(msg,actor);
     if(actor?.verified===true&&target)
      node.send([{topic:'taaib.cp122.wp05.reply',_socketId:target,payload:{requestId:String(msg.payload?.requestId||'invalid').slice(0,100),ok:false,error:{code:e.code||'WP05_BLOCKED',message:'Trusted calculator integration refused; production STOP'}}}]);
    }catch(_){/* no broadcast to unknown session */}
   }
  });
 }
 RED.nodes.registerType('taaib-wp05-readiness',WP05);
};
