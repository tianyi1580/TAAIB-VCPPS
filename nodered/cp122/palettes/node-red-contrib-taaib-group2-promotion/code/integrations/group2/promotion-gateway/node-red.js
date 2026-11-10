'use strict';
/**
 * CP00.1: opt-in, authenticated UI Builder → approved canonical Addendum 2
 * → disabled execution/operational pack promotion adapter.
 * It NEVER enables Group 2, starts a scheduler, or updates production counters.
 * No new business-data writer: calls the host-authorized CAS callback only.
 */
const {createCanonicalPromotionService} = require('../release/canonical-promotion');
const REQ = 'taaib.group2.promotion.request';
const RESP = 'taaib.group2.promotion.reply';
function register(RED) {
  function Gateway(config) {
    RED.nodes.createNode(this, config);
    const node=this, settings=RED.settings||{};
    if (config.enabled !== true) {node.status({fill:'grey',shape:'ring',text:'CP00.1 promotion disabled'});return;}
    const hooks=settings.taaibCanonicalPromotionHooks;
    if (!hooks || typeof settings.taaibAddendumTrustedUiTarget !== 'function') {
      node.status({fill:'red',shape:'ring',text:'trusted promotion hooks required'});
      node.warn('CP00.1 promotion gateway disabled: server-only callback unavailable');return;
    }
    let service;
    try {service=createCanonicalPromotionService(hooks);}
    catch(e){node.status({fill:'red',shape:'ring',text:'invalid callback contract'});node.warn(e.message);return;}
    node.status({fill:'green',shape:'dot',text:'promotion preparation ready; activation separate'});
    node.on('input',async(msg,send,done)=>{
      send=send||((x)=>node.send(x));
      if(msg.topic!==REQ) return done?.();
      const target=await settings.taaibAddendumTrustedUiTarget(msg);
      if(!target || typeof target!=='string'){
        node.warn('Promotion attempted without verified UI Builder session');
        return done?.();
      }
      const requestId=String(msg.payload?.requestId||'').slice(0,100);
      const reply=(payload)=>send([{topic:RESP,correlationId:requestId,payload,_uib:{clientId:target}},null]);
      try {
        if (!/^[a-zA-Z0-9_.:-]{1,100}$/.test(requestId)) throw Object.assign(new Error('Valid request ID required'),{code:'REQUEST_ID'});
        if(msg.payload?.action !== 'prepare') throw Object.assign(new Error('Only preparation is available; activation is separately governed'),{code:'ACTION_INVALID'});
        // Ignored by canonical-promotion service except a requestId. Never pass caller-provided review, AST, scope or settings.
        const result=await service(msg,{requestId});
        if(result?.prepared!==true || result?.enabled!==false) throw Object.assign(new Error('Promotion must remain disabled'),{code:'PROMOTION_INVALID'});
        reply({ok:true,action:'prepare',requestId,...result});
        done?.();
      } catch(e) {
        reply({ok:false,action:'prepare',requestId,error:{code:e?.code||'PROMOTION_REJECTED',message:String(e?.message||'Rejected').slice(0,240)}});
        send([null,{topic:'taaib.group2.promotion.audit-error',payload:{code:e?.code||'PROMOTION_REJECTED'}}]);
        done?.();
      }
    });
  }
  RED.nodes.registerType('taaib-group2-promotion-gateway',Gateway);
}
module.exports=register;
