'use strict';
/** A bounded administrative probe. On timeout, fail closed and signal abort.
 * A host adapter must propagate `signal` into its underlying client. */
async function withDeadline(run,ms=5000,code='HOST_PROBE_TIMEOUT'){
 if(typeof run!=='function'||!Number.isInteger(ms)||ms<1||ms>30000)throw Error('DEADLINE_CONFIG');
 const controller=new AbortController();let timer;
 const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();const e=new Error(code);e.code=code;reject(e);},ms);});
 try{return await Promise.race([Promise.resolve().then(()=>run(controller.signal)),timeout]);}
 finally{clearTimeout(timer);}
}
module.exports={withDeadline};
