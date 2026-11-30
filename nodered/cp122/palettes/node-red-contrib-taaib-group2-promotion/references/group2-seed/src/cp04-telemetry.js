'use strict';
// Bounded per-run at-least-once telemetry outbox. The host publisher must persist
// downstream records before ackTelemetry; the engine never claims Timescale writes.
const {assert,clone}=require('./util');
function initOutbox(run){run.telemetrySeq=0;run.telemetryAck=0;run.telemetryOutbox=[];}
function stageEnvelope(run,next,events){
  const skuLedger=next.skuLedger||{};
  const packet={sequence:run.telemetrySeq+1,scanId:next.scanId,simTimeMs:next.simulationTimeMs,
    scope:{tenantId:run.tenantId,vcppsId:run.vcppsId,runId:run.runId},configHash:run.configHash,
    eventCount:events.length,events,skuOutputs:skuLedger,
    machineStates:next.machineStates||{}};
  const size=Buffer.byteLength(JSON.stringify(packet));
  assert(size<=run.maxEnvelopeBytes,'TELEMETRY_SIZE',`Telemetry envelope exceeds ${run.maxEnvelopeBytes} bytes`);
  assert(run.telemetryOutbox.length<run.maxOutbox,'TELEMETRY_BACKPRESSURE','Unacknowledged telemetry backlog exceeds limit; scan blocked before commit');
  return packet;
}
function commitEnvelope(run,packet){run.telemetrySeq=packet.sequence;run.telemetryOutbox.push(packet);}
function readOutbox(run,{limit=50,afterSequence=0}={}){
  assert(Number.isSafeInteger(limit)&&limit>=1&&limit<=500,'PAGE_INVALID','Telemetry limit must be 1..500');
  assert(Number.isSafeInteger(afterSequence)&&afterSequence>=0,'PAGE_INVALID','afterSequence must be nonnegative integer');
  return clone({acknowledgedThrough:run.telemetryAck,latestSequence:run.telemetrySeq,
    pending:run.telemetryOutbox.length,records:run.telemetryOutbox.filter(x=>x.sequence>afterSequence).slice(0,limit)});
}
function ackOutbox(run,throughSequence){
  assert(Number.isSafeInteger(throughSequence)&&throughSequence>=run.telemetryAck&&throughSequence<=run.telemetrySeq,'ACK_INVALID','Acknowledgement must be monotonic and not exceed emitted sequence');
  // Only contiguous prefixes can be acknowledged (strict sequence progression).
  run.telemetryAck=throughSequence;
  run.telemetryOutbox=run.telemetryOutbox.filter(x=>x.sequence>throughSequence);
  return {acknowledgedThrough:run.telemetryAck,pending:run.telemetryOutbox.length};
}
module.exports={initOutbox,stageEnvelope,commitEnvelope,readOutbox,ackOutbox};
