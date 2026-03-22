# spark-api

## After `git pull`

1. `git pull`
2. If no `spark-api/.env`: `cp spark-api/.env.example spark-api/.env` and edit.
3. Code / Dockerfile changed → `docker compose build spark-api && docker compose up -d spark-api`
4. Only `.env` changed → `docker compose up -d spark-api`
5. `nginxapp` → rebuild only if `nginxapp/` changed.

## Spark UI shows RUNNING for a long time

Normal. In **client mode** the driver (`spark-api`) keeps the application registered until the container restarts or the Spark session is stopped. It does **not** mean one HTTP request is still running.

## Two executors feel slow

For **one row** + one UDF call, **`SPARK_EXECUTOR_INSTANCES=1`** is usually faster (less scheduling). Use **more cores / memory per executor** for heavier prompts, not necessarily more executors.

## HTTP 503 / `INTERNAL_ERROR_BROADCAST`

If you saw broadcast errors before: Mistral config is **not** sent via Spark `broadcast()` anymore (that path breaks when driver and workers are on different hosts without extra block-manager ports). The config is serialized with the Python UDF instead.

## HTTP 503 on `/v1/chat/completions`

The handler caught an exception (Spark/Mistral/network). Check:

```bash
docker logs spark-api --tail 200
```

To see the exception text in the JSON response (temporary debugging):

```env
EXPOSE_SPARK_ERROR_DETAIL=1
```

Or full detail:

```env
DEBUG_SPARK_API=1
```

401 = wrong/missing `LLM_API_KEY` vs `Authorization` / `X-API-Key`.

## Remote workers

Set `SPARK_DRIVER_HOST` to the **public IP** of the host running `spark-api`, publish **TCP 4040**, firewall: allow **only worker IP(s)** → that port.
