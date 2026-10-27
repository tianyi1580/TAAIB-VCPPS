# Intelligence Deployment Skeleton

This directory contains the deployment-mode skeleton for Tiemac intelligence hosting with one public gateway and internal ws services.

## Topology

- Public gateway: nginx serving the built frontend and path routing.
- Internal services:
  - ws-a: descriptive + context APIs under /api/*
  - ws-b: RAG boundary under /rag/*
  - ws-c: agentic orchestration under /agentic/*
  - ws-d-rag: internal runtime used by ws-b

External ingress paths:

- /intelligence/api/* -> ws-a
- /intelligence/rag/* -> ws-b
- /intelligence/agentic/* -> ws-c

Compatibility (internal proxy, not browser 308 — POST fetch breaks on 308):

- /intelligence/api/rag/* -> ws-b /rag/*
- /intelligence/api/agentic/explain|recommend|draft-logic -> ws-c /agentic/*
- /intelligence/api/agentic/review* stays on ws-a
- Preferred UI paths: /intelligence/rag/* and /intelligence/agentic/*

## Modes

Use one of these presets as intelligence/.env:

- intelligence/.env.local.example
  - Local deployment-mode testing.
  - Manual tenant fallback in frontend enabled.
  - Trusted gateway headers not required.

- intelligence/.env.platform.example
  - Platform deployment mode.
  - Trusted gateway headers required in ws-a/ws-b/ws-c.
  - Manual tenant fallback disabled in frontend.
  - Readiness strict checks enabled.

## Start

From repository root:

```bash
cp intelligence/.env.local.example intelligence/.env
docker compose -f intelligence/docker-compose.intelligence.yml up --build
```

Browse:

- http://localhost:8080/intelligence/
- http://localhost:8080/intelligence/health
- http://localhost:8080/intelligence/ready

## Sync To External Deployment Repository

Windows PowerShell:

```powershell
./scripts/sync-intelligence-deployment.ps1 -DestinationPath C:\deploy\tiemac-intelligence -CleanDestination
```

Dry run:

```powershell
./scripts/sync-intelligence-deployment.ps1 -DestinationPath C:\deploy\tiemac-intelligence -DryRun
```

POSIX shell:

```bash
./scripts/sync-intelligence-deployment.sh /tmp/tiemac-intelligence --dry-run
```

The sync manifest is maintained in scripts/sync-intelligence-deployment.manifest.txt.
