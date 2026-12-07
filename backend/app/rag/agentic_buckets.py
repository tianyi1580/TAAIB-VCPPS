"""
Module 1: AgenticBuckets (State & Memory Controller)

A "bucket" is the single source of truth for each GenAI interaction job.
Each bucket holds:
- tenant + user + role
- plant + line + process area + machine(s)
- time window
- SKU context
- current stage in the agentic workflow
- retrieved evidence (AAS refs, telemetry summaries, model outputs)
- candidate recommendations
- candidate logic template draft
- validation results
- audit trail pointers

Storage: MongoDB with tenant-scoped keys
TTL: Automatic expiration for stale sessions (default: 24 hours)
Concurrency: Thread-safe updates
"""

from typing import Optional, Dict, Any, List
from datetime import datetime, timedelta
from dataclasses import dataclass, asdict, field
import json
import uuid


@dataclass
class JobScope:
    """Defines the scope of a GenAI job."""
    tenant_id: str
    user_id: str
    role: str
    plant_id: str
    line_id: str
    process_area: str
    machine_ids: List[str]
    time_window_start: datetime
    time_window_end: datetime
    sku_context: Optional[str] = None
    constraints: Dict[str, Any] = field(default_factory=dict)


@dataclass
class Evidence:
    """Holds retrieved evidence (AAS, telemetry, model outputs, GRASP+RL)."""
    aas_references: Dict[str, Any] = field(default_factory=dict)
    telemetry_summary: Dict[str, Any] = field(default_factory=dict)
    model_outputs: Dict[str, Any] = field(default_factory=dict)
    grasp_rl_artifacts: Dict[str, Any] = field(default_factory=dict)
    maintenance_history: List[Dict] = field(default_factory=list)


@dataclass
class CandidateOutput:
    """Holds a candidate output (recommendation or logic template)."""
    output_type: str  # "explain", "recommend", "draft_logic"
    content: Dict[str, Any]
    generated_at: datetime = field(default_factory=datetime.utcnow)
    confidence: Optional[float] = None


@dataclass
class Job:
    """The core Job/Bucket object representing a single GenAI session."""
    job_id: str
    created_at: datetime
    last_updated_at: datetime
    scope: JobScope
    
    # Workflow progress
    current_stage: str  # "intake", "scope", "evidence_plan", "retrieve", "reason", "enforce", "output", "publish"
    stage_history: List[Dict[str, Any]] = field(default_factory=list)
    
    # Evidence & outputs
    evidence: Evidence = field(default_factory=Evidence)
    candidate_outputs: List[CandidateOutput] = field(default_factory=list)
    
    # Validation & audit
    validation_results: Dict[str, Any] = field(default_factory=dict)
    audit_trail: List[Dict[str, Any]] = field(default_factory=list)
    
    # TTL
    ttl_seconds: int = 86400  # 24 hours default
    
    def to_dict(self) -> Dict[str, Any]:
        """Convert job to dictionary for MongoDB storage."""
        data = asdict(self)
        # Convert datetime objects to ISO format strings
        data['created_at'] = self.created_at.isoformat()
        data['last_updated_at'] = self.last_updated_at.isoformat()
        data['scope']['time_window_start'] = self.scope.time_window_start.isoformat()
        data['scope']['time_window_end'] = self.scope.time_window_end.isoformat()
        
        for output in data.get('candidate_outputs', []):
            output['generated_at'] = output['generated_at'].isoformat()
        
        return data
    
    def update_stage(self, stage: str, metadata: Dict[str, Any] = None) -> None:
        """Update the current stage and record transition."""
        self.stage_history.append({
            'stage': self.current_stage,
            'timestamp': datetime.utcnow().isoformat(),
            'metadata': metadata or {}
        })
        self.current_stage = stage
        self.last_updated_at = datetime.utcnow()
    
    def add_evidence(self, evidence_type: str, data: Any) -> None:
        """Add evidence to the job."""
        if evidence_type == "aas":
            self.evidence.aas_references.update(data)
        elif evidence_type == "telemetry":
            self.evidence.telemetry_summary.update(data)
        elif evidence_type == "model":
            self.evidence.model_outputs.update(data)
        elif evidence_type == "grasp_rl":
            self.evidence.grasp_rl_artifacts.update(data)
        
        self.last_updated_at = datetime.utcnow()
    
    def add_candidate_output(self, output_type: str, content: Dict[str, Any], confidence: Optional[float] = None) -> None:
        """Add a candidate output."""
        candidate = CandidateOutput(
            output_type=output_type,
            content=content,
            confidence=confidence
        )
        self.candidate_outputs.append(candidate)
        self.last_updated_at = datetime.utcnow()
    
    def add_audit_entry(self, action: str, result: str, details: Dict[str, Any] = None) -> None:
        """Add an audit trail entry."""
        self.audit_trail.append({
            'timestamp': datetime.utcnow().isoformat(),
            'action': action,
            'result': result,
            'details': details or {}
        })
        self.last_updated_at = datetime.utcnow()
    
    def is_stale(self, stale_threshold_seconds: int = None) -> bool:
        """Check if job has exceeded TTL."""
        threshold = stale_threshold_seconds or self.ttl_seconds
        age = datetime.utcnow() - self.last_updated_at
        return age > timedelta(seconds=threshold)


