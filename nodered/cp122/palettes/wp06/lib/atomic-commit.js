'use strict';
/** Candidate for injection ONLY at the source-verified existing Node-RED writer.
 * Never a new producer, scheduler, Mongo write branch or physical-I/O endpoint.
 * All state/effect/outbox changes are one Mongo multi-document transaction.
 */
const {deny,hash,assertPin,verifyLedger,verifyCapacity,effectKey,scoped,SHA}=require('./contract');
const {requireTopologyAttestation}=require('./topology');
function createAtomicCommit({mongoClient,runCollection,effectCollection,outboxCollection,approvedWriterNodeId,sourceHash,
 trustedHostCheck,readTopologyAttestation,verifyHostProof,now=()=>new Date().toISOString()}={}){
 if(!SHA.test(sourceHash||'')||typeof approvedWriterNodeId!=='string'||approvedWriterNodeId.length<5||
  typeof trustedHostCheck!=='function'||typeof readTopologyAttestation!=='function'||typeof verifyHostProof!=='function'||
  typeof mongoClient?.startSession!=='function'||
  ['findOne','updateOne'].some(k=>typeof runCollection?.[k]!=='function')||
  ['findOne','insertOne'].some(k=>typeof effectCollection?.[k]!=='function')||
  ['findOne','insertOne'].some(k=>typeof outboxCollection?.[k]!=='function'))deny('WP06_MISSING_TRUSTED_WRITER_BINDINGS');
 async function completedAfterUnknown({scope,key,deltaHash,expectedRevision,pin}){
  const [effect,outbox,live]=await Promise.all([
   effectCollection.findOne({_id:key,...scope}),
   outboxCollection.findOne({_id:'wp06-outbox:'+key,...scope}),
   runCollection.findOne(scope)
  ]);
  if(effect?.deltaHash===deltaHash&&outbox?.deltaHash===deltaHash&&
    effect.sourceHash===sourceHash&&effect.configurationHash===pin.configurationHash&&
    effect.kind===outbox.kind&&live?.u1?.revision>=expectedRevision+1&&live?.u1?.step>=pin.step+1)
   return {status:'ACCEPTED',replayed:true,uncertainCommitReconciled:true,revision:effect.newRevision,outboxState:outbox.deliveryState};
  return null;
 }
 async function commit({pin,proposal,deltaHash,expectedRevision,writerNodeId,kind,independentValidation}={}){
  const p=assertPin(pin);if(writerNodeId!==approvedWriterNodeId||!['U1','U2'].includes(kind)||!Number.isSafeInteger(expectedRevision)||expectedRevision<0)deny('WP06_WRITER_OR_KIND');
  if(!proposal||hash(proposal)!==deltaHash||!SHA.test(deltaHash||'')||hash(proposal.pin)!==hash(pin)||
    proposal.evidence?.calculationOnly!==true||proposal.evidence.physicalIOEnabled!==false||
    independentValidation?.status!=='VALIDATED_PROPOSAL_ONLY'||independentValidation.productionWrites!==0||
    (kind==='U1'?independentValidation.proposalHash:independentValidation.logicalTransitionHash)!==deltaHash)
    deny('WP06_UNVERIFIED_PROPOSAL');
  const bytes=Buffer.byteLength(JSON.stringify(proposal));if(bytes>2097152)deny('WP06_PROPOSAL_TOO_LARGE');
  if(kind==='U2'&&(!proposal.nextProcedureSnapshot||!Array.isArray(proposal.eventJournal)||proposal.eventJournal.length>10000||
    !Number.isSafeInteger(proposal.nextProcedureSnapshot.atMs)||proposal.nextProcedureSnapshot.atMs<p.virtualTimeMs))deny('WP06_U2_TIME_OR_JOURNAL');
  // These callbacks must be platform settings hooks, never derived from client JSON.
  const att=await readTopologyAttestation({sourceHash,runId:p.runId,scope:scoped(p)});
  requireTopologyAttestation(att,sourceHash);
  if(!await verifyHostProof(att.signedEvidence,{type:'MONGO_TRANSACTION',sourceHash,scope:scoped(p)}))deny('WP06_UNSIGNED_MONGO_PROOF');
  const host=await trustedHostCheck({scope:scoped(p),pin:p,sourceHash,writerNodeId,kind,deltaHash,expectedRevision});
  if(!host||!await verifyHostProof(host.signedEvidence,{type:'EXISTING_WRITER',sourceHash,scope:scoped(p)})||host.approved!==true||host.sourceHash!==sourceHash||host.approvedWriterNodeId!==writerNodeId||
    host.legacyBranchesGated!==true||host.eightPortsPreserved!==true||host.physicalIOIsolated!==true||
    host.actualHostEvidence!==true||host.configurationHash!==p.configurationHash||host.aasRevision!==p.aasRevision)
    deny('WP06_HOST_WRITER_OR_SOURCE_UNVERIFIED');
  const scope=scoped(p),key=effectKey(p),outboxId='wp06-outbox:'+key;
  const session=mongoClient.startSession();let outcome=null;
  try{
   if(typeof session?.withTransaction!=='function')deny('WP06_TRANSACTION_UNAVAILABLE');
   await session.withTransaction(async()=>{
    const oldEffect=await effectCollection.findOne({_id:key,...scope},{session});
    if(oldEffect){
     if(oldEffect.deltaHash!==deltaHash||oldEffect.configurationHash!==p.configurationHash||oldEffect.sourceHash!==sourceHash||oldEffect.kind!==kind||oldEffect.aasRevision!==p.aasRevision)deny('WP06_IDEMPOTENCY_PAYLOAD_CONFLICT');
     const outbox=await outboxCollection.findOne({_id:outboxId,...scope},{session});
     if(!outbox||outbox.deltaHash!==deltaHash||outbox.writerNodeId!==approvedWriterNodeId)deny('WP06_EFFECT_OUTBOX_INCONSISTENT');
     outcome={status:'ACCEPTED',replayed:true,revision:oldEffect.newRevision,outboxState:outbox.deliveryState};return;
    }
    const run=await runCollection.findOne(scope,{session}),old=run?.u1;
    if(!old||old.mode!=='ADVANCED_HYBRID'||old.state!=='ACTIVE'||old.epoch!==p.epoch||old.step!==p.step||
      old.revision!==expectedRevision||old.configurationHash!==p.configurationHash||old.aasRevision!==p.aasRevision||old.kernelVersion!==p.kernelVersion)
      deny('WP06_STALE_RUN_OR_REVISION');
    if(kind==='U2'&&old.procedureSnapshot?.atMs!==p.virtualTimeMs)deny('WP06_STALE_PROCEDURE');
    const balances=verifyLedger(proposal,old),claimCount=verifyCapacity(proposal,old,p);
    const set={'u1.step':p.step+1,'u1.quantities.inventory':balances.inventory,
      'u1.quantities.outputCapacity':balances.headroom,'u1.lastAcceptedDeltaHash':deltaHash,
      'u1.lastAcceptedCorrelationId':p.correlationId,
      'u1.lastAcceptedEffectId':key};
    if(kind==='U2'){
      set['u1.procedureSnapshot']=proposal.nextProcedureSnapshot;
      set['u1.lastEventJournalHash']=hash(proposal.eventJournal);
    }
    const change=await runCollection.updateOne({...scope,'u1.mode':p.mode,'u1.state':'ACTIVE','u1.epoch':p.epoch,
      'u1.step':p.step,'u1.revision':expectedRevision,'u1.configurationHash':p.configurationHash,
      'u1.aasRevision':p.aasRevision,'u1.kernelVersion':p.kernelVersion},
      {$set:set,$inc:{'u1.revision':1}},{session});
    if(change?.matchedCount!==1||change.modifiedCount!==1)deny('WP06_CAS_REJECTED');
    const stamp=now(),newRevision=expectedRevision+1;
    await effectCollection.insertOne({_id:key,...scope,kind,epoch:p.epoch,step:p.step,
      sourceHash,aasRevision:p.aasRevision,configurationHash:p.configurationHash,
      deltaHash,writerNodeId:approvedWriterNodeId,newRevision,
      ledger:proposal.ledger,capacity:proposal.capacity||{},conservation:proposal.conservation,
      eventJournalHash:kind==='U2'?hash(proposal.eventJournal):null,
      acceptedAt:stamp},{session});
    await outboxCollection.insertOne({_id:outboxId,...scope,kind,epoch:p.epoch,step:p.step,sourceHash,
      deltaHash,writerNodeId:approvedWriterNodeId,deliveryState:'HELD',
      reason:'AWAITING_INDEPENDENT_EIGHT_PORT_PROJECTION',outputPortCount:8,
      projection:null,projectionRevision:0,createdAt:stamp,
      consumers:Array.from({length:8},(_,index)=>({index,status:'NOT_ATTEMPTED',attempts:0}))},{session});
    outcome={status:'ACCEPTED',replayed:false,revision:newRevision,outboxState:'HELD',
      accountCount:balances.accountCount,entryCount:balances.entryCount,resourceClaims:claimCount};
   },{readConcern:{level:'snapshot'},writeConcern:{w:'majority',j:true},readPreference:'primary',maxCommitTimeMS:10000});
   if(!outcome)deny('WP06_COMMIT_NOT_CONFIRMED');return outcome;
  }catch(err){
   // A timeout AFTER the server commits is not a rollback. Reconcile durable
   // effect + outbox + advanced run before reporting or permitting a retry.
   if(typeof err?.hasErrorLabel==='function'&&err.hasErrorLabel('UnknownTransactionCommitResult')){
    const found=await completedAfterUnknown({scope,key,deltaHash,expectedRevision,pin:p});
    if(found)return found;
    deny('WP06_UNKNOWN_COMMIT_MUST_RECONCILE');
   }
   throw err;
  }finally{await session.endSession();}
 }
 return Object.freeze({commit,writerNodeId:approvedWriterNodeId,productionWriterOwner:'EXISTING_NODE_RED_WRITER_ONLY',
   productionWritesOutsideApprovedHost:0});
}
module.exports={createAtomicCommit};
