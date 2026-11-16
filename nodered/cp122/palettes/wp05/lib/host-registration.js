'use strict';
/** User-defined trusted host callbacks bind to existing Keycloak/Mongo/Node-RED.
 * No new IAM, no new DB, no production writer. Only registered profile aliases.
 */
const {createCalculatorClient}=require('../bridge/calculator_client');
const {createStore}=require('./wp05-inactive-store');
function registerWp05(settings,{collection,calculatorProfiles,sparkProfiles}={}){
 if(!settings||typeof settings!=='object')throw Error('WP05_SETTINGS_REQUIRED');
 const missing=[];
 for(const name of ['taaibWp05ResolveActor','taaibWp05TrustedUiTarget'])if(typeof settings[name]!=='function')missing.push(name);
 if(!collection||['findOne','findOneAndUpdate','insertOne'].some(x=>typeof collection[x]!=='function'))missing.push('approved existing inactive WP05 Mongo collection');
 if(!calculatorProfiles||typeof calculatorProfiles!=='object')missing.push('calculator profiles');
 if(!sparkProfiles||typeof sparkProfiles!=='object')missing.push('Spark profiles (may be empty)');
 if(missing.length)return {registered:false,missing,productionActivation:'STOP'};
 // Secrets must be binary and arrive from server settings, not browser.
 for(const p of Object.values(calculatorProfiles)){
  if(!p||!Buffer.isBuffer(p.secret)||p.secret.length<32||!p.endpoint||!p.allowedHostname)return {registered:false,missing:['approved calculator endpoint, allowlisted host and injected secret'],productionActivation:'STOP'};
 }
 settings.taaibWp05Runtime={resolveActor:settings.taaibWp05ResolveActor,
  resolveTarget:settings.taaibWp05TrustedUiTarget,
  store:createStore({collection}), profiles:{calculator:calculatorProfiles,spark:sparkProfiles},
  createClient:(profile,_scope)=>createCalculatorClient(profile)};
 return {registered:true,productionActivation:'STOP',profileAliases:{calculator:Object.keys(calculatorProfiles),spark:Object.keys(sparkProfiles)},productionWrites:0};
}
module.exports={registerWp05};
