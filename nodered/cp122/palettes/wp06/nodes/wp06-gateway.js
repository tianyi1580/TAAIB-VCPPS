'use strict';
const {createGuidedService}=require('../lib/wp06-guided-service');
module.exports=function(RED){
 function WP06(config){
  RED.nodes.createNode(this,config);const node=this;
  node.on('input',async(msg,_send,done)=>{
   // Disabled even if a misplaced active flow references it until an operator
   // explicitly checks the reviewed node configuration AND trusted hooks exist.
   if(config.enabled!==true||msg?.topic!=='taaib.cp122.wp06.request'){done?.();return;}
   const runtime=RED.settings?.taaibWp06Runtime;
   if(!runtime){node.warn('WP06_TRUSTED_RUNTIME_NOT_REGISTERED');done?.();return;}
   try{
    const res=await createGuidedService(runtime).handle(msg);
    if(res?.target)node.send([{topic:'taaib.cp122.wp06.reply',_socketId:res.target,
     payload:{requestId:res.requestId,ok:true,result:res.result}}]);done?.();
   }catch(e){
    // Reply only over the independently verified socket; never broadcast a
    // scope-bearing failure to unverified clients.
    try{const a=await runtime.resolveActor(msg),t=await runtime.resolveTarget(msg,a);
     if(a?.verified===true&&t){node.send([{topic:'taaib.cp122.wp06.reply',_socketId:t,
       payload:{requestId:String(msg?.payload?.requestId||'invalid').slice(0,100),ok:false,
        error:{code:e.code||'WP06_BLOCKED',message:'Host integrity probe refused; production STOP'}}}]);}}
    catch(_){/* never broadcast untrusted error */}
    done?.();
   }
  });
 }
 RED.nodes.registerType('taaib-wp06-integrity',WP06);
};
