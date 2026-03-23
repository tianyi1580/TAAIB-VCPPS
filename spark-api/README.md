# spark-api

**What it is:** One Docker container runs **FastAPI** and **one Spark driver** (PySpark). Each HTTP call runs a tiny Spark job: a 1-row DataFrame + Python UDF on an executor; the UDF POSTs to `MISTRAL_API_URL` and returns text. One container ⇒ one Spark application id on the Master until the process exits.

```bash
curl -sS "https://llm-api.tiemac.com/health" \
  -H "Authorization: Bearer YOUR_LLM_API_KEY"
```

```bash
curl -sS https://llm-api.tiemac.com/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_LLM_API_KEY" \
  -d '{"messages":[{"role":"user","content":"test how are you feeling today"}]}'
```

Response: `{"result":"..."}`.

Config: `spark-api/.env` (see `.env.example`).
