'use strict';
const {AddendumWizardService}=require('./service');
function register(RED){
  function AddendumImportGateway(config){
    RED.nodes.createNode(this,config);
    const node=this;
    if(!config.enabled){node.status({fill:'grey',shape:'ring',text:'disabled (opt-in)'});return;}
    const settings=RED.settings||{};
    let service;
    try{
      service=new AddendumWizardService({
        resolveActor:settings.taaibAddendumResolveActor,
        resolveAsBuilt:settings.taaibAddendumResolveAsBuilt,
        readCurrentDraft:settings.taaibAddendumReadCurrentDraft,
        approvedRuleMappings:settings.taaibAddendumApprovedRuleMappings,
        verifyReviewAcknowledgement:settings.taaibAddendumVerifyReviewAcknowledgement,
        verifyDestructiveApproval:settings.taaibAddendumVerifyDestructiveApproval,
        commitAtomic:settings.taaibAddendumCommitAtomic,
        // Optional CP12.2 rule review hooks (absent = previous behaviour).
        compilerTyping:settings.taaibAddendumCompilerTyping,
        ruleReview:settings.taaibAddendumRuleReview
      });
      if(typeof settings.taaibAddendumTrustedUiTarget!=='function')throw new Error('taaibAddendumTrustedUiTarget missing');
      node.status({fill:'green',shape:'dot',text:'host hooks configured'});
    }catch(e){node.status({fill:'red',shape:'ring',text:'host callbacks required'});node.warn(`Addendum import gateway fail-closed: ${e.message}`);return;}
    node.on('input',async(msg,send,done)=>{
      send=send||((out)=>node.send(out));
      try{
        if(msg.topic!=='taaib-addendum2-request')return done?.();
        // Host-verified unicast target, not a string in browser payload.
        const target=await settings.taaibAddendumTrustedUiTarget(msg);
        if(!target||typeof target!=='string')throw new Error('Verified UI Builder target required');
        const response=await service.handle(msg.payload,msg);
        // UI Builder v6 uses _uib.clientId for unicast; only server supplies this field.
        send([{topic:'taaib-addendum2-response',payload:{ok:true,...response},_uib:{clientId:target}},null]);
        done?.();
      }catch(err){
        try{
          const target=await settings.taaibAddendumTrustedUiTarget(msg);
          if(target&&typeof target==='string')send([{topic:'taaib-addendum2-response',payload:{ok:false,action:msg?.payload?.action||'',requestId:msg?.payload?.requestId||'',error:{code:err.code||'REQUEST_REJECTED',message:String(err.message).slice(0,320)}},_uib:{clientId:target}},null]);
        }catch{}
        // Error output is trusted host-only; never broadcast sensitive ingress or session data.
        send([null,{topic:'taaib-addendum2-audit-error',payload:{code:err.code||'REQUEST_REJECTED',action:msg?.payload?.action||''}}]);
        done?.();
      }
    });
  }
  RED.nodes.registerType('taaib-addendum2-import-gateway',AddendumImportGateway);
}
module.exports=register;
