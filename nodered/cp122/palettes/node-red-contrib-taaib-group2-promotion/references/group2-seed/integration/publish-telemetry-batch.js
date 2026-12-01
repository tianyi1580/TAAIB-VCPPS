'use strict';
// A transport-neutral host integration adapter. The caller must supply the authenticated
// engine boundary and a durable, idempotent writer backed by EXISTING TAAIB storage.
// No database credentials/SQL, writes or HTTP endpoints are embedded in this package.
const {assert,plain,digest}=require('../src/util');
async function publishTelemetryBatch({engine,scope,writeBatch,limit=100}={}){
  assert(engine&&typeof engine.execute==='function','PUBLISHER_INVALID','Engine boundary required');
  assert(plain(scope)&&typeof scope.tenantId==='string'&&typeof scope.vcppsId==='string'&&typeof scope.runId==='string',
    'PUBLISHER_SCOPE','Trusted tenant/vCPPS/run scope required');
  assert(typeof writeBatch==='function','PUBLISHER_INVALID','Durable writeBatch callback required');
  const pending=engine.execute({...scope,operation:'readTelemetry',limit});
  if(pending.records.length===0)return {published:0,pending:pending.pending,throughSequence:pending.acknowledgedThrough};
  const records=pending.records.map(r=>({...r,
    idempotencyKey:digest([scope.tenantId,scope.vcppsId,scope.runId,r.sequence])}));
  // A successful callback MUST guarantee all records in the batch are durably written.
  // On a failure or partial result no acknowledgement occurs; retry is at least once.
  const written=await writeBatch(records,{...scope,configHash:records[0].configHash});
  assert(written?.durablyCommitted===true&&written?.count===records.length,'PUBLISHER_NOT_COMMITTED',
    'Durable writer must confirm the complete batch; telemetry remains pending');
  const throughSequence=records.at(-1).sequence;
  const ack=engine.execute({...scope,operation:'ackTelemetry',throughSequence});
  return {published:records.length,pending:ack.pending,throughSequence:ack.acknowledgedThrough};
}
module.exports={publishTelemetryBatch};
