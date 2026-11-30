'use strict';
const { Engine,FileCheckpointStore } = require('../src');
const { EngineError } = require('../src/util');
const { UiProjection } = require('../src/cp05-ui-projection');
const { performance } = require('node:perf_hooks');
const {publishTelemetryBatch}=require('../integration/publish-telemetry-batch');
const UI_ALLOWED=new Set(['health','uiQuery','uiValidateCurrent','inspect','activate','createRun','start','pause','resume','stop','step','snapshot','replay','checkpoint']);
module.exports = function(RED) {
  function TaaibExecutionEngineNode(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    const enabled = config.enabled === true || config.enabled === 'true';
    // Only server-owned Node-RED settings can enable local recovery. The browser
    // has no file path control and disabled nodes create no checkpoint directory.
    const serverDirectory=RED.settings?.taaibEngineCheckpointDirectory;
    const checkpointStore=enabled&&typeof serverDirectory==='string'&&serverDirectory.length?
      new FileCheckpointStore({rootDir:serverDirectory}):null;
    const uiProjection = new UiProjection();
    const engine = new Engine({maxRuns:Math.max(1,Math.min(64,Number(config.maxRuns)||8)),checkpointStore});
    node.status({fill:enabled?'yellow':'grey',shape:'ring',text:enabled?'auth required':'disabled / zero impact'});
    node.on('input', async (msg, send, done) => {
      send = send || ((m)=>node.send(m));
      const request = msg && msg.payload;
      const correlationId = typeof msg?.correlationId === 'string' ? msg.correlationId.slice(0,128) : undefined;
      const replyBase={topic:'taaib.engine.reply', ...(correlationId?{correlationId}:{})};
      try {
        if(!enabled) throw new EngineError('ENGINE_DISABLED','Node is disabled; enable only after validation of host integration');
        // Crucial: the authorization hook must be configured on the Node-RED host and
        // must verify trusted server/session evidence, never browser-supplied role labels.
        const authorize = RED.settings && RED.settings.taaibEngineAuthorize;
        if(typeof authorize!=='function') throw new EngineError('AUTH_HOOK_MISSING','Trusted host authorization hook is required');
        const approved=await authorize({msg,nodeId:node.id,operation:request?.operation,context:request?{
          tenantId:request.tenantId,vcppsId:request.vcppsId,runId:request.runId
        }:null});
        if(approved!==true) throw new EngineError('AUTH_DENIED','Host authorization denied');
        // uiQuery is read-only, host-authorized and generated solely from this node's run scope.
        // For UI Builder traffic, require a trusted server-confirmed target *before* any execution.
        const isUi=msg.topic==='taaib.engine.ui.request';
        if(isUi&&!UI_ALLOWED.has(request?.operation))throw new EngineError('UI_OPERATION_DENIED','Operation reserved for trusted server-side Node-RED flows');
        let target=null;
        if(isUi){
          const route=RED.settings?.taaibEngineUiRoute;
          if(typeof route!=='function') throw new EngineError('UI_ROUTE_MISSING','Trusted UI session routing is not configured');
          target=await route({msg,nodeId:node.id,operation:request?.operation});
          if(!target||typeof target.clientId!=='string'||!(/^[A-Za-z0-9_-]{1,128}$/).test(target.clientId))
            throw new EngineError('UI_ROUTE_DENIED','No verified recipient session for UI request');
        }
        const startedAt=performance.now();
        const result=request?.operation==='uiQuery'?uiProjection.query(engine,request):
          request?.operation==='uiValidateCurrent'?await (async()=>{
            const resolver=RED.settings?.taaibEngineResolveConfiguration;
            if(typeof resolver!=='function')throw new EngineError('CONFIG_SOURCE_MISSING','Trusted current configuration resolver is required');
            const configuration=await resolver({msg,nodeId:node.id,tenantId:request.tenantId,vcppsId:request.vcppsId});
            // Never read browser-provided configuration as an authoritative engine configuration.
            return engine.execute({operation:'load',tenantId:request.tenantId,vcppsId:request.vcppsId,configuration});
          })():request?.operation==='telemetryPublish'?await (async()=>{
            const writeBatch=RED.settings?.taaibEngineWriteTelemetryBatch;
            if(typeof writeBatch!=='function')throw new EngineError('STORAGE_SOURCE_MISSING','Trusted durable telemetry writer is required');
            return publishTelemetryBatch({engine,scope:{tenantId:request.tenantId,vcppsId:request.vcppsId,runId:request.runId},
              writeBatch,limit:request.limit??100});
          })():engine.execute(request);
        const elapsed=performance.now()-startedAt;
        if(request?.operation!=='uiQuery'&&request?.operation!=='uiValidateCurrent')uiProjection.record(request,result,elapsed);
        const eventMessages=(Array.isArray(result?.events)?result.events:[]).map(event=>({topic:'taaib.engine.event',payload:event,context:{tenantId:request.tenantId,vcppsId:request.vcppsId,runId:request.runId}}));
        send([{...replyBase,...(target?{_uib:{clientId:target.clientId}}:{}),payload:{ok:true,operation:request.operation,result}},eventMessages.length?eventMessages:null]);
        node.status({fill:'green',shape:'dot',text:'isolated seed / active'});
        if(done)done();
      } catch(e) {
        const code=e instanceof EngineError?e.code:'ENGINE_INTERNAL';
        // Do not echo raw requests, credentials, or unexpected stack traces back to UI.
        const message=e instanceof EngineError?e.message:'Unexpected engine error; inspect trusted host logs';
        // Do NOT route a UI error without a verified target; that would broadcast to tenants.
        if(msg?.topic!=='taaib.engine.ui.request')
          send([{...replyBase,payload:{ok:false,error:{code,message}}},null]);
        else {
          const candidate=RED.settings?.taaibEngineUiRoute;
          let safeTarget=null;
          try{safeTarget=typeof candidate==='function'?await candidate({msg,nodeId:node.id,operation:request?.operation}):null;}catch(_){safeTarget=null;}
          if(safeTarget&&typeof safeTarget.clientId==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(safeTarget.clientId))
            send([{...replyBase,_uib:{clientId:safeTarget.clientId},payload:{ok:false,error:{code,message}}},null]);
        }
        node.status({fill:'red',shape:'ring',text:code.slice(0,48)});
        if(done)done();
      }
    });
  }
  RED.nodes.registerType('taaib-vcpps-execution-engine', TaaibExecutionEngineNode);
};
