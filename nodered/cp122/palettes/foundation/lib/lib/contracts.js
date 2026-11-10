'use strict';
// CP01 executable validation contracts. No production persistence or external connections.
const crypto = require('node:crypto');
class ContractError extends Error {
  constructor(code,message,path=''){super(message);this.name='ContractError';this.code=code;this.path=path;}
}
const fail=(code,message,path)=>{throw new ContractError(code,message,path)};
const isObj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const ident=(v,path)=>{if(typeof v!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:\/-]{0,127}$/.test(v))fail('IDENTIFIER_INVALID',`Invalid ${path}`,path);return v};
const finite=(n,path,{min=0,zero=true}={})=>{if(typeof n!=='number'||!Number.isFinite(n)||n<min||(!zero&&n===0))fail('QUANTITY_INVALID',`Finite nonnegative ${path} required`,path);return n};
function canonical(value){
 const seen=new WeakSet();
 function walk(x){
  if(x===null||typeof x==='string'||typeof x==='boolean')return x;
  if(typeof x==='number'){if(!Number.isFinite(x))fail('NONFINITE','Nonfinite value');return Object.is(x,-0)?0:x;}
  if(Array.isArray(x)){if(x.length>100000)fail('SIZE','Array too large');return x.map(walk);}
  if(!isObj(x))fail('UNSAFE_TYPE','Unsupported value type');
  if(seen.has(x))fail('CYCLIC','Circular input');seen.add(x);
  const ans=Object.create(null);
  for(const k of Object.keys(x).sort()){
   if(['__proto__','constructor','prototype'].includes(k))fail('UNSAFE_KEY','Prototype pollution key');
   ans[k]=walk(x[k]);
  }seen.delete(x);return ans;
 }
 return JSON.stringify(walk(value));
}
const hash=x=>crypto.createHash('sha256').update(canonical(x)).digest('hex');
const clone=x=>JSON.parse(canonical(x));
const modeSet=new Set(['LEGACY_CYCLIC','ADVANCED_HYBRID']);
const DIMENSIONS={kg:'mass',g:'mass',t:'mass',L:'volume',m3:'volume',mL:'volume',pcs:'count',kWh:'energy',MWh:'energy',s:'time',min:'time',h:'time'};
const UNIT_FACTOR={kg:1,g:0.001,t:1000,L:1,m3:1000,mL:0.001,pcs:1,kWh:1,MWh:1000,s:1,min:60,h:3600};
function unit(x,path){if(!Object.hasOwn(DIMENSIONS,x))fail('UNKNOWN_UNIT',`Unknown unit ${x}`,path);return DIMENSIONS[x]}
function convert(quantity,from,to){finite(quantity,'quantity');if(unit(from,'from')!==unit(to,'to'))fail('DIMENSION_MISMATCH',`Cannot convert ${from} to ${to}`);return quantity*UNIT_FACTOR[from]/UNIT_FACTOR[to]}
function validateRunPin(p){
 if(!isObj(p))fail('PIN_REQUIRED','Immutable run identity required');
 for(const k of ['tenantId','vcppsId','runId','epoch','aasRevision','configurationHash','kernelVersion','idempotencyKey','correlationId'])ident(p[k],k);
 if(!/^[a-f0-9]{64}$/.test(p.configurationHash))fail('HASH_INVALID','configurationHash must be SHA-256');
 if(!Number.isSafeInteger(p.step)||p.step<0)fail('STEP_INVALID','Nonnegative integer step required');
 finite(p.virtualTimeMs,'virtualTimeMs');
 if(!modeSet.has(p.mode))fail('MODE_INVALID','Explicit approved strategy mode required');
 return clone(p);
}
function validateNetwork(m){
 if(!isObj(m)||m.schemaVersion!=='taaib.network.v1')fail('NETWORK_SCHEMA','Unsupported network schema');
 ident(m.aasRevision,'aasRevision');ident(m.configurationId,'configurationId');
 if(!modeSet.has(m.mode))fail('MODE_INVALID','Explicit production mode required');
 if(!Array.isArray(m.assets)||!Array.isArray(m.streams)||!Array.isArray(m.recipes)||!Array.isArray(m.groups))fail('NETWORK_SHAPE','Typed assets, streams, recipes, groups required');
 if(m.assets.length>25000||m.streams.length>100000||m.recipes.length>50000||m.groups.length>25000)fail('NETWORK_SIZE','Network exceeds bounded contract');
 const assets=new Set(), streams=new Map(),groups=new Set(),recipes=new Set();
 for(const [i,a] of m.assets.entries()){
  if(!isObj(a))fail('ASSET_INVALID',`asset ${i} invalid`);ident(a.id,`assets[${i}].id`);ident(a.aasRef,`assets[${i}].aasRef`);
  if(assets.has(a.id))fail('DUPLICATE_ASSET',a.id);assets.add(a.id);
 }
 for(const [i,s] of m.streams.entries()){
  if(!isObj(s))fail('STREAM_INVALID',`stream ${i} invalid`);ident(s.id,`streams[${i}].id`);ident(s.materialId,`streams[${i}].materialId`);
  if(streams.has(s.id))fail('DUPLICATE_STREAM',s.id);
  const d=unit(s.unit,`streams[${i}].unit`);if(s.dimension!==d)fail('STREAM_DIMENSION','Declared dimension differs from unit');
  if(!['input','output','recycle','wip','scrap','utility'].includes(s.kind))fail('STREAM_KIND','Unknown stream kind');
  streams.set(s.id,s);
 }
 for(const [i,g] of m.groups.entries()){
  if(!isObj(g))fail('GROUP_INVALID',`group ${i} invalid`);ident(g.groupId,`groups[${i}].groupId`);
  if(groups.has(g.groupId))fail('DUPLICATE_GROUP',g.groupId);groups.add(g.groupId);
  if(!['legacy-batch','serial','parallel','alternative','shared-exclusive','all-member','quorum'].includes(g.policy))fail('GROUP_POLICY','Explicit group policy required');
  if(!Array.isArray(g.memberAssetIds)||!g.memberAssetIds.length||new Set(g.memberAssetIds).size!==g.memberAssetIds.length)fail('GROUP_MEMBERS','Nonempty unique group members required');
  for(const a of g.memberAssetIds)if(!assets.has(a))fail('GROUP_ASSET_UNKNOWN',a);
  finite(g.capacity,'group.capacity');ident(g.capacityUnit,'group.capacityUnit');
  if(g.policy==='legacy-batch'&&(!Number.isSafeInteger(g.batchSize)||g.batchSize<1))fail('BATCH_GATE','Legacy batchSize must be integer >= 1');
 }
 for(const [i,r] of m.recipes.entries()){
  if(!isObj(r))fail('RECIPE_INVALID',`recipe ${i} invalid`);ident(r.id,'recipe.id');if(recipes.has(r.id))fail('DUPLICATE_RECIPE',r.id);recipes.add(r.id);
  if(!assets.has(r.assetId))fail('RECIPE_ASSET','Recipe asset is not an approved inherited asset');
  if(r.groupId&&!groups.has(r.groupId))fail('RECIPE_GROUP','Recipe group is not configured');
  if(!Array.isArray(r.inputs)||!Array.isArray(r.outputs))fail('RECIPE_PORTS','Explicit input and output port arrays required');
  if(!r.inputs.length&&!r.outputs.length&&r.purpose!=='monitoring')fail('RECIPE_EMPTY','Non-producing/consuming process requires explicit monitoring purpose');
  const portIds=new Set();
  for(const [direction,ports] of [['input',r.inputs],['output',r.outputs]])for(const p of ports){
   if(!isObj(p))fail('PORT_INVALID','Typed port required');ident(p.portId,'portId');if(portIds.has(p.portId))fail('DUPLICATE_PORT',p.portId);portIds.add(p.portId);
   if(!streams.has(p.streamId))fail('PORT_STREAM',`Unknown stream ${p.streamId}`);
   if(!Number.isFinite(p.ratio)||p.ratio<0)fail('RATIO_INVALID','Nonnegative finite ratio required');
   if(p.unit!==streams.get(p.streamId).unit)fail('PORT_UNIT','Port unit must equal stream unit; explicit conversion required');
   if(direction==='input'&&typeof p.required!=='boolean')fail('INPUT_REQUIRED_FLAG','Input required/optional must be explicit');
  }
  if(r.mode==='discrete'){
   for(const p of [...r.inputs,...r.outputs])if(unit(p.unit,'port')==='count'&&!Number.isSafeInteger(p.ratio))fail('FRACTIONAL_ITEM','Discrete count BOM must be integral');
  }else if(!['continuous','hybrid'].includes(r.mode))fail('RECIPE_MODE','Discrete, continuous or hybrid mode required');
  // No implicit cross-dimensional mass-balance: check ledger delta by conserved dimension at runtime.
 }
 return Object.freeze({networkHash:hash(m),assetCount:assets.size,groupCount:groups.size,recipeCount:recipes.size,streamCount:streams.size,mode:m.mode});
}
function validateProposal(proposal,expectedPin,model){
 const expected=validateRunPin(expectedPin);
 if(!isObj(proposal))fail('DELTA_REQUIRED','Complete proposed state delta required');
 const pin=validateRunPin(proposal.pin);
 if(hash(pin)!==hash(expected))fail('STALE_RESULT','Run identity, epoch, config, AAS revision, step, or mode mismatch');
 if(!isObj(proposal.ledger)||!Array.isArray(proposal.ledger.entries))fail('LEDGER_MISSING','Canonical entries required');
 if(!isObj(proposal.capacity)||!Array.isArray(proposal.capacity.claims))fail('CAPACITY_MISSING','Capacity claims required');
 if(!isObj(proposal.evidence))fail('EVIDENCE_MISSING','Diagnostic evidence required');
 if(proposal.ledger.entries.length>100000||proposal.capacity.claims.length>100000)fail('DELTA_SIZE','Proposed production delta exceeds bounded contract');
 const known=new Map((model?.streams||[]).map(s=>[s.id,s]));
 const perDimension=new Map(),entryIds=new Set();
 for(const e of proposal.ledger.entries){
  if(!isObj(e))fail('ENTRY_INVALID','Ledger entry required');ident(e.entryId,'entryId');if(entryIds.has(e.entryId))fail('DUPLICATE_ENTRY','Duplicate ledger entry');entryIds.add(e.entryId);
  ident(e.streamId,'streamId');if(!known.has(e.streamId))fail('STREAM_UNKNOWN','Ledger stream not in approved model');
  if(!['consume','produce','byproduct','scrap','loss','recycle','wip-in','wip-out'].includes(e.kind))fail('LEDGER_KIND','Unknown ledger kind');
  finite(e.quantity,'quantity');const d=unit(e.unit,'unit');
  const stream=known.get(e.streamId);
  if(d!==stream.dimension)fail('DIMENSION_MISMATCH','Ledger stream dimension mismatch');
  const base=e.quantity*UNIT_FACTOR[e.unit];
  const sign=['consume','loss','wip-out'].includes(e.kind)?-1:1;
  perDimension.set(d,(perDimension.get(d)||0)+sign*base);
 }
 const claims=new Map();
 for(const c of proposal.capacity.claims){
  if(!isObj(c))fail('CAPACITY_CLAIM','Capacity claim required');ident(c.resourceId,'resourceId');finite(c.startMs,'startMs');finite(c.endMs,'endMs');if(c.endMs<=c.startMs)fail('TIME_WINDOW','Positive reservation interval required');finite(c.used,'used');finite(c.available,'available');
  if(c.used>c.available+1e-9)fail('CAPACITY_EXCEEDED','Capacity used exceeds available');
  const arr=claims.get(c.resourceId)||[];arr.push({start:c.startMs,end:c.endMs,used:c.used,available:c.available});claims.set(c.resourceId,arr);
 }
 for(const [resourceId,windows] of claims){
  // Detect overlap even when window boundaries differ. End-before-start at identical timestamp.
  const events=[];let cap=Infinity;for(const w of windows){cap=Math.min(cap,w.available);events.push({t:w.start,kind:1,v:w.used});events.push({t:w.end,kind:0,v:-w.used});}
  events.sort((a,b)=>a.t-b.t||a.kind-b.kind);let used=0;for(const e of events){used+=e.v;if(used>cap+1e-9)fail('CAPACITY_DOUBLE_CLAIM',`Overlapping capacity claims for ${resourceId}`);}
 }
 if(!isObj(proposal.evidence.balances))fail('BALANCE_MISSING','Conservation evidence by dimension is required');
 for(const [dim,record] of Object.entries(proposal.evidence.balances)){
  if(!['mass','volume','count','energy','time'].includes(dim)||!isObj(record))fail('BALANCE_SHAPE','Unrecognized balance dimension');
  for(const f of ['opening','receipts','generated','consumed','shipments','losses','closing'])finite(record[f],`balance.${dim}.${f}`);
  const residual=record.opening+record.receipts+record.generated-record.consumed-record.shipments-record.losses-record.closing;
  const tolerance=record.tolerance===undefined?1e-8:finite(record.tolerance,'balance.tolerance');
  if(tolerance>0.000001)fail('TOLERANCE_INVALID','Balance tolerance cannot weaken conservation beyond approved CP01 bound');
  if(Math.abs(residual)>tolerance)fail('BALANCE_FAILURE',`Unreconciled ${dim} balance`);
 }
 if(proposal.ledger.entries.length && Object.keys(proposal.evidence.balances).length===0)fail('BALANCE_MISSING','Nonempty ledger requires conservation evidence');
 for(const [dim,net] of perDimension){
  const balance=proposal.evidence.balances[dim];if(!balance)fail('BALANCE_MISSING',`Missing ${dim} balance`);
  if(typeof balance.ledgerNet!=='number'||!Number.isFinite(balance.ledgerNet)||Math.abs(balance.ledgerNet-net)>Math.max(1e-8,balance.tolerance||0))fail('LEDGER_BALANCE_MISMATCH',`Ledger quantities not reconciled to ${dim} evidence`);
  if(Math.abs(net)>Math.max(1e-8,balance.tolerance||0))fail('LEDGER_NOT_CONSERVED',`Ledger does not conserve ${dim}; include explicit loss/receipt account`);
 }
 if(Array.isArray(proposal.ledger.accounts))for(const a of proposal.ledger.accounts){
  ident(a.accountId,'accountId');unit(a.unit,'account.unit');
  for(const f of ['opening','receipts','generated','consumed','shipped','losses','closing'])finite(a[f],`account.${f}`);
  if(Math.abs((a.opening+a.receipts+a.generated-a.consumed-a.shipped-a.losses)-a.closing)>1e-8)fail('INVENTORY_MISMATCH',`Unbalanced account ${a.accountId}`);
 }
 return {pin:expected,deltaHash:hash(proposal),entries:proposal.ledger.entries.length,resources:claims.size};
}
function projectLegacy(proposal,{portCount=8}={}){
 if(portCount!==8)fail('PORT_COUNT','Eight original host port positions are fixed');
 const out=(proposal.ledger?.entries||[]).filter(e=>['produce','byproduct'].includes(e.kind));
 const unique=new Set(out.map(e=>e.skuId).filter(Boolean));
 if(out.length>0 && (unique.size!==1||out.some(e=>!e.skuId))){
  return {status:'NOT_REPRESENTABLE',reason:'MULTI_SKU_OR_CO_PRODUCT',originalPortsUnchanged:true,advancedProjectionRequired:true,ports:null};
 }
 // CP01 does not fabricate payloads for unknown host output signatures; host adapter owns projection.
 return {status:'REQUIRES_HOST_ADAPTER',reason:'EXACT_8_PORT_PAYLOAD_SCHEMA_NOT_YET_QUALIFIED',skuId:[...unique][0]||null,originalPortsUnchanged:true,ports:null};
}
module.exports={ContractError,fail,ident,finite,canonical,hash,clone,unit,convert,validateRunPin,validateNetwork,validateProposal,projectLegacy,DIMENSIONS};
