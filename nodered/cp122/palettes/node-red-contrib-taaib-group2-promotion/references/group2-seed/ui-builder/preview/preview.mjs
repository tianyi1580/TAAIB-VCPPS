import {mountEngineWorkspace} from '../taaib-engine/workspace.mjs';
const transport={async request(payload){const res=await fetch('/api',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});const body=await res.json();if(!body.ok){const e=new Error(body.error.message);e.code=body.error.code;throw e;}return body.result;}};
const ui=mountEngineWorkspace(document.getElementById('engine-mount'),{transport,scope:{tenantId:'demo-tenant',vcppsId:'grain-demo'},runId:'demo-run',onOpenExistingTab:name=>alert('Existing tab remains managed by Smart Manufacturing host: '+name)});
window.addEventListener('beforeunload',()=>ui.destroy());
