import type {AdminDocumentApi, MetadataInput, NewUpload, UploadedRevision} from './types';
import {declareFile} from './validation';
import {toUserFacingError} from './types';
export type QueuePhase='queued'|'creating'|'uploading'|'processing'|'failed'|'cancelled'|'needs-review';
export interface UploadTask {
  id:string;name:string;sizeBytes:number;mode:'new'|'replacement';phase:QueuePhase;progress:number;
  error:string|null;documentId:string|null;revisionId:string|null;
}
type InternalTask={view:UploadTask;file:File;decl:NewUpload;abort:AbortController|null};
type Listener=(tasks:UploadTask[])=>void;
/** Sequential queue prevents upload bursts; exact bytes and authorization are rechecked by CP03 backend. */
export class DocumentUploadQueue {
  private internal:InternalTask[]=[];
  private listeners=new Set<Listener>();
  private pumping=false;private disposed=false;private sequence=0;
  constructor(private readonly api:AdminDocumentApi,private readonly useCaseId:string,
    private readonly onStage:()=>Promise<unknown>,private readonly maxQueued=20) {}
  subscribe(cb:Listener):()=>void {this.listeners.add(cb);cb(this.snapshot());return ()=>this.listeners.delete(cb);}
  snapshot():UploadTask[] {return this.internal.map(x=>({...x.view}));}
  private emit(){if(!this.disposed){const items=this.snapshot();for(const fn of this.listeners)fn(items);}}
  enqueue(files:readonly File[]):{accepted:number;errors:string[]} {return this.add(files,null);}
  enqueueReplacement(documentId:string,file:File):{accepted:number;errors:string[]} {
    if(!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(documentId))return {accepted:0,errors:['Invalid document ID']};
    return this.add([file],documentId);
  }
  private add(files:readonly File[],replacementDocumentId:string|null):{accepted:number;errors:string[]} {
    const errors:string[]=[];let accepted=0;
    if(this.disposed)return {accepted:0,errors:['Upload queue closed']};
    for(const file of files) {
      if(this.internal.filter(t=>['queued','creating','uploading'].includes(t.view.phase)).length>=this.maxQueued){errors.push('Upload queue is full');break;}
      try {
        const decl=declareFile(file);
        const name=file.name;
        const id=`task-${++this.sequence}`;
        this.internal.push({view:{id,name,sizeBytes:file.size,mode:replacementDocumentId?'replacement':'new',phase:'queued',progress:0,error:null,documentId:replacementDocumentId,revisionId:null},file,decl,abort:null});
        accepted++;
      }catch(e){errors.push(`${file.name}: ${(e as Error).message}`);}
    }
    this.emit();void this.pump();return {accepted,errors};
  }
  cancel(id:string):void {
    const task=this.internal.find(x=>x.view.id===id);
    if(!task||!['queued','creating','uploading'].includes(task.view.phase))return;
    task.view.phase='cancelled';task.view.error='Cancelled. A document record may remain as a draft; refresh the library.';
    task.abort?.abort();this.emit();
  }
  /** Only retry when document was created and upload definitively failed; never duplicate uncertain create. */
  retry(id:string):boolean {
    const task=this.internal.find(x=>x.view.id===id);
    if(!task||task.view.phase!=='failed'||!task.view.documentId||this.disposed)return false;
    task.view.phase='queued';task.view.error=null;task.view.progress=0;this.emit();void this.pump();return true;
  }
  forget(id:string):void {
    const task=this.internal.find(x=>x.view.id===id);
    if(!task||['creating','uploading'].includes(task.view.phase))return;
    this.internal=this.internal.filter(x=>x!==task);this.emit();
  }
  dispose(){this.disposed=true;for(const task of this.internal)task.abort?.abort();this.listeners.clear();}
  private async pump():Promise<void> {
    if(this.pumping||this.disposed)return;
    this.pumping=true;
    try {
      while(!this.disposed) {
        const next=this.internal.find(x=>x.view.phase==='queued');
        if(!next)break;
        await this.run(next);
      }
    }finally{this.pumping=false;}
  }
  private async run(task:InternalTask):Promise<void> {
    const abort=new AbortController();task.abort=abort;
    try {
      if(!task.view.documentId) {
        task.view.phase='creating';this.emit();
        const base=task.view.name.replace(/\.[^.]+$/,'').replace(/[_-]+/g,' ').trim()||'Document';
        const meta:MetadataInput={title:base.slice(0,180),description:'',category:'General',sortOrder:0};
        let created;
        try {created=await this.api.create(this.useCaseId,meta);}
        catch(e){
          // A transport error after POST may indicate commit with lost ACK.
          task.view.phase='needs-review';task.view.error='Document creation was not confirmed. Refresh and check for a duplicate before trying again.';
          this.emit();return;
        }
        if(abort.signal.aborted||this.disposed)return;
        task.view.documentId=created.id;
      }
      task.view.phase='uploading';task.view.progress=0;this.emit();
      const receipt:UploadedRevision=await this.api.upload({useCaseId:this.useCaseId,
        documentId:task.view.documentId!,file:task.file,declaration:task.decl,signal:abort.signal,
        onProgress:p=>{if(task.view.phase==='uploading'){task.view.progress=p.percent;this.emit();}}});
      if(abort.signal.aborted||this.disposed)return;
      task.view.revisionId=receipt.revisionId;task.view.phase='processing';task.view.progress=100;
      this.emit();await this.onStage();
    }catch(e){
      if(abort.signal.aborted||this.disposed)return;
      const known=toUserFacingError(e);
      // Network errors after raw upload may mean stage committed: never re-upload without checking.
      task.view.phase= known.code==='HTTP_413' ? 'failed':'needs-review';
      task.view.error=known.message;this.emit();
    }finally{task.abort=null;}
  }
}
