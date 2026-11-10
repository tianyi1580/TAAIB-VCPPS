'use strict';
const {createWp08Service}=require('../lib/wp08-guided-service');
const catalog=require('../lib/catalog.json');
module.exports=function(RED){
 function Wp08Gateway(config){
  RED.nodes.createNode(this,config);const node=this;
  if(config.enabled!==true&&config.enabled!=='true'){node.status({fill:'grey',shape:'ring',text:'DISABLED — no live operations'});return;}
  const settings=RED.settings||{};
  const h=settings.taaibWp08Host;
  if(!h||typeof h.resolveActor!=='function'||typeof h.trustedTarget!=='function'||typeof h.lookupEvidence!=='function'||typeof h.verifyHostProof!=='function'||typeof h.store?.get!=='function'||typeof h.store?.compareAndSwap!=='function'){
   node.status({fill:'red',shape:'ring',text:'BLOCKED: trusted hooks missing'});return;
  }
  let service;
  try{service=createWp08Service({...h,catalog});}catch(_){node.status({fill:'red',shape:'ring',text:'BLOCKED: registration invalid'});return;}
  node.on('input',async(msg,send,done)=>{
   const payload=msg?.payload;
   if(msg?.topic!=='taaib.cp122.wp08.request'||!payload||!['discover','continue'].includes(payload.operation)||typeof payload.requestId!=='string'||payload.requestId.length>128){if(done)done();return;}
   try{
    const target=await h.trustedTarget(msg);if(!target||typeof target!=='object'||typeof target.socketId!=='string'||!target.socketId||target.socketId.length>128){if(done)done();return;}
    const result=await service.handle(payload,msg);
    send({topic:'taaib.cp122.wp08.reply',payload:{ok:true,requestId:payload.requestId,result},_socketId:target.socketId});
   }catch(e){try{const target=await h.trustedTarget(msg);if(target?.socketId)send({topic:'taaib.cp122.wp08.reply',payload:{ok:false,requestId:payload.requestId,error:{code:e.code||'BLOCKED',message:'Trusted WP08 validation failed'}},_socketId:target.socketId});}catch(_){} }
   finally{if(done)done();}
  });
 }
 RED.nodes.registerType('taaib-wp08-final-readiness',Wp08Gateway);
};
