// CP06 read-only tap Function. ONE new node connected as an additional recipient
// on OUTPUT 1 of the EXISTING 'Handle PLC Logic Cyclically' subflow.
// Never forward original msg, never write ctx/state or plant control outputs.
if (!msg || !msg.payload || typeof msg.payload !== 'object') return null;
return {topic:'taaib.engine.host.snapshot',payload:msg.payload,
  ctx:{tenantId:msg.ctx?.tenantId||null,vcppsId:msg.ctx?.vcppsId||null},
  _taaibReadOnlyTap:true};
