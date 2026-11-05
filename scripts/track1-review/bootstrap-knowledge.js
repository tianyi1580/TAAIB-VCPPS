// REVIEW ARTIFACT: execute on Database VM only after Q-16 review, never at app startup.
const knowledge = db.getSiblingDB('plant_knowledge');
const scoped = {tenant_id: {bsonType: 'string', minLength: 1}, vcpps_id: {bsonType: 'string', minLength: 1}};
const definitions = {
  rag_documents: {
    required: ['_id', 'tenant_id', 'vcpps_id', 'content_sha256', 'submodel_id', 'id_short', 'status', 'approval_status', 'registered_at', 'updated_at'],
    properties: {...scoped, _id: {bsonType: 'string'}, content_sha256: {bsonType: 'string'}, submodel_id: {bsonType: 'string'},
      id_short: {bsonType: 'string'}, status: {bsonType: 'string'}, approval_status: {bsonType: 'string'},
      registered_at: {bsonType: 'date'}, updated_at: {bsonType: 'date'}}
  },
  knowledge_cards: {
    required: ['_id', 'tenant_id', 'vcpps_id', 'doc_id', 'chunk_index', 'text', 'locations', 'status', 'approval_status', 'ingested_at'],
    properties: {...scoped, _id: {bsonType: 'string'}, doc_id: {bsonType: 'string'}, chunk_index: {bsonType: ['int','long']},
      text: {bsonType: 'string'}, locations: {bsonType: 'array'}, status: {bsonType: 'string'},
      approval_status: {bsonType: 'string'}, ingested_at: {bsonType: 'date'}}
  },
  rag_ingest_jobs: {
    required: ['_id','tenant_id','vcpps_id','mode','started_at'],
    properties: {...scoped, _id: {bsonType:'string'}, mode: {bsonType:'string'}, started_at: {bsonType:'date'}}
  },
  agentic_evidence_replay: {
    required: ['correlation_id','request_id','context','plan','created_at'],
    properties: {correlation_id: {bsonType:'string'}, request_id: {bsonType:'string'},
      context: {bsonType:'object', required:['tenant_id','vcpps_id'], properties:scoped},
      plan: {bsonType:'object'}, created_at: {bsonType:'date'}, question: {bsonType:['string','null']}}
  },
  agentic_buckets: {
    required: ['_id','tenant_id','vcpps_id','correlation_id','evidence','session_state','created_at','updated_at'],
    properties: {...scoped, _id: {bsonType:'string'}, correlation_id: {bsonType:'string'}, evidence: {bsonType:'array'},
      session_state: {bsonType:'object'}, created_at: {bsonType:'date'}, updated_at: {bsonType:'date'}}
  }
};
for (const [name, schema] of Object.entries(definitions)) {
  const validator = {$jsonSchema: {bsonType: 'object', ...schema}};
  if (!knowledge.getCollectionNames().includes(name)) {
    knowledge.createCollection(name, {validator, validationLevel:'strict', validationAction:'error'});
  } else {
    const result = knowledge.runCommand({collMod:name, validator, validationLevel:'strict', validationAction:'error'});
    if (result.ok !== 1) throw new Error('Validator update failed for ' + name);
  }
}
knowledge.rag_documents.createIndex({tenant_id:1,vcpps_id:1,status:1});
knowledge.rag_documents.createIndex({tenant_id:1,vcpps_id:1,submodel_id:1,id_short:1,status:1});
knowledge.rag_documents.createIndex({content_sha256:1,tenant_id:1,vcpps_id:1,submodel_id:1,id_short:1},{unique:true});
knowledge.knowledge_cards.createIndex({tenant_id:1,vcpps_id:1,status:1,approval_status:1});
knowledge.knowledge_cards.createIndex({doc_id:1,chunk_index:1});
knowledge.rag_ingest_jobs.createIndex({tenant_id:1,vcpps_id:1,started_at:-1});
knowledge.agentic_evidence_replay.createIndex({correlation_id:1},{unique:true});
knowledge.agentic_evidence_replay.createIndex({'context.tenant_id':1,'context.vcpps_id':1,created_at:-1});
knowledge.agentic_evidence_replay.createIndex({created_at:1},{name:'replay_created_at_ttl_90d',expireAfterSeconds:7776000});
knowledge.agentic_buckets.createIndex({correlation_id:1},{unique:true});
knowledge.agentic_buckets.createIndex({tenant_id:1,vcpps_id:1,updated_at:-1});
knowledge.agentic_buckets.createIndex({created_at:1},{name:'buckets_created_at_ttl_90d',expireAfterSeconds:7776000});
