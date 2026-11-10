"""Private calculator-only durable work queue. Does not connect to production Mongo/AAS/Timescale."""
import json,sqlite3,time,uuid,os
from contextlib import contextmanager
from pathlib import Path
from taaib_industrial_kernel.contracts import digest, require, IndustrialError

class JobStore:
    def __init__(self,path):
        self.path=str(Path(path).resolve());Path(self.path).parent.mkdir(parents=True,exist_ok=True)
        self._last_prune=0
        with self.connect() as con:
            con.executescript('''
            CREATE TABLE IF NOT EXISTS nonces(nonce TEXT PRIMARY KEY, ts INTEGER NOT NULL);
            CREATE INDEX IF NOT EXISTS nonce_expiry ON nonces(ts);
            CREATE TABLE IF NOT EXISTS jobs(
                job_id TEXT PRIMARY KEY,tenant TEXT NOT NULL,vcpps TEXT NOT NULL,
                idempotency TEXT NOT NULL,kind TEXT NOT NULL,payload TEXT NOT NULL,
                payload_hash TEXT NOT NULL,status TEXT NOT NULL,result TEXT,error TEXT,
                attempts INTEGER NOT NULL DEFAULT 0,created REAL NOT NULL,updated REAL NOT NULL,
                deadline_seconds INTEGER NOT NULL DEFAULT 30,
                UNIQUE(tenant,vcpps,idempotency));
            CREATE INDEX IF NOT EXISTS jobs_sched ON jobs(status,tenant,created);
            CREATE TABLE IF NOT EXISTS fairness(tenant TEXT PRIMARY KEY,last_selected REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS scenario_steps(
              job_id TEXT NOT NULL,unit_key TEXT NOT NULL,result TEXT NOT NULL,
              result_hash TEXT NOT NULL,created REAL NOT NULL,
              PRIMARY KEY(job_id,unit_key),FOREIGN KEY(job_id) REFERENCES jobs(job_id));
            ''')
            # A process crash cannot turn an unfinished Python-only job into a success.
            con.execute("UPDATE jobs SET status='QUEUED',updated=? WHERE status='RUNNING' AND attempts<2",(time.time(),))
            con.execute("UPDATE jobs SET status='FAILED',error='RESTART_RETRY_LIMIT',payload='{}',updated=? WHERE status='RUNNING' AND attempts>=2",(time.time(),))
            con.execute("UPDATE jobs SET status='CANCELLED',payload='{}',updated=? WHERE status='CANCEL_REQUESTED'",(time.time(),))
        # SQLite is a private, bounded in-flight job queue, not an alternate
        # historian. Do not make the queue DB world-readable.
        self.prune_terminal_checkpoints(days=30)
        if os.name=='posix':os.chmod(self.path,0o600)
    @contextmanager
    def connect(self):
        con=sqlite3.connect(self.path,timeout=5, isolation_level='IMMEDIATE')
        try:
            con.row_factory=sqlite3.Row
            con.execute('PRAGMA journal_mode=WAL');con.execute('PRAGMA busy_timeout=5000')
            with con: yield con
        finally: con.close()
    def record_nonce(self,nonce,ts):
        with self.connect() as con:
            if time.time()-self._last_prune>=60:
                con.execute('DELETE FROM nonces WHERE ts<?',(int(time.time())-180,))
                self._last_prune=time.time()
            try:con.execute('INSERT INTO nonces(nonce,ts) VALUES(?,?)',(nonce,ts))
            except sqlite3.IntegrityError:raise IndustrialError('SIGNATURE_REPLAY','Request replay rejected') from None
    def enqueue(self,tenant,vcpps,idempotency,kind,payload,deadline=30,max_per_scope=100):
        payload_hash=digest(payload); now=time.time()
        with self.connect() as con:
            old=con.execute('SELECT * FROM jobs WHERE tenant=? AND vcpps=? AND idempotency=?',(tenant,vcpps,idempotency)).fetchone()
            if old:
                require(old['payload_hash']==payload_hash and old['kind']==kind,'IDEMPOTENCY_CONFLICT','Idempotency key already used for different payload')
                return dict(old)
            count=con.execute("SELECT COUNT(*) FROM jobs WHERE tenant=? AND vcpps=? AND status IN ('QUEUED','RUNNING','CANCEL_REQUESTED')",(tenant,vcpps)).fetchone()[0]
            require(count<max_per_scope,'JOB_QUOTA','Too many pending jobs in tenant/vCPPS scope')
            jobid=str(uuid.uuid4())
            con.execute('INSERT INTO jobs(job_id,tenant,vcpps,idempotency,kind,payload,payload_hash,status,created,updated,deadline_seconds) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
                        (jobid,tenant,vcpps,idempotency,kind,json.dumps(payload),payload_hash,'QUEUED',now,now,deadline))
            return dict(con.execute('SELECT * FROM jobs WHERE job_id=?',(jobid,)).fetchone())
    def get(self,jobid,tenant,vcpps):
        with self.connect() as con:
            row=con.execute('SELECT * FROM jobs WHERE job_id=? AND tenant=? AND vcpps=?',(jobid,tenant,vcpps)).fetchone()
        require(row is not None,'JOB_NOT_FOUND','No job in authorized scope')
        return dict(row)
    def cancel(self,jobid,tenant,vcpps):
        with self.connect() as con:
            row=con.execute('SELECT * FROM jobs WHERE job_id=? AND tenant=? AND vcpps=?',(jobid,tenant,vcpps)).fetchone()
            require(row is not None,'JOB_NOT_FOUND','No job in authorized scope')
            if row['status']=='QUEUED':new='CANCELLED'
            elif row['status']=='RUNNING':new='CANCEL_REQUESTED'
            else:new=row['status']
            # Cancelled queued observations must not remain as a telemetry copy.
            if new=='CANCELLED':
                con.execute('UPDATE jobs SET status=?,payload=?,updated=? WHERE job_id=?',(new,'{}',time.time(),jobid))
            else:con.execute('UPDATE jobs SET status=?,updated=? WHERE job_id=?',(new,time.time(),jobid))
            return new
    def claim_next(self):
        with self.connect() as con:
            row=con.execute('''SELECT j.* FROM jobs j
                LEFT JOIN fairness f ON f.tenant=j.tenant
                WHERE j.status='QUEUED' AND NOT EXISTS(
                  SELECT 1 FROM jobs r WHERE r.tenant=j.tenant AND r.status IN ('RUNNING','CANCEL_REQUESTED'))
                ORDER BY COALESCE(f.last_selected,0),j.created,j.job_id LIMIT 1''').fetchone()
            if row is None:return None
            now=time.time()
            con.execute("UPDATE jobs SET status='RUNNING',attempts=attempts+1,updated=? WHERE job_id=? AND status='QUEUED'",(now,row['job_id']))
            con.execute('INSERT INTO fairness(tenant,last_selected) VALUES(?,?) ON CONFLICT(tenant) DO UPDATE SET last_selected=excluded.last_selected',(row['tenant'],now))
            return dict(con.execute('SELECT * FROM jobs WHERE job_id=?',(row['job_id'],)).fetchone())
    def finish(self,jobid,result=None,error=None):
        with self.connect() as con:
            row=con.execute('SELECT status FROM jobs WHERE job_id=?',(jobid,)).fetchone()
            if row is None:return
            if row['status']=='CANCEL_REQUESTED': status='CANCELLED';result=None;error='CANCELLED_AFTER_START'
            elif row['status']!='RUNNING':return
            else:status='FAILED' if error else 'COMPLETED'
            # Scrub raw source-window observations once a job reaches terminal
            # state; retain only bounded versioned result evidence and hashes.
            con.execute('UPDATE jobs SET status=?,payload=?,result=?,error=?,updated=? WHERE job_id=?',
                      (status,'{}',json.dumps(result) if result is not None else None,str(error)[:200] if error else None,time.time(),jobid))
    def count(self,tenant=None,vcpps=None):
        with self.connect() as con:
            if tenant is None: return dict(con.execute("SELECT status,COUNT(*) n FROM jobs GROUP BY status").fetchall())
            return dict(con.execute("SELECT status,COUNT(*) n FROM jobs WHERE tenant=? AND vcpps=? GROUP BY status",(tenant,vcpps)).fetchall())

    def checkpoint(self,jobid,unit_key,result):
        """Atomic per-trial durable result; never store raw plant snapshots here."""
        require(isinstance(unit_key,str) and len(unit_key)<=140,'CHECKPOINT_KEY','Bounded trial key')
        body=json.dumps(result,allow_nan=False,separators=(',',':'))
        require(len(body.encode())<=1024*1024,'CHECKPOINT_SIZE','Trial result exceeds evidence limit')
        h=digest(result)
        with self.connect() as con:
            j=con.execute('SELECT status FROM jobs WHERE job_id=?',(jobid,)).fetchone()
            require(j is not None and j['status']=='RUNNING','CHECKPOINT_STATE','Only running scenario jobs may checkpoint')
            old=con.execute('SELECT result_hash FROM scenario_steps WHERE job_id=? AND unit_key=?',(jobid,unit_key)).fetchone()
            if old:
                require(old['result_hash']==h,'CHECKPOINT_DIVERGENCE','Retry output differs from durable checkpoint')
            else:con.execute('INSERT INTO scenario_steps(job_id,unit_key,result,result_hash,created) VALUES(?,?,?,?,?)',(jobid,unit_key,body,h,time.time()))
    def checkpoints(self,jobid,tenant,vcpps,include_results=False):
        with self.connect() as con:
            j=con.execute('SELECT 1 FROM jobs WHERE job_id=? AND tenant=? AND vcpps=?',(jobid,tenant,vcpps)).fetchone()
            require(j is not None,'JOB_NOT_FOUND','No job in authorized scope')
            rows=con.execute('SELECT unit_key,result_hash,result FROM scenario_steps WHERE job_id=? ORDER BY unit_key',(jobid,)).fetchall()
        return ([{'unitKey':r['unit_key'],'sha256':r['result_hash'],**({'result':json.loads(r['result'])} if include_results else {})} for r in rows])
    def state(self,jobid):
        with self.connect() as con:
            row=con.execute('SELECT status FROM jobs WHERE job_id=?',(jobid,)).fetchone()
        return row['status'] if row else None

    def prune_terminal_checkpoints(self,days=30):
        """Bound long-term storage while preserving final comparison records.
        Never delete checkpoints needed for in-progress recovery.
        """
        require(type(days) is int and 1<=days<=365,'RETENTION_POLICY','Bounded retention days required')
        with self.connect() as con:
            con.execute("""DELETE FROM scenario_steps WHERE job_id IN (
              SELECT job_id FROM jobs WHERE status IN ('COMPLETED','FAILED','CANCELLED')
              AND updated<?)""",(time.time()-days*86400,))
