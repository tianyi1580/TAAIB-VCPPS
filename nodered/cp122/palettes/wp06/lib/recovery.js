'use strict';
/** Read-only reconciliation after unknown commit, outage or partial outbox
 * delivery. Always inspect durable effect/outbox/run; NEVER recompute the plant
 * when an effect is already accepted. No rollback writes are performed here. */
const {deny,assertPin,effectKey,scoped,hash,SHA}=require('./contract');
function createRecoveryInspector({runCollection,effectCollection,outboxCollection,resolveActor,sourceHash}={}){
 if(!SHA.test(sourceHash||'')||typeof resolveActor!=='function'||
    [runCollection,effectCollection,outboxCollection].some(x=>typeof x?.findOne!=='function'))deny('WP06_RECOVERY_HOST_BINDINGS');
 async function inspect({pin,expectedRevision,deltaHash,actorContext}={}){
  const p=assertPin(pin),actor=await resolveActor(actorContext);
  if(!actor?.verified||actor.tenantId!==p.tenantId||actor.vcppsId!==p.vcppsId||
     !actor.permissions?.includes('smart-manufacturing:recovery:inspect'))deny('WP06_RECOVERY_ACCESS');
  if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0||!SHA.test(deltaHash||''))deny('WP06_RECOVERY_INPUT');
  const scope=scoped(p),k=effectKey(p),[effect,outbox,live]=await Promise.all([
   effectCollection.findOne({_id:k,...scope}),outboxCollection.findOne({_id:'wp06-outbox:'+k,...scope}),runCollection.findOne(scope)]);
  let state,action,blockers=[];
  if(!live?.u1){state='STOP';action='HOST_RUN_MISSING';blockers.push('No approved current run');}
  else if(Boolean(effect)!==Boolean(outbox)){
   state='STOP';action='TRANSACTION_INVARIANT_BROKEN';blockers.push('Effect/outbox mismatch: investigate Mongo topology and restore from verified backup');
  }else if(!effect){
   if(live.u1.step===p.step&&live.u1.revision===expectedRevision&&live.u1.epoch===p.epoch){state='NOT_COMMITTED';action='SAFE_TO_REQUEST_NEW_AUTHORIZED_COMMIT_AFTER_PROOF';}
   else{state='STOP';action='LIVE_STATE_MOVED_WITHOUT_EFFECT';blockers.push('Run state diverged from proposed transition');}
  }else if(effect.sourceHash!==sourceHash||outbox.sourceHash!==sourceHash||effect.deltaHash!==deltaHash||outbox.deltaHash!==deltaHash||
            effect.configurationHash!==p.configurationHash||effect.aasRevision!==p.aasRevision||
            effect.writerNodeId!==outbox.writerNodeId||live.u1.step<p.step+1||live.u1.revision<expectedRevision+1){
   state='STOP';action='COMMIT_PROVENANCE_MISMATCH';blockers.push('Source/epoch/delta/writer revision does not reconcile');
  }else{
   state='COMMITTED';action=outbox.deliveryState==='HELD'?'REVIEW_PROJECTION_NO_DELIVERY':
     outbox.deliveryState==='DELIVERED'?'NO_ACTION':'OUTBOX_ONLY_IDEMPOTENT_RETRY';
  }
  return {schema:'taaib.cp122.wp06.recovery/1',scope,sourceHash,step:p.step,effectKey:k,
   state,action,blockers,outboxStatus:outbox?.deliveryState||null,
   acceptedProductionEffects:effect?1:0,productionWrites:0,physicalWrites:0,
   safeAutomaticRetry:state==='COMMITTED'&&action==='OUTBOX_ONLY_IDEMPOTENT_RETRY'};
 }
 return Object.freeze({inspect});
}
module.exports={createRecoveryInspector};
