# Security and authority boundaries

1. Never return bearer tokens, passwords, client secrets, database connection strings or raw protected payloads to Vue.
2. Preserve tenant/vCPPS isolation on every source invocation.
3. Store parameter hashes in generic traces rather than sensitive parameter values unless an existing governed audit path explicitly permits them.
4. RAG must exclude retired/unapproved cards according to the deployed governance model.
5. ERP must expose only policy-approved resources/fields.
6. For Track 1, treat the workbench as evidence-first/read-oriented. Plant-control writes, ERP mutations and other autonomous actions require a separate governed agency path.
7. UI source-selection rationale is structured reason codes and evidence state, not hidden model chain-of-thought.
