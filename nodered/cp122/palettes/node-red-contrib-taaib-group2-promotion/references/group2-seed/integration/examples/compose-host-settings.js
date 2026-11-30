'use strict';
/**
 * Settings.js composition entry point. Marek supplies existing trust/data services;
 * this helper does NOT deploy/authenticate/create a second UIBUILDER instance.
 * Place the RETURNED hooks into the EXISTING Node-RED settings; don't expose them
 * as HTTP endpoints. This example contains no credentials or permissive defaults.
 */
const {createHostHooks}=require('../host-hooks');
const {createHostConfigurationResolver}=require('../host-config-resolver');
function composeHostSettings({verifyAuthenticatedSession,checkPermission,readScaffold,readSmartManufacturing,mappers,writeTelemetryBatch,checkpointDirectory}={}){
 const readCurrentConfiguration=createHostConfigurationResolver({readScaffold,readSmartManufacturing,mappers});
 const hooks=createHostHooks({verifyAuthenticatedSession,checkPermission,readCurrentConfiguration});
 if(typeof writeTelemetryBatch!=='function')throw Error('Host durable idempotent telemetry writer is required');
 return {
   ...hooks,
   taaibEngineWriteTelemetryBatch:writeTelemetryBatch,
   ...(checkpointDirectory?{taaibEngineCheckpointDirectory:checkpointDirectory}:{})
 };
}
module.exports={composeHostSettings};
