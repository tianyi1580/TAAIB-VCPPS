'use strict';
// Type-preserving BP / AMBP catalog mapping; descriptive formula text is metadata,
// never parsed as a validated stochastic distribution without explicit typed parameters.
function t(x){return String(x==null?'':x).trim();}
const finite=(x)=>typeof x==='number'&&Number.isFinite(x);
function diag(level,code,r,message){return {severity:level,code,sheet:r.provenance.worksheet,row:r.provenance.row,message};}
function profileCatalog(draft){
 if(!draft||draft.status!=='staged-only')throw Object.assign(new Error('Staged draft required'),{code:'INVALID_DRAFT'});
 const diagnostics=[],sensors=[],actuators=[],machines=[];
 for(const r of draft.worksheets.Sensor_BP_Bindings||[]){
   const f=r.fields;
   const thresholds={normalLow:f.Normal_Range_Low,normalHigh:f.Normal_Range_High,alarmLow:f.Alarm_Low,alarmHigh:f.Alarm_High,criticalLow:f.Trip_or_Critical_Low,criticalHigh:f.Trip_or_Critical_High};
   const lo=thresholds.normalLow,hi=thresholds.normalHigh;
   const categorical=(typeof lo==='string'&&lo.trim()!==''&&typeof hi==='string'&&hi.trim()!==''&&!finite(lo)&&!finite(hi));
   if(categorical)diagnostics.push(diag('review','CATEGORICAL_SENSOR_BANDS',r,'Categorical NORMAL/ABNORMAL bands preserved; requires declared enum semantics before executable comparison'));
   for(const [k,v]of Object.entries(thresholds))if(v!==''&&v!==null&&!finite(v) && !(categorical&&['normalLow','normalHigh'].includes(k)))diagnostics.push(diag('error','SENSOR_THRESHOLD_NONNUMERIC',r,`${k} must be numeric or explicitly mapped enum`));
   for(const [lo,hi]of [['normalLow','normalHigh'],['alarmLow','alarmHigh'],['criticalLow','criticalHigh']])if(finite(thresholds[lo])&&finite(thresholds[hi])&&thresholds[lo]>thresholds[hi])diagnostics.push(diag('error','THRESHOLD_REVERSED',r,`${lo} exceeds ${hi}`));
   if(!Number.isInteger(f.Sampling_Interval_ms)||f.Sampling_Interval_ms<=0)diagnostics.push(diag('error','SAMPLING_INVALID',r,'Sampling_Interval_ms must be a positive integer'));
   sensors.push({id:t(f.Full_Sensor_Tag),machineId:t(f.Machine_ID),processAreaId:t(f.Process_Area_ID),plcId:t(f.PLC_ID),bpCode:t(f.Sensor_BP_Code),type:t(f.Data_Type),unit:t(f.Engineering_UOM),samplingMs:f.Sampling_Interval_ms,thresholdMode:categorical?'categorical':'numeric',thresholds,distributions:{expression:t(f.BP_Distribution),normalModel:t(f.BP_Normal_Model),noise:t(f.BP_Noise_Model),drift:t(f.BP_Drift_Model),faultInjection:t(f.BP_Fault_Injection_Model)},executionStatus:'profile-model-review-required',provenance:r.provenance});
 }
 for(const r of draft.worksheets.Actuator_BP_Bindings||[]){
   const f=r.fields,low=f.Start_Value,high=f.End_Value;
   const eventCommand=t(f.Command_UOM).toLowerCase()==='event' && finite(low) && /^TRIGGER$/i.test(t(high));
   const categorical=(typeof low==='string'&&low.trim()!==''&&typeof high==='string'&&high.trim()!==''&&!finite(low)&&!finite(high));
   if(eventCommand)diagnostics.push(diag('review','ADVISORY_EVENT_ACTUATOR',r,'Event trigger preserved; advisory event contract and human approval required before execution'));
   if(categorical)diagnostics.push(diag('review','CATEGORICAL_ACTUATOR_COMMAND',r,'Symbolic actuator states preserved; engineer must bind explicit enum/boolean/analog mapping before execution'));
   if(!categorical && !eventCommand && ((low!==''&&!finite(low))||(high!==''&&!finite(high))||(finite(low)&&finite(high)&&low>high)))diagnostics.push(diag('error','ACTUATOR_RANGE_INVALID',r,'Actuator start/end numeric bounds invalid'));
   const unit=t(f.Command_UOM),typ=eventCommand?'advisory-event':unit.includes('%')?'percentage':(/\b(open|closed|start|stop|on|off)\b/i.test(t(f.Normal_State))?'binary':'unclassified');
   actuators.push({id:t(f.Full_Actuator_Tag),machineId:t(f.Machine_ID),processAreaId:t(f.Process_Area_ID),plcId:t(f.PLC_ID),bpCode:t(f.Actuator_BP_Code),commandUnit:unit,commandTypeHint:typ,rangeMode:eventCommand?'advisory-event':categorical?'categorical':'numeric',range:{start:low,end:high},latencyMs:f.Command_Latency_ms,failSafe:t(f.Fail_Safe_State),feedbackSensorId:t(f.Feedback_Sensor_Tag),rampDescription:t(f.Ramp_Rate_or_Response_Profile),bpModel:t(f.Actuator_BP_Model),executionStatus:'typed-command-policy-review-required',provenance:r.provenance});
   if(!Number.isInteger(f.Command_Latency_ms)||f.Command_Latency_ms<0)diagnostics.push(diag('error','ACTUATOR_LATENCY_INVALID',r,'Command_Latency_ms must be nonnegative integer'));
 }
 for(const r of draft.worksheets.Machine_AMBP_Profiles||[]){
   const f=r.fields;
   if(!finite(f.Nominal_Capacity)||f.Nominal_Capacity<0)diagnostics.push(diag('error','AMBP_CAPACITY_INVALID',r,'Nominal_Capacity must be finite nonnegative number'));
   machines.push({machineId:t(f.Machine_ID),ambpCode:t(f.AMBP_Code),plcId:t(f.PLC_ID),processAreaId:t(f.Process_Area_ID),nominalCapacity:f.Nominal_Capacity,capacityUnit:t(f.Capacity_UOM),reliabilityDescription:t(f.Reliability_Distribution),degradationDescription:t(f.Degradation_Model),maintenanceDescription:t(f.Maintenance_Event_Model),rampDescription:t(f.Ramp_or_Start_Profile),parallelGroupId:t(f.Parallel_Group_ID),relatedSKUs:t(f.Related_SKUs).split('|').filter(Boolean),executionStatus:'calibration-required',provenance:r.provenance});
 }
 return {schemaVersion:'taaib.addendum2.profile-catalog/1',status:'catalog-only',sensors,actuators,machines,diagnostics,summary:{sensors:sensors.length,actuators:actuators.length,machines:machines.length,errors:diagnostics.filter(d=>d.severity==='error').length}};
}
module.exports={profileCatalog};
