# RAG Service

DOC-03 real retrieval configuration, private API contracts and verification: [DOC03.md](DOC03.md).

The **ws-d-knowledge-rag** service implements a complete 7-module Retrieval-Augmented Generation (RAG) pipeline for the TAAIB Intelligence Layer.

## 7-Module Architecture

### 1. **Director** (Workflow Controller)
- Analyzes incoming requests to determine if RAG is needed
- Routes to appropriate retrieval strategies
- Specifies retrieval scope and parameters
- Examples: explanations, recommendations, troubleshooting

### 2. **Helpers** (Retrieval Tools)
- Performs deterministic knowledge retrieval
- Three primary functions:
  - `rag_search(query, filters)` - Semantic search
  - `rag_get_by_asset(asset_id, doc_type)` - Asset-specific retrieval
  - `rag_get_by_incident(pattern, filters)` - Incident pattern search
- Returns complete card metadata and source information

### 3. **Helpers_Utils** (Safety + Normalization)
- Enforces default safety filters (tenant, plant, approval status)
- Normalizes asset IDs to standard formats
- Validates retrieved cards meet metadata requirements
- Redacts sensitive fields before evidence enters prompts
- Maintains validation audit logs

### 4. **Booster** (Context Packager)
- Converts raw knowledge cards to concise evidence packets
- Extracts relevant procedural steps
- Highlights critical cautions and limits
- Packages as "Plant Knowledge Evidence (RAG)" for GenAI
- Respects token budgets for context windows

### 5. **Buckets** (Session Evidence Store)
- Stores retrieved knowledge cards during a session
- Prevents repeated re-retrieval within same scope
- Invalidates evidence automatically on scope changes
- Provides evidence lookups for validation modules
- Tracks evidence access patterns

### 6. **Enforcement** (Gatekeeper)
- Final validation of GenAI-generated outputs
- Ensures all claims cite approved evidence
- Blocks outputs that violate scope or policies
- Verifies evidence approval status
- Maintains compliance audit trails

### 7. **StoryGame** (Operator-Friendly Interaction)
- Generates intelligent clarifying questions
- Detects ambiguity in retrieved evidence
- Offers specific alternatives grounded in knowledge base
- Adapts recommendations based on operator responses
- Enhances user interaction quality

## Data Flow

```
User Request
    ↓
[1. Director] → Analyze & decide if RAG needed
    ↓
[2. Helpers] → Retrieve evidence
    ↓
[3. Helpers_Utils] → Validate & normalize
    ↓
[4. Booster] → Package evidence
    ↓
[5. Buckets] → Store for session
    ↓
GenAI Integration Point (use packaged evidence)
    ↓
GenAI Output
    ↓
[6. Enforcement] → Validate against evidence
    ↓
[7. StoryGame] → Ask clarifications if needed
    ↓
Final Response to Operator
```

## Quick Start

### Installation

```bash
pip install -r requirements.txt
```

### Configuration

Edit `.env` or configure via environment variables:

```bash
# Database
MONGO_URI=mongodb://localhost:27017
INFLUX_URL=http://localhost:8086

# Retrieval
SIMILARITY_THRESHOLD=0.7
RESULT_LIMIT=5

# Evidence
MAX_EVIDENCE_TOKENS=2000

# Safety
DEFAULT_TENANT=DEFAULT
DEFAULT_PLANT=PLANT_DEFAULT
```

### Running the Service

```bash
# Start FastAPI server
python -m services.ws-d-knowledge-rag.app

# Server runs on http://localhost:8001
```

## API Endpoints

### Process Request Through RAG Pipeline
```
POST /rag/process
{
  "query": "How do I handle a moisture excursion?",
  "user_context": {
    "user_id": "operator_123",
    "tenant_id": "DEFAULT",
    "plant_id": "PLANT_001",
    "asset_ids": ["SKU-A"],
    "user_role": "operator"
  }
}
```

### Retrieve Evidence
```
POST /rag/retrieve
{
  "query": "What are the limits for this procedure?",
  "user_context": { ... }
}
```

### Validate GenAI Output
```
POST /enforcement/validate
{
  "response_text": "[AI-generated response]",
  "session_id": "[session_id]"
}
```

### Get Session Summary
```
GET /session/{session_id}/summary
```

### Module Status
```
GET /modules/status
```

## Module Integration Points

