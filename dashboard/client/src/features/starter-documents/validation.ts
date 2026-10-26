import type {MetadataInput, NewUpload, UploadMime, AdminRevision, AdminDocument} from './types';
export const MAX_UPLOAD_BYTES=50*1024*1024;
export const MIME_BY_EXTENSION:Readonly<Record<string,UploadMime>>=Object.freeze({
  '.pdf':'application/pdf',
  '.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
});
export class AdminInputError extends Error {
  constructor(public readonly code:string,message:string){super(message);this.name='AdminInputError';}
}
export function declareFile(file:Pick<File,'name'|'size'|'type'>):NewUpload {
  const filename=file.name.normalize('NFC').trim();
  if(filename.length<1||filename.length>220||/[\\/\0-\x1f\x7f]/.test(filename)||filename.startsWith('.')||filename.includes('..')||filename.endsWith('.')) {
    throw new AdminInputError('INVALID_FILENAME','Use a simple filename without path segments or control characters.');
  }
  const ext=filename.slice(filename.lastIndexOf('.')).toLowerCase();
  const mime=MIME_BY_EXTENSION[ext];
  if(!mime) throw new AdminInputError('UNSUPPORTED_TYPE','Only PDF, DOCX and XLSX are accepted. Legacy DOC/XLS are not supported.');
  if(!Number.isSafeInteger(file.size)||file.size<=0||file.size>MAX_UPLOAD_BYTES) {
    throw new AdminInputError('INVALID_SIZE','Select a nonempty document no larger than 50 MiB.');
  }
  // Browsers frequently omit Office MIME; undefined/empty is permissible. Conflicting claims are rejected.
  if(file.type && file.type.toLowerCase()!==mime && file.type!=='application/octet-stream') {
    throw new AdminInputError('MIME_MISMATCH','The selected file type does not match its extension.');
  }
  return {filename,sizeBytes:file.size,mime};
}
export function validateMetadata(input:MetadataInput):MetadataInput {
  const trim=(s:string,max:number,label:string)=>{
    if(typeof s!=='string'||s.normalize('NFC').trim().length>max) throw new AdminInputError('INVALID_METADATA',`${label} is too long.`);
    return s.normalize('NFC').trim();
  };
  const title=trim(input.title,180,'Title');
  if(!title) throw new AdminInputError('INVALID_METADATA','Document title is required.');
  const description=trim(input.description,2000,'Description');
  const category=trim(input.category,80,'Category');
  if(!Number.isInteger(input.sortOrder)||input.sortOrder<0||input.sortOrder>100000) throw new AdminInputError('INVALID_METADATA','Order must be from 0 to 100000.');
  return {title,description,category,sortOrder:input.sortOrder};
}
export function readyForActivation(revision:AdminRevision):boolean {
  return revision.status==='staged'&&revision.scanStatus==='clean'&&revision.previewStatus==='ready'&&revision.readyForActivation;
}
export function readyForPublication(doc:AdminDocument):boolean {
  const active=doc.revisions.find(r=>r.id===doc.activeRevisionId);
  return !!active && active.status==='active'&&active.scanStatus==='clean'&&active.previewStatus==='ready';
}
export function byteLabel(n:number):string {return n<1024?`${n} B`:n<1048576?`${(n/1024).toFixed(1)} KiB`:`${(n/1048576).toFixed(1)} MiB`;}
export function processingLabel(r:AdminRevision):string {
  if(r.scanStatus==='infected')return 'Rejected: malware detected';
  if(r.scanStatus==='error')return 'Processing failed: security check';
  if(r.previewStatus==='failed')return 'Preview generation failed';
  if(r.previewStatus==='ready'&&r.scanStatus==='clean')return r.status==='active'?'Live revision':'Ready to activate';
  if(r.previewStatus==='processing'||r.scanStatus==='clean')return 'Generating safe PDF preview';
  return 'Queued for security inspection';
}
