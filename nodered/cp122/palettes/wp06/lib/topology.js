'use strict';
const {deny,hash,SHA}=require('./contract');
const required=[['run',{tenantId:1,vcppsId:1,runId:1}],['effects',{_id:1}],['outbox',{_id:1}]];
function exact(a,b){return JSON.stringify(a)===JSON.stringify(b);}
async function inspectMongo({adminDb,runCollection,effectCollection,outboxCollection,approvedCollectionNames,sourceHash}={}){
 if(!SHA.test(sourceHash||'')||!adminDb||typeof adminDb.command!=='function')deny('WP06_TOPOLOGY_UNBOUND');
 const doc=await adminDb.command({hello:1,maxTimeMS:3500});
 const topology={replicaSetName:typeof doc.setName==='string'?doc.setName:null,primary:doc.isWritablePrimary===true,logicalSessions:Number.isSafeInteger(doc.logicalSessionTimeoutMinutes)&&doc.logicalSessionTimeoutMinutes>0,
   standalone:!doc.setName&&doc.msg!=='isdbgrid',sharded:doc.msg==='isdbgrid',maxWireVersion:doc.maxWireVersion};
 const checks=[];const collections=[runCollection,effectCollection,outboxCollection];
 for(let i=0;i<required.length;i++){
  const [label,key]=required[i],c=collections[i];if(typeof c?.listIndexes!=='function')deny('WP06_COLLECTION_BINDING');
  const indexes=await (await c.listIndexes()).toArray();const valid=Array.isArray(indexes)&&indexes.some(x=>x.unique===true&&exact(x.key,key));
  const alias=approvedCollectionNames?.[label];checks.push({label,alias:typeof alias==='string'?alias:null,requiredKey:key,uniqueIndexVerified:valid});
 }
 const eligible=!!(topology.replicaSetName||topology.sharded)&&topology.primary&&topology.logicalSessions&&Number.isInteger(topology.maxWireVersion)&&topology.maxWireVersion>=7&&checks.every(x=>x.uniqueIndexVerified&&x.alias);
 return {schema:'taaib.cp122.wp06.topology/1',topology,checks,eligibleForHostTransactionRehearsal:eligible,productionVerified:false,sourceHash,
  blockers:[...(!topology.replicaSetName&&!topology.sharded?['STANDALONE_MONGO_NO_MULTIDOC_TRANSACTIONS']:[]),...(!topology.primary?['NOT_WRITABLE_PRIMARY']:[]),...(!topology.logicalSessions?['NO_LOGICAL_SESSIONS']:[]),...checks.filter(x=>!x.uniqueIndexVerified||!x.alias).map(x=>'INDEX_OR_ALIAS_'+x.label.toUpperCase())]};
}
function requireTopologyAttestation(ready,sourceHash){if(!ready||ready.sourceHash!==sourceHash||ready.eligibleForHostTransactionRehearsal!==true||ready.productionVerified!==true||!SHA.test(ready.evidenceHash||'')||ready.independentApproval!==true)deny('WP06_TX_NOT_ATTESTED');return true;}
module.exports={inspectMongo,requireTopologyAttestation};
