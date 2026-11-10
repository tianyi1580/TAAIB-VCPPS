'use strict';
const {createStartupService}=require('../lib/admin/cp01-startup-service');
const ALLOWED=new Set(['taaib.nextgen.startup.request','taaib.cp10.reconcile.request']);
module.exports=function(RED){
 function Foundation(config){
  RED.nodes.createNode(this,config);const node=this;
  if(config.enabled!==true&&config.enabled!=='true'){node.status({fill:'grey',shape:'ring',text:'DISABLED'});return;}
  const h=RED.settings?.taaibWp08Foundation;
  if(!h||typeof h.resolveActor!=='function'||typeof h.resolveTarget!=='function'||
     typeof h.store?.read!=='function'||typeof h.store?.casCandidate!=='function'||typeof h.store?.audit!=='function'||
     typeof h.probe!=='function'){
   node.status({fill:'red',shape:'ring',text:'BLOCKED: trusted startup hooks missing'});return;
  }
  const service=createStartupService({resolveActor:h.resolveActor,resolveTarget:h.resolveTarget,
   store:h.store,probe:h.probe});
  node.on('input',async(msg,send,done)=>{
   if(!ALLOWED.has(msg?.topic)||typeof msg?.payload?.requestId!=='string'||msg.payload.requestId.length>128){if(done)done();return;}
   let client;
   try{
    const actor=await h.resolveActor(msg);if(!actor||actor.verified!==true||!actor.clientId)throw Error('UNVERIFIED_ADMIN');
    const selected=await h.resolveTarget(msg,actor);if(typeof selected!=='string'||!selected||selected.length>128)throw Error('UNTRUSTED_SOCKET');client=selected;
    if(msg.topic==='taaib.nextgen.startup.request'){
     const response=await service.handle(msg);
     send({topic:'taaib.nextgen.startup.reply',_socketId:client,payload:{requestId:response.requestId,ok:true,result:response.data}});
    }else if(msg.topic==='taaib.cp10.reconcile.request'){
     if(msg.payload.operation!=='inspect'||typeof h.cp10ReadOnlyInspect!=='function')throw Error('CP10_READ_ONLY_NOT_INSTALLED');
     const data=await h.cp10ReadOnlyInspect({actor,scope:{tenantId:actor.tenantId,vcppsId:actor.vcppsId},readOnly:true});
     send({topic:'taaib.cp10.reconcile.reply',_socketId:client,payload:{requestId:msg.payload.requestId,ok:true,result:data}});
    }
   }catch(e){
    if(client)send({topic:msg.topic==='taaib.nextgen.startup.request'?'taaib.nextgen.startup.reply':'taaib.cp10.reconcile.reply',_socketId:client,
      payload:{requestId:msg.payload.requestId,ok:false,error:{code:e.code||'HOST_HOOK_UNAVAILABLE',message:'Trusted host verification unavailable'}}});
   }finally{if(done)done();}
  });
 }
 RED.nodes.registerType('taaib-wp08-foundation',Foundation);
};
