'use strict';
const crypto=require('node:crypto');
function deny(code,detail=code){const e=Error(detail);e.code=code;throw e;}
const ID=/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,127}$/;
const SHA=/^[a-f0-9]{64}$/;
function stable(v){
 if(typeof v==='undefined'||typeof v==='function'||typeof v==='symbol')deny('WP06_UNSERIALIZABLE_VALUE');
 if(v===null||typeof v!=='object'){if(typeof v==='number'&&!Number.isFinite(v))deny('WP06_NONFINITE');return JSON.stringify(v);}
 if(Array.isArray(v))return '['+v.map(stable).join(',')+']';
 const keys=Object.keys(v).sort();if(keys.some(k=>['__proto__','constructor','prototype'].includes(k)))deny('WP06_RESERVED_KEY');
 return '{'+keys.map(k=>JSON.stringify(k)+':'+stable(v[k])).join(',')+'}';
}
function hash(v){return crypto.createHash('sha256').update(stable(v)).digest('hex');}
function checkId(v,label){if(typeof v!=='string'||!ID.test(v))deny('WP06_INVALID_ID',label+' must be a bounded nonempty identifier');return v;}
function num(v,label){if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>1e15)deny('WP06_INVALID_QUANTITY','Invalid '+label);return v;}
function near(a,b){return Math.abs(a-b)<=Math.max(1e-7,Math.max(Math.abs(a),Math.abs(b))*1e-11);}
function assertPin(pin){if(!pin||typeof pin!=='object')deny('WP06_PIN');
 for(const k of ['tenantId','vcppsId','runId','epoch','idempotencyKey','aasRevision','kernelVersion','correlationId'])checkId(pin[k],k);
 if(pin.mode!=='ADVANCED_HYBRID'||!SHA.test(pin.configurationHash)||!Number.isSafeInteger(pin.step)||pin.step<0||!Number.isSafeInteger(pin.virtualTimeMs)||pin.virtualTimeMs<0)deny('WP06_PIN');
 return Object.freeze({...pin});}
function effectKey(pin){return 'cp122-effect:'+hash([pin.tenantId,pin.vcppsId,pin.runId,pin.epoch,pin.step,pin.idempotencyKey]);}
function scoped(pin){return {tenantId:pin.tenantId,vcppsId:pin.vcppsId,runId:pin.runId};}
function verifyLedger(proposal,live){
 const ledger=proposal?.ledger,accounts=ledger?.accounts,entries=ledger?.entries;
 if(!Array.isArray(accounts)||!Array.isArray(entries)||accounts.length===0||accounts.length>10000||entries.length>20000)deny('WP06_LEDGER_SHAPE');
 if(!live?.quantities?.inventory||!live.quantities.outputCapacity)deny('WP06_HOST_MAPPINGS');
 const inventory={...live.quantities.inventory},headroom={...live.quantities.outputCapacity};
 const byAccount=new Map(),totals=new Map();
 for(const a of accounts){checkId(a.accountId,'accountId');checkId(a.unit,'unit');
  if(byAccount.has(a.accountId)||!Object.hasOwn(inventory,a.accountId))deny('WP06_ACCOUNT_BINDING');
  const opening=num(a.opening,'opening'),consumed=num(a.consumed,'consumed'),generated=num(a.generated,'generated'),closing=num(a.closing,'closing');
  if(!near(opening,num(inventory[a.accountId],'live inventory'))||!near(opening-consumed+generated,closing))deny('WP06_BALANCE');
  byAccount.set(a.accountId,a);totals.set(a.accountId,{consume:0,generate:0});inventory[a.accountId]=closing;
 }
 const allowed=new Set(['consume','produce','byproduct','scrap','recycle','rework','loss','transfer_in','transfer_out']);
 for(const e of entries){if(!e||!allowed.has(e.kind))deny('WP06_ENTRY_KIND');checkId(e.streamId,'streamId');checkId(e.accountId,'accountId');
  const a=byAccount.get(e.accountId);if(!a||e.unit!==a.unit)deny('WP06_ENTRY_UNIT_OR_ACCOUNT');
  const n=num(e.quantity,'entry');const x=totals.get(e.accountId);
  if(['consume','transfer_out'].includes(e.kind))x.consume+=n;else x.generate+=n;
  if(['produce','byproduct','scrap','recycle','rework','transfer_in'].includes(e.kind)){
    if(e.outputSink!==true&&e.destinationClass!=='INTERNAL_BUFFER')deny('WP06_OUTPUT_ROUTE_REQUIRED');
    if(e.outputSink!==true)continue;
    if(!Object.hasOwn(headroom,e.streamId))deny('WP06_SINK_BINDING');
    const capacity=num(headroom[e.streamId],'headroom');if(capacity+1e-7<n)deny('WP06_SINK_FULL');headroom[e.streamId]=Math.max(0,capacity-n);
  }
 }
 for(const [id,a] of byAccount){const t=totals.get(id);if(!near(t.consume,a.consumed)||!near(t.generate,a.generated))deny('WP06_ENTRY_RECONCILIATION');}
 if(proposal.conservation?.verified!==true||typeof proposal.conservation.residual!=='number'||!Number.isFinite(proposal.conservation.residual)||Math.abs(proposal.conservation.residual)>num(proposal.conservation.tolerance,'conservation tolerance'))deny('WP06_CONSERVATION_PROOF');
 return {inventory,headroom,accountCount:accounts.length,entryCount:entries.length};
}
function verifyCapacity(proposal,live,pin){const claims=proposal?.capacity?.claims||[];if(!Array.isArray(claims)||claims.length>10000)deny('WP06_RESOURCE_SHAPE');
 const budgets=live?.quantities?.resourceBudgets||{};const events=new Map();
 for(const c of claims){checkId(c.resourceId,'resource');if(!Object.hasOwn(budgets,c.resourceId))deny('WP06_RESOURCE_UNBOUND');
  const cap=num(budgets[c.resourceId],'budget'),used=num(c.used,'resource claim');
  if(!Number.isSafeInteger(c.startMs)||!Number.isSafeInteger(c.endMs)||c.startMs<pin.virtualTimeMs||c.endMs<=c.startMs||used>cap+1e-7)deny('WP06_RESOURCE_INTERVAL');
  const list=events.get(c.resourceId)||[];list.push([c.startMs,used],[c.endMs,-used]);events.set(c.resourceId,list);
 }
 for(const [id,list] of events){let u=0;list.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);for(const [,d] of list){u+=d;if(u>budgets[id]+1e-7||u< -1e-7)deny('WP06_RESOURCE_DOUBLE_BOOK');}}
 return claims.length;
}
module.exports={deny,hash,stable,checkId,num,near,assertPin,effectKey,scoped,verifyLedger,verifyCapacity,SHA};
