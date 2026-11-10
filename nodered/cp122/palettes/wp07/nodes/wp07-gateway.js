'use strict';
const {createGuidedService}=require('../lib/wp07-guided-service');
module.exports=function(RED){
 function WP07(config){RED.nodes.createNode(this,config);const node=this;
  node.on('input',async(msg,_send,done)=>{
   if(config.enabled!==true||msg?.topic!=='taaib.cp122.wp07.request'){done?.();return;}
   const runtime=RED.settings?.taaibWp07Runtime;
   if(!runtime){node.warn('WP07_TRUSTED_RUNTIME_NOT_REGISTERED');done?.();return;}
   try{const x=await createGuidedService(runtime).handle(msg);
    if(x?.target)node.send([{topic:'taaib.cp122.wp07.reply',_socketId:x.target,payload:{requestId:x.requestId,ok:true,result:x.result}}]);done?.();
   }catch(e){
    try{const a=await runtime.resolveActor(msg),target=await runtime.resolveTarget(msg,a);
     if(a?.verified===true&&target)node.send([{topic:'taaib.cp122.wp07.reply',_socketId:target,
      payload:{requestId:String(msg?.payload?.requestId||'invalid').slice(0,100),ok:false,error:{code:e.code||'WP07_BLOCKED',message:'Read-only host assurance failed; STOP'}}}]);
    }catch(_){/* no unicast identity, no response */}done?.();
   }
  });
 }
 RED.nodes.registerType('taaib-wp07-assurance',WP07);
};