### Using the Orchestrator Directly

```python
from services.ws_d_knowledge_rag import RAGOrchestrator

orchestrator = RAGOrchestrator()

# Process request
result = orchestrator.process_request(
    user_query="Why did the batch fail?",
    user_context={
        "user_id": "op_001",
        "tenant_id": "TAAIB",
        "plant_id": "PLANT_A",
    }
)

# Get evidence
evidence = result["evidence"]["prompt_format"]

# After GenAI generates response
validation = orchestrator.validate_genai_output(
    genai_response="The batch failed due to...",
)

if validation["allowed"]:
    print("Response approved with citations:", validation["cited_evidence"])
else:
    print("Response blocked:", validation["blocking_response"])
```

## Safety Guarantees

✅ **No Hallucination** - GenAI must cite real retrieved evidence  
✅ **Scope Isolation** - Tenant, plant, asset boundaries enforced  
✅ **Approval Compliance** - Only approved procedures used  
✅ **Audit Trail** - Every decision tracked for compliance  
✅ **Operator Trust** - Clarifications based on real evidence  
✅ **Performance** - Evidence caching reduces re-retrieval  
✅ **Graceful Degradation** - Missing evidence blocks output safely  

## Configuration Examples

### Strict Enforcement (Production)
```python
config = {
    "enforcement_config": {
        "require_citations": True,
        "allow_partial_citations": False,
        "block_unapproved": True,
        "require_active_approval": True,
    }
}
```

### Permissive Mode (Development)
```python
enforcement_level = "permissive"  # Only logs warnings
```

## Monitoring

Get comprehensive session analytics:

```python
summary = orchestrator.get_session_summary()
print(summary)
# {
#   "session_id": "...",
#   "buckets_stats": { ... },
#   "retrieval_stats": { ... },
#   "validation_report": { ... },
#   "enforcement_report": { ... },
#   "operator_insights": { ... }
# }
```

## Architecture Diagram

```
┌─────────────────────────────────────────────────┐
│                  User Request                    │
└──────────────────────┬──────────────────────────┘
                       ↓
         ┌─────────────────────────────┐
         │  1. DIRECTOR                │
         │  Workflow Controller        │
         └────────────┬────────────────┘
                      ↓
         ┌─────────────────────────────┐
         │  2. HELPERS                 │
         │  Retrieval Tools            │
         └────────────┬────────────────┘
                      ↓
         ┌─────────────────────────────┐
         │  3. HELPERS_UTILS           │
         │  Safety + Normalization     │
         └────────────┬────────────────┘
                      ↓
         ┌─────────────────────────────┐
         │  4. BOOSTER                 │
         │  Context Packager           │
         └────────────┬────────────────┘
                      ↓
         ┌─────────────────────────────┐
         │  5. BUCKETS                 │
         │  Session Evidence Store     │
         └────────────┬────────────────┘
                      ↓
         ┌─────────────────────────────┐
         │    GenAI Integration        │
         │    (Use packaged evidence)  │
         └────────────┬────────────────┘
                      ↓
         ┌─────────────────────────────┐
         │  GenAI Output               │
         └────────────┬────────────────┘
                      ↓
         ┌─────────────────────────────┐
         │  6. ENFORCEMENT             │
         │  Output Gatekeeper          │
         └────────────┬────────────────┘
                      ↓
         ┌─────────────────────────────┐
         │  7. STORYGAME               │
         │  Operator Interaction       │
         └────────────┬────────────────┘
                      ↓
         ┌─────────────────────────────┐
         │   Final Response to User    │
         └─────────────────────────────┘
```

## Files

- `__init__.py` - Package initialization
- `config.py` - RAG configuration management
- `director.py` - Module 1: Workflow controller
- `helpers.py` - Module 2: Retrieval tools
- `helpers_utils.py` - Module 3: Safety + normalization
- `booster.py` - Module 4: Context packager
- `buckets.py` - Module 5: Session evidence store
- `enforcement.py` - Module 6: Output gatekeeper
- `storygame.py` - Module 7: Operator interaction
- `rag_orchestrator.py` - Main orchestrator
- `app.py` - FastAPI REST service

## Version

Current: **v2.0.0** - Complete 7-module RAG pipeline

## Contact

For questions or issues with the RAG pipeline, refer to the architecture documentation or contact the Intelligence Layer team.