class BucketStore:
    """Abstract interface for bucket storage (MongoDB-based in production)."""
    
    def retain_workbench(self, correlation_id, evidence, context=None):
        """Retain scoped handles through this store, without changing legacy job lifetime."""
        import os
        from datetime import timezone
        records = [
            {
                "evidence_id": item.evidence_id,
                "source": item.source.value,
                "source_record_id": item.source_record_id,
                "source_ref": item.source_ref,
                "doc_id": item.structured_data.get("doc_id"),
            }
            for item in evidence
        ]
        scopes = {(item.context.tenant_id, item.context.vcpps_id, item.context.run_id) for item in evidence}
        if context:
            scopes.add((context.tenant_id, context.vcpps_id, context.run_id))
        if len(scopes) > 1:
            raise ValueError("BUCKET_SCOPE_MISMATCH")
        if not scopes:
            return
        tenant, vcpps, run = next(iter(scopes))
        now = datetime.now(timezone.utc)
        with self._workbench_lock:
            uri = os.getenv("TAAIB_WORKBENCH_MONGO_URI")
            mongo_enabled = os.getenv("TAAIB_WORKBENCH_AUDIT_STORE", "memory") == "mongo"
            if mongo_enabled:
                database = os.getenv("TAAIB_WORKBENCH_MONGO_DATABASE", "plant_knowledge")
                if not uri or database.casefold() == "vcpps":
                    raise ValueError("Invalid workbench persistence configuration")
                if not hasattr(self, "_workbench_mongo"):
                    from pymongo import MongoClient
                    self._workbench_mongo = MongoClient(uri, tz_aware=True, serverSelectionTimeoutMS=5000)[database]["agentic_buckets"]
                from pymongo.errors import DuplicateKeyError
                try:
                    self._workbench_mongo.update_one(
                        {"correlation_id": correlation_id, "tenant_id": tenant, "vcpps_id": vcpps, "run_id": run},
                        {
                            "$set": {"evidence": records, "updated_at": now},
                            "$setOnInsert": {"_id": correlation_id, "created_at": now, "session_state": {}},
                        },
                        upsert=True,
                    )
                except DuplicateKeyError as exc:
                    raise ValueError("BUCKET_SCOPE_MISMATCH") from exc
            else:
                self._workbench_records = {
                    key: value
                    for key, value in self._workbench_records.items()
                    if now - value["created_at"] < timedelta(days=90)
                }
                old = self._workbench_records.get(correlation_id)
                if old and old["scope"] != (tenant, vcpps, run):
                    raise ValueError("BUCKET_SCOPE_MISMATCH")
                self._workbench_records[correlation_id] = {
                    "scope": (tenant, vcpps, run),
                    "evidence": records,
                    "created_at": old["created_at"] if old else now,
                    "updated_at": now,
                }

    def create_job(self, scope: JobScope) -> Job:
        """Create a new job."""
        raise NotImplementedError
    
    def get_job(self, job_id: str) -> Optional[Job]:
        """Retrieve a job by ID."""
        raise NotImplementedError
    
    def update_job(self, job: Job) -> None:
        """Update an existing job."""
        raise NotImplementedError
    
    def delete_job(self, job_id: str) -> None:
        """Delete a job."""
        raise NotImplementedError
    
    def cleanup_stale_jobs(self, threshold_seconds: int = None) -> int:
        """Delete jobs that exceed TTL. Returns count of deleted jobs."""
        raise NotImplementedError


