'use strict';
/** Delivery of projections is POST COMMIT only. This never runs the calculator,
 * increments live production, or publishes without independently reviewed
 * eight-position semantics, trusted authorization, and destination dedupe.
 */
const {deny,hash,checkId,SHA}=require('./contract');
const DEFAULT_LEASE=30000;
function assertProjection(ports,policy){
 if(!Array.isArray(ports)||ports.length!==8||!Array.isArray(policy)||policy.length!==8)deny('WP06_EIGHT_PORTS_REQUIRED');
 for(let i=0;i<8;i++){
  const p=ports[i],rule=policy[i];
  if(!p||p.index!==i||typeof p.payload==='undefined'||typeof p.semanticId!=='string'||!p.semanticId||
     !rule||rule.index!==i||rule.sourceVerified!==true||rule.idempotentDestination!==true||
     rule.physicalIOIsolated!==true||rule.legacyAdapterReviewed!==true)deny('WP06_PORT_SEMANTICS_UNQUALIFIED');
  if(i===0&&rule.writesProductionState!==false)deny('WP06_SECOND_WRITER_PORT0');
 }
 return true;
}
function createEightPortOutbox({collection,resolveActor,verifyApproval,verifyDeliveryAuthority,
 publishers,now=()=>Date.now(),leaseMs=DEFAULT_LEASE}={}){
 if(!collection||['findOne','updateOne','findOneAndUpdate'].some(x=>typeof collection[x]!=='function')||
    ![resolveActor,verifyApproval,verifyDeliveryAuthority].every(x=>typeof x==='function')||
    !Array.isArray(publishers)||publishers.length!==8||publishers.some((p,i)=>p?.index!==i||typeof p.publish!=='function')||
    !Number.isSafeInteger(leaseMs)||leaseMs<1000||leaseMs>120000)deny('WP06_OUTBOX_HOST_BINDINGS');
 async function actorScope(msg,role){const actor=await resolveActor(msg);
  if(!actor||actor.verified!==true||!actor.tenantId||!actor.vcppsId||!actor.userId||
     !actor.permissions?.includes(role))deny('WP06_OUTBOX_ACCESS');return actor;}
 async function approve({msg,outboxId,ports,policy,evidence}={}){
  checkId(outboxId,'outboxId');assertProjection(ports,policy);
  const a=await actorScope(msg,'smart-manufacturing:eight-port:approve');
  const scope={tenantId:a.tenantId,vcppsId:a.vcppsId};
  const old=await collection.findOne({_id:outboxId,...scope});
  if(!old||old.deliveryState!=='HELD'||old.outputPortCount!==8||!SHA.test(old.deltaHash||''))deny('WP06_OUTBOX_NOT_HELD');
  const verified=await verifyApproval({actor:a,scope,outbox:old,ports,policy,evidence});
  if(!verified||verified.approved!==true||verified.independentReviewer!==true||
     verified.deltaHash!==old.deltaHash||verified.sourceHash!==old.sourceHash||
     verified.evidenceHash!==hash({ports,policy})||verified.reviewerUserId===a.userId)
    deny('WP06_EIGHT_PORT_APPROVAL_NOT_INDEPENDENT');
  const changed=await collection.updateOne({_id:outboxId,...scope,deliveryState:'HELD',projectionRevision:old.projectionRevision,
    deltaHash:old.deltaHash},{$set:{deliveryState:'PENDING',projection:{status:'APPROVED_EIGHT_PORTS',ports,policy},
     approvedEvidenceHash:verified.evidenceHash,approvalReviewer:verified.reviewerUserId,approvedAt:new Date(now()).toISOString()},
     $inc:{projectionRevision:1}});
  if(changed.matchedCount!==1)deny('WP06_OUTBOX_APPROVAL_CAS');
  return {status:'APPROVED_PENDING_DELIVERY',outboxId,outputPortCount:8,productionWrites:0};
 }
 async function deliverOne({msg,outboxId,index}={}){
  checkId(outboxId,'outboxId');if(!Number.isInteger(index)||index<0||index>7)deny('WP06_PORT_INDEX');
  const a=await actorScope(msg,'smart-manufacturing:eight-port:deliver'),scope={tenantId:a.tenantId,vcppsId:a.vcppsId};
  const rec=await collection.findOne({_id:outboxId,...scope});
  if(!rec||!['PENDING','PARTIAL','DELIVERED'].includes(rec.deliveryState)||rec.projection?.status!=='APPROVED_EIGHT_PORTS')deny('WP06_PROJECTION_NOT_APPROVED');
  assertProjection(rec.projection.ports,rec.projection.policy);
  const allowed=await verifyDeliveryAuthority({actor:a,scope,outbox:rec,index,readOnly:false});
  if(!allowed||allowed.approved!==true||allowed.writerNodeId!==rec.writerNodeId||allowed.sourceHash!==rec.sourceHash||
    allowed.legacyBranchesGated!==true||allowed.physicalIOIsolated!==true)deny('WP06_DELIVERY_UNQUALIFIED');
  if(rec.consumers[index]?.status==='DELIVERED')return {status:'DELIVERED',replayed:true,index};
  const leaseUntil=now()+leaseMs,token='wp06-port:'+hash([outboxId,index]);
  // Mongo atomic claim. A timed-out owner may have published; all destinations
  // MUST accept and durably dedupe the SAME token before a retry is allowed.
  const filter={_id:outboxId,...scope,projectionRevision:rec.projectionRevision,
    deliveryState:{$in:['PENDING','PARTIAL']},
    $or:[{[`consumers.${index}.status`]:{$in:['NOT_ATTEMPTED','RETRY_REQUIRED']}},
         {[`consumers.${index}.status`]:'CLAIMED',[`consumers.${index}.leaseUntil`]:{$lte:now()}}]};
  const claim=await collection.findOneAndUpdate(filter,{$set:{[`consumers.${index}.status`]:'CLAIMED',
   [`consumers.${index}.leaseUntil`]:leaseUntil,[`consumers.${index}.dedupeKey`]:token},
   $inc:{[`consumers.${index}.attempts`]:1}},{returnDocument:'after'});
  if(!claim)return {status:'CLAIMED_BY_OTHER_OR_CHANGED',index};
  try{
   const rsp=await publishers[index].publish({scope,payload:rec.projection.ports[index].payload,
       semanticId:rec.projection.ports[index].semanticId,portIndex:index,idempotencyKey:token,
       deltaHash:rec.deltaHash});
   if(rsp?.acknowledged!==true||rsp.idempotencyKey!==token||rsp.durable!==true)deny('WP06_DOWNSTREAM_ACK_NOT_DURABLE');
   const ack=await collection.updateOne({_id:outboxId,...scope,projectionRevision:rec.projectionRevision,
      [`consumers.${index}.status`]:'CLAIMED',[`consumers.${index}.dedupeKey`]:token},
      {$set:{[`consumers.${index}.status`]:'DELIVERED',[`consumers.${index}.deliveredAt`]:new Date(now()).toISOString()}});
   if(ack.matchedCount!==1)deny('WP06_ACK_CAS_UNCONFIRMED');
   return {status:'DELIVERED',index,replayed:false};
  }catch(err){
   await collection.updateOne({_id:outboxId,...scope,projectionRevision:rec.projectionRevision,
     [`consumers.${index}.status`]:'CLAIMED',[`consumers.${index}.dedupeKey`]:token},
     {$set:{[`consumers.${index}.status`]:'RETRY_REQUIRED'}});
   throw err;
  }
 }
 async function reconcile({msg,outboxId}={}){
  const a=await actorScope(msg,'smart-manufacturing:eight-port:deliver'),scope={tenantId:a.tenantId,vcppsId:a.vcppsId};
  const rec=await collection.findOne({_id:outboxId,...scope});
  if(!rec)deny('WP06_OUTBOX_NOT_FOUND');
  if(rec.deliveryState==='HELD')return {status:'HELD',delivered:0,reason:rec.reason};
  let delivered=0;for(let index=0;index<8;index++){
   const res=await deliverOne({msg,outboxId,index});if(res.status==='DELIVERED')delivered++;
  }
  if(delivered===8){await collection.updateOne({_id:outboxId,...scope,deliveryState:{$in:['PENDING','PARTIAL']}},{$set:{deliveryState:'DELIVERED'}});}
  else await collection.updateOne({_id:outboxId,...scope,deliveryState:'PENDING'},{$set:{deliveryState:'PARTIAL'}});
  return {status:delivered===8?'DELIVERED':'PARTIAL',delivered};
 }
 return Object.freeze({approve,deliverOne,reconcile,productionWrites:0});
}
module.exports={createEightPortOutbox,assertProjection};
