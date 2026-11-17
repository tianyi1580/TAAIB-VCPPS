'use strict';
/** CP05 server-side Addendum 2 import wizard: inert until host supplies trusted hooks. */
const crypto = require('node:crypto');
const {parseJson,REGISTRY,sha} = require('../canonical-intake');
const {analyzeAddendum} = require('../cp02-analyze');
const ruleReview = require('./rule-review');
const DEFAULT_TTL = 20*60*1000;
const MAX_FILE = 8*1024*1024;
const MAX_ITEMS = 100;
const ALLOWED = new Set(['discover','discoverBegin','discoverChunk','discoverFinalize','preview','diffPage','issuesPage','approveDeletions','acknowledge','commit','cancel',...ruleReview.ACTIONS]);
const fail=(code,msg)=>Object.assign(new Error(msg),{code});
const clean=v=>typeof v==='string' ? v.trim() : '';
const copy=v=>JSON.parse(JSON.stringify(v));
function decodeUpload(upload){
  if(!upload||typeof upload!=='object')throw fail('INVALID_UPLOAD','File upload required');
  if(upload.format==='xlsx'){
    const b64=upload.base64;
    if(typeof b64!=='string'||b64.length>Math.ceil(MAX_FILE*4/3)+8||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(b64))throw fail('INVALID_FILE_DATA','XLSX Base64 invalid or oversized');
    const data=Buffer.from(b64,'base64');
    if(data.length>MAX_FILE||data.length<4||data.subarray(0,2).toString('ascii')!=='PK')throw fail('INVALID_XLSX','Expected bounded XLSX ZIP upload');
    return {format:'xlsx',data};
  }
  if(upload.format==='json'){
    if(typeof upload.text!=='string'||Buffer.byteLength(upload.text,'utf8')>MAX_FILE)throw fail('INVALID_JSON_UPLOAD','JSON file exceeds limit');
    return {format:'json',data:upload.text};
  }
  throw fail('UNKNOWN_FORMAT','Use xlsx or JSON');
}
function discoverSheets(file){
  if(file.format==='json'){
    const parsed=parseJson(file.data,{source:'wizard-discovery'});
    return parsed.selectedSheets;
  }
  const XLSX=require('xlsx');
  const wb=XLSX.read(Buffer.from(file.data),{type:'buffer',bookSheets:true,bookVBA:false});
  return wb.SheetNames.filter(s=>Object.hasOwn(REGISTRY,s));
}
function paginated(arr,{offset=0,limit=30}={}){
  if(!Number.isSafeInteger(offset)||offset<0||offset>10000000)throw fail('INVALID_OFFSET','Invalid page offset');
  if(!Number.isSafeInteger(limit)||limit<1||limit>MAX_ITEMS)throw fail('INVALID_LIMIT','Page limit must be 1–100');
  return {total:arr.length,offset,limit,items:copy(arr.slice(offset,offset+limit))};
}
class AddendumWizardService {
  constructor({resolveActor,resolveAsBuilt,readCurrentDraft,approvedRuleMappings,commitAtomic,verifyReviewAcknowledgement,verifyDestructiveApproval,compilerTyping,ruleReview:review,ttlMs=DEFAULT_TTL,clock=()=>Date.now()}={}){
    for(const [name,fn] of Object.entries({resolveActor,resolveAsBuilt,readCurrentDraft,approvedRuleMappings,commitAtomic,verifyReviewAcknowledgement,verifyDestructiveApproval})){
      if(typeof fn!=='function')throw fail('HOST_HOOK_REQUIRED',`${name} must be a trusted server-side callback`);
    }
    this.host={resolveActor,resolveAsBuilt,readCurrentDraft,approvedRuleMappings,commitAtomic,verifyReviewAcknowledgement,verifyDestructiveApproval};
    // Optional CP12.2 hooks. Absent: preview and every action behave exactly as before.
    if(compilerTyping!==undefined&&compilerTyping!==null){if(typeof compilerTyping!=='function')throw fail('HOST_HOOK_REQUIRED','compilerTyping must be a trusted server-side callback');this.host.compilerTyping=compilerTyping;}
    if(review!==undefined&&review!==null){
      if(!['resolveReviewer','read','propose','decide'].every(k=>typeof review[k]==='function'))throw fail('HOST_HOOK_REQUIRED','ruleReview must provide resolveReviewer/read/propose/decide');
      this.host.ruleReview=review;
    }
    this.ttlMs=ttlMs;this.clock=clock;this.sessions=new Map();this.uploads=new Map();
  }
  _cleanExpired(){ for(const [k,s] of this.sessions)if(this.clock()>s.expiresAt)this.sessions.delete(k); for(const [k,s] of this.uploads)if(this.clock()>s.expiresAt)this.uploads.delete(k); }
  _session(actor,token){
    const s=this.sessions.get(token);
    if(!s||s.expiresAt<this.clock())throw fail('STAGE_EXPIRED','Import session expired; upload the file again');
    if(s.actorKey!==this._actorKey(actor))throw fail('SESSION_SCOPE_MISMATCH','Session does not belong to verified browser/tenant/vCPPS');
    return s;
  }
  _actorKey(a){return [a.tenantId,a.vcppsId,a.userId,a.clientId].join('\u0000');}
  async handle(request, transport){
    this._cleanExpired();
    if(!request||!ALLOWED.has(request.action))throw fail('INVALID_ACTION','Unsupported Addendum import action');
    // Verified origin from host, never from request body, URL, or unverified _uib field.
    const actor=await this.host.resolveActor(transport,request.action);
    if(!actor||!['tenantId','vcppsId','userId','clientId'].every(k=>clean(actor[k])&&clean(actor[k])!=='N/A'))throw fail('UNAUTHORIZED','Verified host actor/tenant/vCPPS/client required');
    if(!actor.permissions?.includes('smart-manufacturing:import:read'))throw fail('FORBIDDEN','Missing import read permission');
    if(['commit'].includes(request.action)&&!actor.permissions?.includes('smart-manufacturing:import:commit'))throw fail('FORBIDDEN','Missing import commit permission');
    if(request.action==='approveDeletions'&&!actor.permissions?.includes('smart-manufacturing:import:delete'))throw fail('FORBIDDEN','Missing destructive import permission');
    const requestId=clean(request.requestId);
    if(!/^[A-Za-z0-9._:-]{1,96}$/.test(requestId))throw fail('INVALID_CORRELATION','Request ID is required');
    if(request.action==='discoverBegin'){
      if(this.uploads.size>=16)throw fail('UPLOAD_CAPACITY','Too many active uploads on this Node-RED process');
      if(!['xlsx','json'].includes(request.format)||!Number.isSafeInteger(request.chunkCount)||request.chunkCount<1||request.chunkCount>96||
         !Number.isSafeInteger(request.byteLength)||request.byteLength<1||request.byteLength>MAX_FILE)throw fail('UPLOAD_METADATA_INVALID','Invalid chunked upload metadata');
      const owner=this._actorKey(actor);
      if([...this.uploads.values()].filter(x=>x.owner===owner).length>=2)throw fail('UPLOAD_LIMIT','Too many pending uploads for this session');
      const uploadToken=crypto.randomBytes(24).toString('hex');
      this.uploads.set(uploadToken,{owner,format:request.format,chunkCount:request.chunkCount,byteLength:request.byteLength,chunks:[],size:0,expiresAt:this.clock()+this.ttlMs});
      return{requestId,action:'discoverBegin',uploadToken,nextIndex:0};
    }
    if(request.action==='discoverChunk'||request.action==='discoverFinalize'){
      const up=this.uploads.get(clean(request.uploadToken));
      if(!up||up.expiresAt<this.clock())throw fail('UPLOAD_EXPIRED','Upload session expired');
      if(up.owner!==this._actorKey(actor))throw fail('UPLOAD_SCOPE_MISMATCH','Upload session scope differs');
      if(request.action==='discoverChunk'){
        if(!Number.isSafeInteger(request.index)||request.index!==up.chunks.length||up.chunks.length>=up.chunkCount)throw fail('UPLOAD_SEQUENCE','Chunk index must advance exactly once');
        const part=request.chunk;
        if(typeof part!=='string'||part.length<1||part.length>256000||!/^[A-Za-z0-9+/=]+$/.test(part))throw fail('INVALID_UPLOAD_CHUNK','Malformed or oversized upload chunk');
        up.size+=part.length;
        if(up.size>Math.ceil(MAX_FILE*4/3)+8)throw fail('UPLOAD_OVERFLOW','Chunk upload exceeds file limit');
        up.chunks.push(part);
        return{requestId,action:'discoverChunk',uploadToken:request.uploadToken,nextIndex:up.chunks.length};
      }
      if(up.chunks.length!==up.chunkCount)throw fail('UPLOAD_INCOMPLETE','Not all chunks received');
      const raw=up.chunks.join('');
      const bytes=Buffer.from(raw,'base64');
      if(bytes.length!==up.byteLength||bytes.length>MAX_FILE)throw fail('UPLOAD_LENGTH_MISMATCH','Uploaded bytes differ from declared size');
      this.uploads.delete(request.uploadToken);
      const discovered=await this.handle({action:'discover',requestId,upload:up.format==='xlsx'?{format:'xlsx',base64:raw}:{format:'json',text:bytes.toString('utf8')}},transport);
      return{...discovered,action:'discoverFinalize'};
    }
    if(request.action==='discover'){
      if(this.sessions.size>=32)throw fail('STAGING_CAPACITY','Too many active review drafts on this Node-RED process');
      const file=decodeUpload(request.upload);
      const sheets=discoverSheets(file);
      if(!sheets.length)throw fail('NO_SUPPORTED_SHEETS','No recognized Addendum 2 worksheets');
      const owner=this._actorKey(actor);
      if([...this.sessions.values()].filter(s=>s.actorKey===owner).length>=3)throw fail('TOO_MANY_DRAFTS','Cancel an earlier import before creating another');
      const token=crypto.randomBytes(24).toString('hex');
      this.sessions.set(token,{actorKey:owner, file,availableSheets:sheets,createdAt:this.clock(),expiresAt:this.clock()+this.ttlMs,preview:null, acknowledged:null});
      return {requestId,action:'discover',stageToken:token,availableSheets:sheets,expiresAt:this.clock()+this.ttlMs,scope:{tenantId:actor.tenantId,vcppsId:actor.vcppsId}};
    }
    const s=this._session(actor,clean(request.stageToken));
    if(request.action==='cancel'){this.sessions.delete(request.stageToken);return{requestId,action:'cancel',cancelled:true};}
    if(request.action==='preview'){
      const selected=request.selectedSheets;
      if(!Array.isArray(selected)||!selected.length||selected.some(x=>!s.availableSheets.includes(x)))throw fail('INVALID_SELECTION','Choose valid workbook sheets');
      const mergeMode=request.mergeMode||'merge';
      if(!['merge','add-only','replace-selected'].includes(mergeMode))throw fail('INVALID_MERGE_MODE','Unsupported merge mode');
      const scoped={tenantId:actor.tenantId,vcppsId:actor.vcppsId};
      const asBuilt=await this.host.resolveAsBuilt(actor);
      if(asBuilt?.tenantId!==scoped.tenantId||asBuilt?.vcppsId!==scoped.vcppsId)throw fail('SCAFFOLD_SCOPE_MISMATCH','Trusted scaffold context mismatch');
      const current=await this.host.readCurrentDraft(actor);
      if(!current||current.status!=='staged-only'||typeof current.draftHash!=='string'||typeof current.revision!=='string')throw fail('CURRENT_DRAFT_REQUIRED','Authoritative versioned current draft required');
      const mappings=await this.host.approvedRuleMappings(actor,{selectedSheets:selected,sourceHash:sha(s.file.data)});
      // Optional; a failing typing read falls back to the previous behaviour (no engine context).
      let compilerTyping=null;
      if(this.host.compilerTyping){try{compilerTyping=await this.host.compilerTyping(actor);}catch{compilerTyping=null;}}
      const analysis=analyzeAddendum(s.file.data,{format:s.file.format,source:'verified-wizard-upload',selectedSheets:selected,asBuilt,expectedContext:{...scoped,revision:asBuilt.revision},approvedMappings:mappings||{},currentDraft:current,mergeMode,expectedBaseHash:current.draftHash,expectedScaffoldRevision:asBuilt.revision,compilerTyping});
      const diagnostics=analysis.plan.diagnostics;
      const blockers=diagnostics.filter(x=>x.severity==='error'||x.severity==='review');
      const fingerprint=sha({stageToken:request.stageToken,draftHash:analysis.draft.draftHash,planHash:analysis.plan.draftPlanHash,baseHash:current.draftHash,scaffoldRevision:asBuilt.revision,selected,mergeMode});
      s.preview={analysis, fingerprint, selected:[...selected], mergeMode,baseHash:current.draftHash,scaffoldRevision:asBuilt.revision,sourceHash:sha(s.file.data),deletionsApproved:false};
      s.acknowledged=null;
      return {requestId,action:'preview',fingerprint,stageToken:request.stageToken,selectedSheets:selected,mergeMode,
        scope:scoped,draftHash:analysis.draft.draftHash,baselineHash:current.draftHash,scaffoldRevision:asBuilt.revision,
        summary:{...analysis.plan.summary,blocked:blockers.length},profileSummary:analysis.profiles?.summary||null,
        gate:{readyForReview:!!analysis.reconciliation?.ready, blocking: blockers.length,commitPossible: blockers.length===0&&!!analysis.reconciliation?.ready&&analysis.plan.conflicts.length===0},
        diagnostics:paginated(diagnostics),changes:paginated(analysis.plan.changes),
        ...(analysis.compilerContext?{compilerContext:{reason:analysis.compilerContext.reason,summary:analysis.compilerContext.summary}}:{}),
        note:'Preview only: no live state or configuration modified'};
    }
    if(!s.preview)throw fail('PREVIEW_REQUIRED','Preview before this action');
    if(request.fingerprint!==s.preview.fingerprint)throw fail('STALE_PREVIEW','The preview has changed; review the current version');
    if(request.action==='issuesPage')return{requestId,action:'issuesPage',diagnostics:paginated(s.preview.analysis.plan.diagnostics,{offset:request.offset,limit:request.limit})};
    if(request.action==='diffPage')return{requestId,action:'diffPage',changes:paginated(s.preview.analysis.plan.changes,{offset:request.offset,limit:request.limit})};
    if(ruleReview.ACTIONS.has(request.action))return ruleReview.handleRuleReview({host:this.host,actor,s,request,requestId,transport});
    const remaining=()=>{
      const approved=s.preview.deletionsApproved&&s.preview.mergeMode==='replace-selected';
      const deleteKeys=new Set(s.preview.analysis.plan.conflicts.filter(c=>c.op==='proposed-delete').map(c=>`${c.sheet}\u0000${c.identity}`));
      const diagnostics=s.preview.analysis.plan.diagnostics.filter(d=>!(approved&&d.code==='MERGE_REVIEW_REQUIRED'&&deleteKeys.has(`${d.sheet}\u0000${d.identity}`)));
      const conflicts=s.preview.analysis.plan.conflicts.filter(c=>!(approved&&c.op==='proposed-delete'));
      return {diagnostics,conflicts,ready:diagnostics.every(d=>!['error','review'].includes(d.severity))&&conflicts.length===0&&!!s.preview.analysis.reconciliation.ready};
    };
    if(request.action==='approveDeletions'){
      if(s.preview.mergeMode!=='replace-selected')throw fail('MODE_MISMATCH','Destructive review only applies to replace-selected');
      const deletes=s.preview.analysis.plan.conflicts.filter(c=>c.op==='proposed-delete').map(c=>({sheet:c.sheet,identity:c.identity,before:c.before}));
      if(!deletes.length||s.preview.analysis.plan.conflicts.some(c=>c.op!=='proposed-delete'))throw fail('NO_APPROVABLE_DELETIONS','No isolated deletion proposal to approve');
      const approved=await this.host.verifyDestructiveApproval(actor,{fingerprint:s.preview.fingerprint,baseHash:s.preview.baseHash,scaffoldRevision:s.preview.scaffoldRevision,proposedDeletions:copy(deletes),requestId});
      if(approved!==true)throw fail('DELETION_NOT_APPROVED','Trusted host did not authorize exact proposed deletions');
      s.preview.deletionsApproved=true;s.acknowledged=null;
      return {requestId,action:'approveDeletions',approved:true,approvedCount:deletes.length,gate:{commitPossible:remaining().ready,blocking:remaining().diagnostics.filter(d=>['error','review'].includes(d.severity)).length}};
    }
    if(request.action==='acknowledge'){
      // Review acknowledgement does NOT waive semantic errors, authorization, or commit requirements.
      const accepted=await this.host.verifyReviewAcknowledgement(actor,{fingerprint:s.preview.fingerprint,selectedSheets:s.preview.selected,mergeMode:s.preview.mergeMode,requestId});
      if(accepted!==true)throw fail('REVIEW_NOT_AUTHORIZED','Server did not verify review acknowledgement');
      s.acknowledged=s.preview.fingerprint;
      return{requestId,action:'acknowledge',acknowledged:true,commitPossible:remaining().ready};
    }
    if(request.action==='commit'){
      if(s.acknowledged!==s.preview.fingerprint)throw fail('ACK_REQUIRED','Authorized review acknowledgement required');
      const {analysis,selected,mergeMode,baseHash,scaffoldRevision,fingerprint}=s.preview;
      if(!remaining().ready)throw fail('BLOCKED_IMPORT','Cannot commit unresolved issues or semantic reviews');
      // A final trusted preflight eliminates ordinary TOCTOU; atomic CAS inside host is STILL mandatory.
      const [current,scaffold]=await Promise.all([this.host.readCurrentDraft(actor),this.host.resolveAsBuilt(actor)]);
      if(current?.draftHash!==baseHash||scaffold?.revision!==scaffoldRevision||scaffold?.tenantId!==actor.tenantId||scaffold?.vcppsId!==actor.vcppsId)throw fail('CONCURRENT_CHANGE','Current config/scaffold changed; preview again');
      const payload={actor:copy({tenantId:actor.tenantId,vcppsId:actor.vcppsId,userId:actor.userId}),expectedBaseHash:baseHash,expectedScaffoldRevision:scaffoldRevision,
        fingerprint,selectedSheets:selected,mergeMode,approvedDeletions:s.preview.deletionsApproved?copy(analysis.plan.conflicts.filter(c=>c.op==='proposed-delete')):[],changes:copy(analysis.plan.changes),canonicalDraft:copy(analysis.draft),validatedRules:copy(analysis.semantics.rules.filter(r=>r.status==='validated-ast')),
        audit:{correlationId:requestId,submittedAt:new Date(this.clock()).toISOString(),sourceHash:s.preview.sourceHash}};
      const result=await this.host.commitAtomic(payload);
      if(!result||result.committed!==true||typeof result.newVersion!=='string'||!result.auditId)throw fail('COMMIT_UNCONFIRMED','Host did not prove atomic versioned commit and audit record');
      this.sessions.delete(request.stageToken);
      return{requestId,action:'commit',committed:true,newVersion:result.newVersion,auditId:result.auditId,scope:{tenantId:actor.tenantId,vcppsId:actor.vcppsId},note:'Reload current vCPPS through existing get-vcpps route'};
    }
    throw fail('INVALID_ACTION','Unsupported operation');
  }
}
module.exports={AddendumWizardService,decodeUpload,paginated,discoverSheets};
