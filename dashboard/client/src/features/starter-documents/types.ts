/** Admin-only, allowlisted DTOs. THESE ARE NOT public endpoint types. */
export type Publication='draft'|'published'|'archived';
export type Visibility='public'|'platform-authorized'|'admin-only';
export type UploadMime='application/pdf'|'application/vnd.openxmlformats-officedocument.wordprocessingml.document'|'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export type ScanStatus='pending'|'clean'|'infected'|'error';
export type PreviewStatus='pending'|'processing'|'ready'|'failed';
export type RevisionStatus='staged'|'active'|'retired';
export interface AdminRevision {
  id:string; attachmentId:string; ordinal:number; originalName:string;mime:UploadMime;
  sizeBytes:number;createdAt:string;status:RevisionStatus;scanStatus:ScanStatus;
  previewStatus:PreviewStatus;readyForActivation:boolean;
}
export interface AdminDocument {
  id:string;useCaseId:string;title:string;description:string;category:string;sortOrder:number;
  visibility:Visibility;publication:Publication;activeRevisionId:string|null;updatedAt:string;
  revisions:AdminRevision[];
}
export interface AdminDocumentCollection {
  documents:AdminDocument[];capabilities:{canManage:true;canPublish:boolean};
}
export type MetadataInput={title:string;description:string;category:string;sortOrder:number};
export type MetadataUpdate=MetadataInput&{expectedUpdatedAt:string;visibility:Visibility};
export type NewUpload={filename:string;sizeBytes:number;mime:UploadMime};
export interface UploadProgress {loaded:number;total:number;percent:number}
export interface UploadedRevision {revisionId:string;attachmentId:string;sizeBytes:number;sha256:string;processingState:'pending'}
export interface UploadRequest {
  useCaseId:string;documentId:string;file:File;declaration:NewUpload;
  signal:AbortSignal;onProgress:(progress:UploadProgress)=>void;
}
/** All protected admin API requests inherit actual host Keycloak session/CSRF/tenant checks.
 * Adapters must not serialize backend DocumentRevision or storage keys to the browser. */
export interface AdminDocumentApi {
  list(useCaseId:string,signal?:AbortSignal):Promise<AdminDocumentCollection>;
  create(useCaseId:string,metadata:MetadataInput):Promise<AdminDocument>;
  update(useCaseId:string,documentId:string,changes:MetadataUpdate):Promise<AdminDocument>;
  publish(useCaseId:string,documentId:string,target:Publication,expectedUpdatedAt:string):Promise<AdminDocument>;
  activate(useCaseId:string,documentId:string,revisionId:string,expectedActiveRevisionId:string|null,expectedUpdatedAt?:string):Promise<AdminDocument>;
  upload(request:UploadRequest):Promise<UploadedRevision>;
  /** Protected GET PDF endpoint; its server must check Keycloak+tenant per request. */
  protectedPreviewUrl(useCaseId:string,documentId:string,revisionId:string):string;
}
export interface UserFacingError {message:string; retryable:boolean; conflict:boolean; code:string}
export function toUserFacingError(error:unknown):UserFacingError {
  const value=error as {status?:number;code?:string;message?:string}|null;
  const status=value?.status;
  const code=typeof value?.code==='string'?value.code:'REQUEST_FAILED';
  if(status===401||status===403) return {message:'Your session or permission does not allow this action. Refresh or contact an administrator.',retryable:false,conflict:false,code};
  if(status===409||code.includes('CONFLICT')) return {message:'This document changed elsewhere. Refresh before trying again.',retryable:false,conflict:true,code};
  if(status===413) return {message:'The upload exceeds the server limit. Please select a smaller document.',retryable:false,conflict:false,code};
  if(status===429) return {message:'Too many requests. Please try again later.',retryable:true,conflict:false,code};
  if((error as Error)?.name==='AdminInputError') return {message:(error as Error).message,retryable:false,conflict:false,code};
  if((error as Error)?.name==='AbortError') return {message:'Upload cancelled.',retryable:true,conflict:false,code:'ABORTED'};
  return {message:'The action could not be completed. If an upload was interrupted, refresh to check for a staged revision before retrying.',retryable:true,conflict:false,code};
}
