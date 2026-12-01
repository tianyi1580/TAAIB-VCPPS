// HOST INTEGRATION EXAMPLE ONLY — no automatic DOM mutation and no redesign.
// Call this from the handler that creates the EXISTING Smart Manufacturing tabs.
// `registerExistingTab` is Marek's actual current UI Builder tab registration callback.
import {mountEngineWorkspace} from './workspace.mjs';
export function registerAdditiveExecutionEngineTab({registerExistingTab,uibuilder,getTrustedScope,openExistingTab}) {
  if(typeof registerExistingTab!=='function'||typeof getTrustedScope!=='function') throw Error('Host integration callbacks required');
  registerExistingTab({
    id:'execution-engine',label:'Execution Engine',after:'review-and-edit',
    mount(container){return mountEngineWorkspace(container,{
      uibuilder,scope:getTrustedScope(),onOpenExistingTab:openExistingTab
    });},
    unmount(instance){instance?.destroy();}
  });
}
