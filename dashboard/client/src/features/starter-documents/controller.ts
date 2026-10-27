import type {AdminDocument, AdminDocumentApi, AdminDocumentCollection, MetadataUpdate, Publication, UserFacingError, Visibility} from './types';
import {toUserFacingError} from './types';
import {readyForActivation,readyForPublication,validateMetadata} from './validation';
export interface AdminPanelState {
  loading:boolean;error:UserFacingError|null;documents:AdminDocument[];
  capabilities:{canManage:boolean;canPublish:boolean};busyIds:ReadonlySet<string>;
}
type Listener=(state:AdminPanelState)=>void;
/** Headless, tested controller: no Vue dependencies, no reliance on host Pinia/router/auth. */
export class DocumentAdminController {
  private listeners=new Set<Listener>();
  private state:AdminPanelState={loading:false,error:null,documents:[],capabilities:{canManage:false,canPublish:false},busyIds:new Set()};
  private epoch=0;
  private disposed=false;
  private activeList:AbortController|null=null;
  constructor(private readonly api:AdminDocumentApi,public readonly useCaseId:string) {}
  subscribe(cb:Listener):()=>void {this.listeners.add(cb);cb(this.snapshot());return ()=>this.listeners.delete(cb);}
  snapshot():AdminPanelState {return {...this.state,documents:[...this.state.documents],busyIds:new Set(this.state.busyIds)};}
  private emit(){if(this.disposed)return;const snapshot=this.snapshot();for(const fn of this.listeners)fn(snapshot);}
  private update(patch:Partial<AdminPanelState>){this.state={...this.state,...patch};this.emit();}
  dispose(){this.disposed=true;this.epoch++;this.activeList?.abort();this.listeners.clear();}
  async refresh():Promise<boolean> {
    if(this.disposed)return false;
    const token=++this.epoch;
    this.activeList?.abort();
    const request=new AbortController();this.activeList=request;
    this.update({loading:true,error:null});
    try {
      const response:AdminDocumentCollection=await this.api.list(this.useCaseId,request.signal);
      if(this.disposed||token!==this.epoch)return false;
      if(!response||!Array.isArray(response.documents)||!response.capabilities?.canManage)throw new Error('Invalid host list response');
      this.update({documents:[...response.documents].sort((a,b)=>a.sortOrder-b.sortOrder),capabilities:response.capabilities,loading:false});
      return true;
    }catch(e){
      if(this.disposed||token!==this.epoch)return false;
      if((e as Error)?.name==='AbortError'){this.update({loading:false});return false;}
      this.update({loading:false,error:toUserFacingError(e)});return false;
    }finally{if(this.activeList===request)this.activeList=null;}
  }
  private doc(id:string):AdminDocument {
    const d=this.state.documents.find(doc=>doc.id===id);
    if(!d)throw new Error('Document unavailable; refresh to retry');
    return d;
  }
  private async mutate(id:string,run:()=>Promise<AdminDocument>):Promise<boolean> {
    if(this.disposed)return false;
    if(this.state.busyIds.has(id))return false;
    const busy=new Set(this.state.busyIds);busy.add(id);this.update({busyIds:busy,error:null});
    try {
      const result=await run();
      if(this.disposed)return false;
      // Do not let stale in-flight GET responses overwrite this mutation.
      this.epoch++;this.activeList?.abort();
      this.update({loading:false,documents:this.state.documents.map(d=>d.id===id?{...d,...result,revisions:d.revisions}:d)});
      return true;
    }catch(e){if(!this.disposed)this.update({error:toUserFacingError(e)});return false;}
    finally{if(!this.disposed){const next=new Set(this.state.busyIds);next.delete(id);this.update({busyIds:next});}}
  }
  async save(id:string,form:{title:string;description:string;category:string;sortOrder:number;visibility:Visibility}):Promise<boolean> {
    try {
      const doc=this.doc(id);
      if(form.visibility!==doc.visibility&&!this.state.capabilities.canPublish)throw {status:403};
      const metadata=validateMetadata(form);
      const input:MetadataUpdate={...metadata,visibility:form.visibility,expectedUpdatedAt:doc.updatedAt};
      return await this.mutate(id,()=>this.api.update(this.useCaseId,id,input));
    }catch(e){this.update({error:toUserFacingError(e)});return false;}
  }
  async publication(id:string,target:Publication):Promise<boolean> {
    try {
      if(!this.state.capabilities.canPublish)throw {status:403};
      const d=this.doc(id);
      if(target==='published'&&!readyForPublication(d))throw new Error('Document needs an active, ready, clean PDF before publishing');
      return this.mutate(id,()=>this.api.publish(this.useCaseId,id,target,d.updatedAt));
    }catch(e){this.update({error:toUserFacingError(e)});return false;}
  }
  async activate(id:string,revisionId:string):Promise<boolean> {
    try {
      const doc=this.doc(id);
      const rev=doc.revisions.find(r=>r.id===revisionId);
      if(!rev||!readyForActivation(rev))throw new Error('Revision has not passed processing checks');
      const ok=await this.mutate(id,()=>this.api.activate(this.useCaseId,id,revisionId,doc.activeRevisionId,doc.updatedAt));
      // Activation modifies revision status, so re-read server-authoritative revision list.
      if(ok)await this.refresh();
      return ok;
    }catch(e){this.update({error:toUserFacingError(e)});return false;}
  }
}
