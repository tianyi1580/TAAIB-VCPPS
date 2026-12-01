'use strict';
// Optional host-controlled atomic local recovery store, not a replacement for
// TAAIB's existing MongoDB/Timescale operational storage. Never use user-supplied paths.
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
const {assert,digest,plain,EngineError}=require('./util');
class FileCheckpointStore{
  constructor({rootDir,maxBytes=8*1024*1024}={}){
    assert(typeof rootDir==='string'&&path.isAbsolute(rootDir),'STORE_PATH','Trusted absolute server-side checkpoint directory required');
    assert(Number.isSafeInteger(maxBytes)&&maxBytes>=4096&&maxBytes<=64*1024*1024,'STORE_LIMIT','Invalid checkpoint size bound');
    this.root=path.resolve(rootDir);this.maxBytes=maxBytes;
    fs.mkdirSync(this.root,{recursive:true,mode:0o700});
    const real=fs.realpathSync(this.root);assert(real===this.root,'STORE_PATH','Checkpoint root must resolve without symlinks');
    assert(fs.statSync(this.root).isDirectory(),'STORE_PATH','Checkpoint root must be a directory');
  }
  filename(ids){const key=JSON.stringify(ids);
    return path.join(this.root,crypto.createHash('sha256').update(key).digest('hex')+'.taaib-checkpoint.json');}
  save(ids,payload){
    const envelope={format:'taaib.engine.checkpoint/1',payload,digest:digest(payload)};
    const bytes=Buffer.from(JSON.stringify(envelope));
    assert(bytes.length<=this.maxBytes,'STORE_SIZE','Checkpoint exceeds configured limit');
    const filename=this.filename(ids), tmp=filename+'.tmp-'+process.pid+'-'+crypto.randomBytes(8).toString('hex');
    let fd;
    try{
      fd=fs.openSync(tmp,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL,0o600);
      fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;
      fs.renameSync(tmp,filename);
      try{const dirFd=fs.openSync(this.root,fs.constants.O_RDONLY);fs.fsyncSync(dirFd);fs.closeSync(dirFd);}catch(_){/* platform may prohibit directory fsync */}
    }finally{if(fd!==undefined)fs.closeSync(fd);if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
    return {digest:envelope.digest,bytes:bytes.length,storage:'host-local-atomic-file',format:envelope.format};
  }
  load(ids){
    const f=this.filename(ids);
    assert(fs.existsSync(f),'CHECKPOINT_MISSING','No saved checkpoint exists for this scoped run');
    const st=fs.lstatSync(f);
    assert(st.isFile()&&!st.isSymbolicLink()&&st.size<=this.maxBytes,'STORE_SIZE','Checkpoint file invalid or above bounded size');
    let env;
    try{env=JSON.parse(fs.readFileSync(f,'utf8'));}catch(_){throw new EngineError('CHECKPOINT_CORRUPT','Unreadable checkpoint');}
    assert(plain(env)&&env.format==='taaib.engine.checkpoint/1'&&plain(env.payload)&&typeof env.digest==='string','CHECKPOINT_CORRUPT','Checkpoint envelope invalid');
    assert(digest(env.payload)===env.digest,'CHECKPOINT_CORRUPT','Checkpoint digest mismatch');
    return structuredClone(env.payload);
  }
}
module.exports={FileCheckpointStore};