class InMemoryBucketStore(BucketStore):
    """In-memory implementation of BucketStore for testing."""
    
    # Expired Workbench jobs leave only their recorded scope, so a replay can say
    # "expired" to an authorised caller instead of "not found". Bounded; memory only.
    EXPIRED_WORKBENCH_LIMIT = 10000

    def __init__(self):
        import threading
        from collections import OrderedDict
        self._workbench_lock = threading.Lock()
        self._workbench_records = {}
        self._expired_workbench: "OrderedDict[str, Dict[str, Any]]" = OrderedDict()
        self.jobs: Dict[str, Job] = {}

    def _forget_job(self, job_id: str) -> None:
        job = self.jobs.pop(job_id, None)
        context = job.scope.constraints.get("workbench_context") if job else None
        if context:
            self._expired_workbench[job_id] = dict(context)
            self._expired_workbench.move_to_end(job_id)
            while len(self._expired_workbench) > self.EXPIRED_WORKBENCH_LIMIT:
                self._expired_workbench.popitem(last=False)

    def expired_workbench_context(self, job_id: str) -> Optional[Dict[str, Any]]:
        """The recorded scope of a Workbench job that expired in this process, if any."""
        context = self._expired_workbench.get(job_id)
        return dict(context) if context else None
    
    def check_workbench_capacity(self, limit: int) -> None:
        """Bound new Workbench jobs without changing legacy job lifetime."""
        if limit < 1:
            raise ValueError("Workbench job capacity must be positive")
        scoped = [job for job in self.jobs.values() if "workbench_context" in job.scope.constraints]
        for job in scoped:
            if job.is_stale():
                self._forget_job(job.job_id)
        if sum(not job.is_stale() for job in scoped) >= limit:
            raise RuntimeError("Workbench job capacity reached")

    def create_job(self, scope: JobScope) -> Job:
        """Create a new job."""
        job = Job(
            job_id=str(uuid.uuid4()),
            created_at=datetime.utcnow(),
            last_updated_at=datetime.utcnow(),
            scope=scope,
            current_stage="intake"
        )
        self.jobs[job.job_id] = job
        return job
    
    def get_job(self, job_id: str) -> Optional[Job]:
        """Retrieve a job by ID."""
        return self.jobs.get(job_id)
    
    def update_job(self, job: Job) -> None:
        """Update an existing job."""
        self.jobs[job.job_id] = job
    
    def delete_job(self, job_id: str) -> None:
        """Delete a job."""
        if job_id in self.jobs:
            del self.jobs[job_id]
    
    def cleanup_stale_jobs(self, threshold_seconds: int = None) -> int:
        """Delete jobs that exceed TTL."""
        stale_ids = [
            job_id for job_id, job in self.jobs.items()
            if job.is_stale(threshold_seconds)
        ]
        for job_id in stale_ids:
            self._forget_job(job_id)
        return len(stale_ids)
