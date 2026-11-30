'use strict';
const {EngineError, assert, clone, safeId, finiteNumber, plain} = require('./util');
const {VERSION,compile,validate}=require('./compiler');
const {initializeState,applyBP,advanceAMBP,resolveMachineState,advanceTimers}=require('./cp03-process');
const {initializeLedger,calculateSkuLedger}=require('./cp04-sku');
const {initOutbox,stageEnvelope,commitEnvelope,readOutbox,ackOutbox}=require('./cp04-telemetry');
const {digest}=require('./util');
const CAPABILITY_VERSION='0.4.0-cp04';
const OPS={gt:(a,b)=>a>b,gte:(a,b)=>a>=b,lt:(a,b)=>a<b,lte:(a,b)=>a<=b,eq:(a,b)=>a===b,ne:(a,b)=>a!==b};
const OPERATIONS=new Set(['load','validate','inspect','activate','createRun','start','step','pause','resume','stop','snapshot','health','checkpoint','restore','replay','readTelemetry','ackTelemetry']);
function scopeKey(c){return [safeId(c.tenantId,'tenantId'),safeId(c.vcppsId,'vcppsId')].map(s=>`${s.length}:${s}`).join('|');}
function runKey(c){return `${scopeKey(c)}|${safeId(c.runId,'runId')}`;}
function operand(expr,state,cfg){
  if(expr.kind==='number'||expr.kind==='boolean')return expr.value;
  if(expr.kind==='sensor')return state.sensors[expr.id];
  if(expr.kind==='actuator')return state.actuators[expr.id];
  if(expr.kind==='variable')return state.plcVariables[expr.id];
  if(expr.kind==='latch')return state.plcLatches[expr.id];
  if(expr.kind==='timer')return state.plcTimers[expr.id]?.[expr.property];
  if(expr.kind==='symbol') {
    if(expr.sensorId){const s=cfg.config.sensors.find(x=>x.id===expr.sensorId);return s.thresholds[expr.id];}
    return cfg.config.symbols[expr.id];
  }
  throw new EngineError('OPERAND_INVALID','Unexpected compiled operand');
}
function matches(node,state,cfg){
  if(Object.hasOwn(node,'all'))return node.all.every(c=>matches(c,state,cfg));
  if(Object.hasOwn(node,'any'))return node.any.some(c=>matches(c,state,cfg));
  if(Object.hasOwn(node,'not'))return !matches(node.not,state,cfg);
  const l=operand(node.left,state,cfg),r=operand(node.right,state,cfg);
  assert(l!==undefined&&r!==undefined,'REF_UNRESOLVED','Runtime operand unavailable');
  return OPS[node.op](l,r);
}
function resolveCommand(a,state,cfg){
  if(a.type==='setLatch'||a.type==='resetLatch')return {targetKind:'plcLatch',targetId:a.latchId,value:a.type==='setLatch'};
  if(a.type==='resetTimer')return {targetKind:'plcTimer',targetId:a.timerId,value:'reset'};
  // A scalar or a typed operand can be supplied. Compiler validates all references.
  const expression=plain(a.value)?a.value:typeof a.value==='boolean'?{kind:'boolean',value:a.value}:{kind:'number',value:a.value};
  const value=operand(expression,state,cfg);
  assert((typeof value==='boolean')||(typeof value==='number'&&Number.isFinite(value)),'VALUE_INVALID','Non-finite or invalid resolved command');
  if(a.type==='setVariable')return {targetKind:'plcVariable',targetId:a.variableId,value};
  const descriptor=cfg.config.actuators.find(x=>x.id===a.actuatorId);
  assert(descriptor,'ACTUATOR_UNKNOWN','Unknown actuator');
  if(descriptor.type==='binary')assert(typeof value==='boolean','TYPE','Binary command must be Boolean');
  else assert(typeof value==='number'&&value>=descriptor.min&&value<=descriptor.max,'COMMAND_RANGE',`Command ${a.actuatorId} outside min/max`);
  return {targetKind:'actuator',targetId:a.actuatorId,value};
}
function valueEqual(a,b){return Object.is(a,b);}
function pickActions(rule,read,cfg){
  if(matches(rule.when,read,cfg))return {branch:'then',actions:rule.then,matched:true};
  for(let i=0;i<(rule.elseIf||[]).length;i++) if(matches(rule.elseIf[i].when,read,cfg))return {branch:`elseIf[${i}]`,actions:rule.elseIf[i].then,matched:false};
  return {branch:'else',actions:rule.else,matched:false};
}
class Engine {
  constructor({maxRuns=8,maxSteps=1000,maxJournal=10000,maxOutbox=2048,maxEnvelopeBytes=512*1024,checkpointStore=null}={}){
    assert(Number.isSafeInteger(maxRuns)&&maxRuns>=1&&maxRuns<=1000,'LIMIT','maxRuns out of range');
    assert(Number.isSafeInteger(maxSteps)&&maxSteps>=1&&maxSteps<=100000,'LIMIT','maxSteps out of range');
    assert(Number.isSafeInteger(maxJournal)&&maxJournal>=1&&maxJournal<=1000000,'LIMIT','maxJournal out of range');
    assert(Number.isSafeInteger(maxOutbox)&&maxOutbox>=1&&maxOutbox<=100000,'LIMIT','maxOutbox out of range');
    assert(Number.isSafeInteger(maxEnvelopeBytes)&&maxEnvelopeBytes>=4096&&maxEnvelopeBytes<=16*1024*1024,'LIMIT','maxEnvelopeBytes out of range');
    this.plants=new Map();this.runs=new Map();this.maxRuns=maxRuns;this.maxSteps=maxSteps;
    this.maxJournal=maxJournal;this.maxOutbox=maxOutbox;this.maxEnvelopeBytes=maxEnvelopeBytes;this.checkpointStore=checkpointStore;
  }
  execute(request){
    assert(plain(request),'REQUEST_INVALID','Request must be an object');
    const op=request.operation;assert(OPERATIONS.has(op),'OP_UNKNOWN',`Unknown operation ${op}`);
    if(op==='health')return {engineVersion:VERSION,capabilityVersion:CAPABILITY_VERSION,status:'ready',productionReady:false,checkpoint:'CP04',distributionVersion:'1.0.0',runCount:this.runs.size,note:'CP06 integrated developer seed including five-view UI, ramp/slew, host hooks; deployed host acceptance remains mandatory; no physical I/O'};
    const sk=scopeKey(request);
    if(op==='validate')return validate(request.configuration);
    if(op==='load'){
      const checked=validate(request.configuration), slot=this.plants.get(sk)||{};
      if(checked.valid){slot.draft=compile(request.configuration);slot.rejected=null;slot.latestValidationPassed=true;}
      else{slot.rejected=checked;slot.latestValidationPassed=false;}
      this.plants.set(sk,slot);
      return {valid:checked.valid,issues:checked.issues,ruleCoverage:checked.ruleCoverage,semanticSummary:checked.semanticSummary,configHash:checked.valid?slot.draft.configHash:null};
    }
    if(op==='inspect'){
      const slot=this.plants.get(sk);
      const stage=request.stage??'draft';
      assert(['draft','active'].includes(stage),'STAGE_INVALID','Inspect supports draft or active');
      const compiled=slot?.[stage];assert(compiled,'CONFIG_MISSING',`No ${stage} configuration to inspect`);
      const offset=request.offset??0, limit=request.limit??100;
      assert(Number.isSafeInteger(offset)&&offset>=0,'PAGE_INVALID','offset must be nonnegative integer');
      assert(Number.isSafeInteger(limit)&&limit>=1&&limit<=500,'PAGE_INVALID','limit must be integer 1..500');
      return clone({engineVersion:VERSION,stage,configHash:compiled.configHash,modelVersion:compiled.modelVersion,
        semanticSummary:compiled.semanticSummary,total:compiled.bindingGraph.length,offset,limit,
        bindings:compiled.bindingGraph.slice(offset,offset+limit)});
    }
    if(op==='activate'){
      const slot=this.plants.get(sk);assert(slot?.draft,'DRAFT_MISSING','Load a valid config first');
      assert(slot.latestValidationPassed===true,'VALIDATION_FAILED','Latest submitted configuration failed validation; load a valid draft before activation');
      assert(![...this.runs.values()].some(r=>r.scope===sk&&['running','paused'].includes(r.status)),'ACTIVATE_BUSY','Stop active runs before activation');
      if(request.expectedConfigHash)assert(slot.draft.configHash===request.expectedConfigHash,'VERSION_CONFLICT','Draft version mismatch');
      slot.active=slot.draft;return {engineVersion:VERSION,configHash:slot.active.configHash,active:true};
    }
    if(op==='createRun'){
      const rk=runKey(request);
      assert(!this.runs.has(rk),'RUN_EXISTS','Run already exists');
      assert(this.runs.size<this.maxRuns,'RUN_LIMIT','Max concurrent run contexts reached');
      const cfg=this.plants.get(sk)?.active;assert(cfg,'ACTIVE_MISSING','No activated configuration');
      const periodMs=request.periodMs??1000;finiteNumber(periodMs,'periodMs');
      assert(periodMs>0&&periodMs<=3600000,'PERIOD_INVALID','periodMs must be >0 and <= one hour');
      const rngSeed=request.rngSeed??1298371;
      assert(Number.isSafeInteger(rngSeed)&&rngSeed>=1&&rngSeed<=4294967295,'SEED_INVALID','rngSeed must be integer 1..4294967295');
      const state={scanId:0,simulationTimeMs:0,rngState:rngSeed,
        sensors:Object.fromEntries(cfg.config.sensors.map(s=>[s.id,s.value])),
        actuators:Object.fromEntries(cfg.config.actuators.map(a=>[a.id,a.initial??(a.type==='binary'?false:a.min)])),
        plcVariables:Object.fromEntries((cfg.config.plcVariables||[]).map(v=>[v.id,v.initial])),events:[],ruleEvaluations:[]};
      initializeState(cfg.config,state);initializeLedger(cfg.config,state);
      const run={scope:sk,runId:request.runId,tenantId:request.tenantId,vcppsId:request.vcppsId,configHash:cfg.configHash,cfg,status:'ready',periodMs,state,
        initialState:clone(state),journal:[],maxJournal:this.maxJournal,maxOutbox:this.maxOutbox,maxEnvelopeBytes:this.maxEnvelopeBytes};
      initOutbox(run);this.runs.set(rk,run);
      return this.snapshot(request);
    }
    if(op==='restore')return this.restore(request,sk);
    const run=this.runs.get(runKey(request));
    assert(run,'RUN_MISSING','Run not found in requested tenant/vCPPS scope');
    switch(op){
      case 'start':assert(run.status==='ready','STATE_INVALID','Start requires READY');run.status='running';return this.snapshot(request);
      case 'pause':assert(run.status==='running','STATE_INVALID','Pause requires RUNNING');run.status='paused';return this.snapshot(request);
      case 'resume':assert(run.status==='paused','STATE_INVALID','Resume requires PAUSED');run.status='running';return this.snapshot(request);
      case 'stop':assert(['ready','running','paused'].includes(run.status),'STATE_INVALID','Stop requires active run');run.status='stopped';return this.snapshot(request);
      case 'snapshot':return this.snapshot(request);
      case 'step':return this.step(run,request);
      case 'checkpoint':return this.checkpoint(run);
      case 'replay':return this.replay(run,request);
      case 'readTelemetry':return readOutbox(run,request);
      case 'ackTelemetry':return ackOutbox(run,request.throughSequence);
      default:throw new EngineError('OP_UNKNOWN','Unsupported operation');
    }
  }
  snapshot(c){
    const run=this.runs.get(runKey(c));assert(run,'RUN_MISSING','Run not found');
    return clone({tenantId:run.tenantId,vcppsId:run.vcppsId,runId:run.runId,status:run.status,configHash:run.configHash,engineVersion:VERSION,capabilityVersion:CAPABILITY_VERSION,periodMs:run.periodMs,...run.state});
  }
  step(run,request){
    assert(run.status==='running','STATE_INVALID','Scan requires RUNNING');
    const count=request.count??1;
    assert(Number.isSafeInteger(count)&&count>=1&&count<=this.maxSteps,'STEP_LIMIT',`count must be integer 1..${this.maxSteps}`);
    // Scans are atomic individually; earlier committed scans in a multi-scan request remain committed.
    const events=[];
    for(let n=0;n<count;n++){
      const cfg=run.cfg, next=clone(run.state);
      const scanId=next.scanId+1,futureTime=next.simulationTimeMs+run.periodMs;
      assert(Number.isSafeInteger(scanId),'SCAN_OVERFLOW','Scan counter overflow');
      assert(Number.isSafeInteger(futureTime),'TIME_OVERFLOW','Simulation time overflow');
      const scanEvents=[];
      const emit=(type,data)=>scanEvents.push({id:`${scanId}:${scanEvents.length+1}`,scanId,simTimeMs:futureTime,type,...data});
      const sensorUpdates=n===0?request.sensorUpdates:undefined;
      if(sensorUpdates!==undefined){
        assert(plain(sensorUpdates),'SENSORS_INVALID','sensorUpdates must be a plain object');
        const names=new Set(cfg.config.sensors.map(s=>s.id));
        for(const [name,value]of Object.entries(sensorUpdates)){
          assert(names.has(name),'SENSOR_UNKNOWN',`Unknown sensor ${name}`);
          finiteNumber(value,`sensorUpdates.${name}`);
        }
      }
      // Profiles and external observations determine this scan's sensor inputs. External observations take precedence.
      applyBP(cfg.config,next,sensorUpdates,futureTime,scanId,emit);
      if(sensorUpdates!==undefined)for(const [name,value]of Object.entries(sensorUpdates)){
        const before=next.sensors[name];next.sensors[name]=value;
        next.bpSources[name]={kind:'external-override',scanId};
        if(!Object.is(before,value))emit('sensor-override',{sensorId:name,previous:before,value});
      }
      const read=clone(next); // PLC variables, latches and timer outputs from the previous committed scan
      const commands=new Map(),fired=[];
      const bindingsByRule=new Map(cfg.bindingGraph.map(binding=>[binding.ruleId,binding]));
      for(const rule of cfg.rules){
        const branch=pickActions(rule,read,cfg);
        const binding=bindingsByRule.get(rule.id);
        const observed=(binding?.reads||[]).slice(0,64).map(r=>{
          const ref=r.kind==='symbol'?{kind:r.kind,id:r.id,...(r.sensorId?{sensorId:r.sensorId}:{})}:
            r.kind==='timer'?{kind:'timer',id:r.id,property:r.property}:{kind:r.kind,id:r.id};
          return {kind:r.kind,id:r.id,...(r.property?{property:r.property}:{}),processAreaId:r.toArea||null,ownerPlcId:r.ownerPlcId||null,
            value:operand(ref,read,cfg),...(r.kind==='sensor'?{source:read.bpSources[r.id]||null}:{})};
        });
        fired.push({ruleId:rule.id,plcId:rule.plcId,matched:branch.matched,branch:branch.branch,
          observed,observedTruncated:(binding?.reads.length||0)>64});
        for(const a of branch.actions){
          const cmd=resolveCommand(a,read,cfg),key=`${cmd.targetKind}:${cmd.targetId}`;
          const previous=commands.get(key);
          if(previous&&previous.priority===rule.priority&&!valueEqual(previous.value,cmd.value))
            throw new EngineError('COMMAND_CONFLICT',`Equal-priority conflict for ${cmd.targetId}`,{ruleId:rule.id,priorRuleId:previous.ruleId,targetKind:cmd.targetKind});
          if(!previous||rule.priority>previous.priority)
            commands.set(key,{...cmd,priority:rule.priority,ruleId:rule.id,plcId:rule.plcId});
        }
      }
      const ruleActions={},resets=new Set();
      for(const [key,cmd]of [...commands].sort((a,b)=>a[0].localeCompare(b[0]))){
        if(cmd.targetKind==='plcTimer'){resets.add(cmd.targetId);continue;}
        const store=cmd.targetKind==='plcVariable'?next.plcVariables:cmd.targetKind==='plcLatch'?next.plcLatches:next.actuators;
        const before=store[cmd.targetId];store[cmd.targetId]=cmd.value;
        if(cmd.targetKind==='actuator')ruleActions[cmd.targetId]=cmd.ruleId;
        if(!valueEqual(before,cmd.value)){
          emit(cmd.targetKind==='plcVariable'?'plc-variable-write':cmd.targetKind==='plcLatch'?'plc-latch':'actuator-command',{
            ...(cmd.targetKind==='plcVariable'?{variableId:cmd.targetId}:cmd.targetKind==='plcLatch'?{latchId:cmd.targetId}:{actuatorId:cmd.targetId}),
            previous:before,value:cmd.value,ruleId:cmd.ruleId,plcId:cmd.plcId,
            ...(cmd.targetKind==='actuator'?{sourceBP:(cfg.bindingGraph.find(g=>g.ruleId===cmd.ruleId)?.reads||[])
              .filter(r=>r.kind==='sensor').map(r=>next.bpSources[r.id]?.bpId).filter(Boolean)}:{})});
        }
      }
      advanceTimers(cfg.config,next,read,run.periodMs,(condition,state)=>matches(condition,state,cfg),emit,resets);
      advanceAMBP(cfg.config,next,run.periodMs,emit);
      resolveMachineState(cfg.config,next,ruleActions,emit,run.periodMs);
      calculateSkuLedger(cfg.config,next,run.periodMs,scanId,emit);
      next.scanId=scanId;next.simulationTimeMs=futureTime;
      next.events=scanEvents;next.ruleEvaluations=fired;
      // Atomic scan commit includes telemetry backpressure and replay-journal bounds.
      // No mutable run state or RNG advances until all these checks succeed.
      if(!run.replayMode)assert(run.journal.length<run.maxJournal,'JOURNAL_BACKPRESSURE','Journal full: persist/rotate with host-backed adapter before continuing');
      const packet=run.replayMode?null:stageEnvelope(run,next,scanEvents);
      const record={scanId,sensorUpdates:sensorUpdates===undefined?null:clone(sensorUpdates),stateHash:digest(next)};
      run.state=next;events.push(...scanEvents);
      if(!run.replayMode){run.journal.push(record);commitEnvelope(run,packet);}
    }
    if(run.replayMode)return {snapshot:clone(run.state),events};
    return {snapshot:this.snapshot({tenantId:run.tenantId,vcppsId:run.vcppsId,runId:run.runId}),events};
  }
  checkpoint(run){
    assert(this.checkpointStore&&typeof this.checkpointStore.save==='function','STORE_UNAVAILABLE',
      'Trusted host checkpoint store not configured; no persistence is claimed');
    const ids={tenantId:run.tenantId,vcppsId:run.vcppsId,runId:run.runId};
    const payload={schemaVersion:'taaib.engine.run/1',...ids,configHash:run.configHash,
      legacyEngineVersion:VERSION,capabilityVersion:CAPABILITY_VERSION,status:run.status,
      periodMs:run.periodMs,state:clone(run.state),initialState:clone(run.initialState),journal:clone(run.journal),
      telemetrySeq:run.telemetrySeq,telemetryAck:run.telemetryAck,telemetryOutbox:clone(run.telemetryOutbox)};
    const result=this.checkpointStore.save(ids,payload);
    return {...result,runId:run.runId,configHash:run.configHash,scanId:run.state.scanId,journalEntries:run.journal.length,
      pendingTelemetry:run.telemetryOutbox.length};
  }
  restore(request,sk){
    assert(this.checkpointStore&&typeof this.checkpointStore.load==='function','STORE_UNAVAILABLE',
      'Trusted host checkpoint store not configured');
    const key=runKey(request);
    assert(!this.runs.has(key),'RUN_EXISTS','Run already loaded');
    assert(this.runs.size<this.maxRuns,'RUN_LIMIT','Max concurrent run contexts reached');
    const cfg=this.plants.get(sk)?.active;
    assert(cfg,'ACTIVE_MISSING','Activate the exact matching configuration before restoration');
    const ids={tenantId:request.tenantId,vcppsId:request.vcppsId,runId:request.runId};
    const checkpoint=this.checkpointStore.load(ids);
    assert(checkpoint.schemaVersion==='taaib.engine.run/1','CHECKPOINT_SCHEMA','Unsupported checkpoint schema');
    assert(checkpoint.tenantId===ids.tenantId&&checkpoint.vcppsId===ids.vcppsId&&checkpoint.runId===ids.runId,'CHECKPOINT_SCOPE','Checkpoint scope mismatch');
    assert(checkpoint.configHash===cfg.configHash,'CHECKPOINT_VERSION','Checkpoint configuration hash differs from active model');
    assert(checkpoint.legacyEngineVersion===VERSION&&checkpoint.capabilityVersion===CAPABILITY_VERSION,'CHECKPOINT_VERSION','Execution kernel version mismatch');
    assert(Number.isSafeInteger(checkpoint.periodMs)&&checkpoint.periodMs>0&&checkpoint.periodMs<=3600000,'CHECKPOINT_CORRUPT','Invalid period');
    assert(plain(checkpoint.state)&&plain(checkpoint.initialState)&&Array.isArray(checkpoint.journal)&&Array.isArray(checkpoint.telemetryOutbox),
      'CHECKPOINT_CORRUPT','Malformed checkpoint state');
    assert(checkpoint.journal.length<=this.maxJournal&&checkpoint.telemetryOutbox.length<=this.maxOutbox,'CHECKPOINT_LIMIT','Checkpoint exceeds host limits');
    assert(Number.isSafeInteger(checkpoint.state.scanId)&&checkpoint.state.scanId>=0&&
      checkpoint.state.scanId===checkpoint.journal.length,'CHECKPOINT_CORRUPT','Journal length and state scanId mismatch');
    assert(Number.isSafeInteger(checkpoint.telemetrySeq)&&Number.isSafeInteger(checkpoint.telemetryAck)&&
      checkpoint.telemetryAck>=0&&checkpoint.telemetrySeq>=checkpoint.telemetryAck&&
      checkpoint.telemetryOutbox.length===checkpoint.telemetrySeq-checkpoint.telemetryAck,
      'CHECKPOINT_CORRUPT','Telemetry cursor consistency error');
    for(let i=0;i<checkpoint.journal.length;i++)assert(checkpoint.journal[i].scanId===i+1&&typeof checkpoint.journal[i].stateHash==='string',
      'CHECKPOINT_CORRUPT','Journal is non-contiguous');
    // Never automatically restart execution after a process restart.
    const status=checkpoint.status==='stopped'?'stopped':'paused';
    const run={scope:sk,...ids,configHash:cfg.configHash,cfg,status,periodMs:checkpoint.periodMs,
      state:clone(checkpoint.state),initialState:clone(checkpoint.initialState),journal:clone(checkpoint.journal),
      maxJournal:this.maxJournal,maxOutbox:this.maxOutbox,maxEnvelopeBytes:this.maxEnvelopeBytes,
      telemetrySeq:checkpoint.telemetrySeq,telemetryAck:checkpoint.telemetryAck,
      telemetryOutbox:clone(checkpoint.telemetryOutbox)};
    // Fail-closed integrity check before installing the restored run.
    if(run.journal.length)assert(digest(run.state)===run.journal.at(-1).stateHash,
      'CHECKPOINT_CORRUPT','Last journal state hash does not match checkpoint state');
    this.runs.set(key,run);
    return {...this.snapshot(request),restored:true,requiresExplicitResume:status==='paused'};
  }
  replay(run,request){
    const toScan=request.toScan??run.journal.length;
    assert(Number.isSafeInteger(toScan)&&toScan>=0&&toScan<=run.journal.length,'REPLAY_RANGE','Invalid replay end scan');
    assert(toScan<=this.maxJournal,'REPLAY_LIMIT','Replay request exceeds bounded run journal');
    // Replay from pristine RNG, timer/latch, BP/AMBP and machine state; never change original.
    const shadow={...run,runId:'shadow',status:'running',state:clone(run.initialState),
      journal:[],telemetryOutbox:[],telemetrySeq:0,telemetryAck:0,replayMode:true};
    let checked=0;
    for(const record of run.journal.slice(0,toScan)){
      this.step(shadow,{count:1,...(record.sensorUpdates===null?{}:{sensorUpdates:record.sensorUpdates})});
      if(digest(shadow.state)!==record.stateHash)throw new EngineError('REPLAY_DIVERGENCE',`Deterministic mismatch at scan ${record.scanId}`,{scanId:record.scanId});
      checked++;
    }
    return {match:true,verifiedScans:checked,configHash:run.configHash,engineVersion:VERSION,
      capabilityVersion:CAPABILITY_VERSION,finalScanId:shadow.state.scanId,
      finalStateHash:digest(shadow.state),originalStateUnchanged:true};
  }
}
module.exports={Engine,OPERATIONS};
