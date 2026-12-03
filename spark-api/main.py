"""
spark-api — HTTP entrypoint for LLM via Spark.

Request path (under the hood):
  Client -> nginx (optional) -> FastAPI (driver in this container)
  -> SparkSession submits a 1-row job -> Spark Master schedules executor(s) on worker(s)
  -> Python UDF runs on executor -> HTTP POST to MISTRAL_API_URL
  -> result JSON returned to client.

Remote workers must reach the driver on **RPC port** (SPARK_DRIVER_PORT) and **driver block
manager port** (SPARK_DRIVER_BLOCKMANAGER_PORT) — TorrentBroadcast / Python UDF shipping
uses the block manager. Publish both in Docker and open both in the firewall from worker IP(s).

Mistral URL and model are configured only on spark-api (env); workers need `requests` and
network to MISTRAL_API_URL. Restart this container after changing Spark env — getOrCreate()
caches the first SparkSession.
"""

from fastapi import FastAPI, Request, HTTPException
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from pyspark import SparkConf
from pyspark.sql import SparkSession
from pyspark.sql.functions import udf
from pyspark.sql.types import StringType
import uvicorn
import os
import logging
import traceback

logger = logging.getLogger("spark-api")
logging.basicConfig(level=logging.INFO)

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv("CORS_ALLOW_ORIGINS", "*").split(","),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _get_bearer_token(auth_header: str | None) -> str | None:
    if not auth_header:
        return None
    if not auth_header.lower().startswith("bearer "):
        return None
    return auth_header.split(" ", 1)[1].strip() or None


@app.middleware("http")
async def require_api_key(request: Request, call_next):
    """If LLM_API_KEY is set, require Bearer or X-API-Key."""
    path = request.url.path.rstrip("/") or "/"
    if path in {"/docs", "/redoc", "/health"} or request.url.path == "/openapi.json":
        return await call_next(request)
    api_key = os.getenv("LLM_API_KEY")
    if api_key:
        provided = (
            _get_bearer_token(request.headers.get("authorization"))
            or request.headers.get("x-api-key")
        )
        if provided != api_key:
            # HTTPException inside middleware becomes 500; return a real 401 instead.
            return JSONResponse(status_code=401, content={"detail": "Unauthorized"})
    return await call_next(request)


def _effective_spark_cores_max() -> str:
    """Cap total cores so Spark does not spawn many executors for one tiny job."""
    try:
        inst = int(os.getenv("SPARK_EXECUTOR_INSTANCES", "1"))
        per = int(os.getenv("SPARK_EXECUTOR_CORES", "2"))
    except ValueError:
        inst, per = 1, 2
    explicit = os.getenv("SPARK_CORES_MAX", "").strip()
    auto = str(max(1, inst * per))
    if explicit:
        try:
            if int(explicit) > inst * per:
                logger.warning(
                    "SPARK_CORES_MAX=%s > instances×cores (%s×%s=%s) — Spark may use multiple "
                    "executors; for one-row API jobs set SPARK_CORES_MAX=%s or remove it (auto).",
                    explicit,
                    inst,
                    per,
                    inst * per,
                    inst * per,
                )
        except ValueError:
            pass
        return explicit
    return auto


def get_spark():
    if not hasattr(get_spark, "spark"):
        master = os.getenv("SPARK_MASTER_URL", "spark://spark-master:7077")

        # Remote executors must connect back to THIS driver using an address reachable from
        # worker nodes (not the Docker container id). Set SPARK_DRIVER_HOST to the host's
        # public IP or DNS (e.g. 45.17.104.82) and publish SPARK_DRIVER_PORT + block manager
        # port in compose (see SPARK_DRIVER_BLOCKMANAGER_PORT).
        driver_host = os.getenv("SPARK_DRIVER_HOST", "").strip()
        driver_port = os.getenv("SPARK_DRIVER_PORT", "4040").strip()
        driver_bm_port = os.getenv("SPARK_DRIVER_BLOCKMANAGER_PORT", "4041").strip()

        # Spark JVM often advertises the driver address using this env (standalone + Docker).
        if driver_host:
            os.environ["SPARK_PUBLIC_DNS"] = driver_host

        conf = SparkConf().setAppName("llm-inference").setMaster(master)
        conf.set("spark.dynamicAllocation.enabled", "false")
        conf.set(
            "spark.executor.instances", os.getenv("SPARK_EXECUTOR_INSTANCES", "1")
        )
        conf.set("spark.executor.cores", os.getenv("SPARK_EXECUTOR_CORES", "2"))
        conf.set("spark.cores.max", _effective_spark_cores_max())
        # Keep for future tuning if you want to cap executor memory explicitly:
        # conf.set("spark.executor.memory", os.getenv("SPARK_EXECUTOR_MEMORY", "2g"))
        executor_memory = os.getenv("SPARK_EXECUTOR_MEMORY", "").strip()
        if executor_memory:
            conf.set("spark.executor.memory", executor_memory)
        conf.set("spark.driver.memory", os.getenv("SPARK_DRIVER_MEMORY", "1g"))
        conf.set(
            "spark.sql.shuffle.partitions", os.getenv("SPARK_SHUFFLE_PARTITIONS", "2")
        )
        conf.set(
            "spark.default.parallelism",
            os.getenv("SPARK_DEFAULT_PARALLELISM", "2"),
        )

        auth_secret = os.getenv("SPARK_AUTH_SECRET", "").strip()
        if auth_secret:
            conf.set("spark.authenticate", "true")
            conf.set("spark.authenticate.secret", auth_secret)

        # Spark docs: spark.ui.port defaults to 4040 (application dashboard) — same port we use
        # for spark.driver.port → bind collision; UI then steals 4041 from block manager → broadcast fails.
        # Easiest fix: disable UI in this API container (workers never use the UI port).
        ui_on = os.getenv("SPARK_UI_ENABLED", "false").lower() in ("1", "true", "yes")
        if ui_on:
            ui_port = os.getenv("SPARK_UI_PORT", "4050").strip()
            conf.set("spark.ui.port", ui_port)
        else:
            conf.set("spark.ui.enabled", "false")

        # Driver network: required when workers run on another machine than spark-api.
        conf.set("spark.driver.port", driver_port)
        # Executors fetch broadcast / shuffle blocks from the driver's block manager — not only RPC.
        conf.set("spark.driver.blockManager.port", driver_bm_port)
        conf.set("spark.driver.bindAddress", "0.0.0.0")
        if driver_host:
            conf.set("spark.driver.host", driver_host)
        else:
            logger.warning(
                "SPARK_DRIVER_HOST is not set. Remote executors may fail to connect "
                "(driver URL would use container hostname). Set it to this host's public IP."
            )

        builder = SparkSession.builder.config(conf=conf)
        get_spark.spark = builder.getOrCreate()
        sc = get_spark.spark.sparkContext
        eff_host = sc.getConf().get("spark.driver.host", "(unset)")
        eff_port = sc.getConf().get("spark.driver.port", "(unset)")
        eff_bm = sc.getConf().get("spark.driver.blockManager.port", "(unset)")
        _ui_en = str(sc.getConf().get("spark.ui.enabled", "true")).lower()
        eff_ui = (
            "disabled"
            if _ui_en == "false"
            else sc.getConf().get("spark.ui.port", "(unset)")
        )
        logger.info(
            "Spark driver: host=%s rpc_port=%s blockManager_port=%s spark_ui=%s | SPARK_PUBLIC_DNS=%s",
            eff_host,
            eff_port,
            eff_bm,
            eff_ui,
            os.environ.get("SPARK_PUBLIC_DNS", ""),
        )
        if not driver_host:
            logger.error(
                "SPARK_DRIVER_HOST is empty — executor driver-url will use container hostname "
                "and fail on remote workers. Set SPARK_DRIVER_HOST in spark-api/.env and rebuild/restart."
            )
        elif driver_host and eff_host and eff_host != driver_host:
            logger.warning(
                "spark.driver.host effective %r != SPARK_DRIVER_HOST %r — check Spark / image version.",
                eff_host,
                driver_host,
            )
        if driver_port and eff_port and eff_port != driver_port:
            logger.error(
                "spark.driver.port effective %r != SPARK_DRIVER_PORT %r — Docker must publish "
                "this port; random port breaks remote executors.",
                eff_port,
                driver_port,
            )
        if driver_bm_port and eff_bm and eff_bm != driver_bm_port:
            logger.error(
                "spark.driver.blockManager.port effective %r != SPARK_DRIVER_BLOCKMANAGER_PORT %r — "
                "publish this port on the host; without it INTERNAL_ERROR_BROADCAST often occurs.",
                eff_bm,
                driver_bm_port,
            )
    return get_spark.spark


def _mistral_cfg_from_env() -> dict:
    """Read once on the driver (spark-api). Pickled with the Python UDF to executors."""
    return {
        "url": os.getenv("MISTRAL_API_URL", "").strip(),
        "model": os.getenv("MISTRAL_MODEL", "ministral-14B-Instruct-2512"),
        "api_key": os.getenv("MISTRAL_API_KEY", "").strip(),
        "timeout": float(os.getenv("MISTRAL_TIMEOUT_SEC", "60")),
        "max_tokens": int(os.getenv("MISTRAL_MAX_TOKENS", "4096")),
    }


class ChatMessage(BaseModel):
    role: str
    content: str


class ChatRequest(BaseModel):
    messages: list[ChatMessage] = Field(min_length=1)
    max_tokens: int | None = Field(default=None, ge=1)


@app.get("/health")
def health():
    return {
        "status": "ok",
        "llm_auth_required": bool(os.getenv("LLM_API_KEY", "").strip()),
    }


@app.post("/v1/chat/completions")
def chat_completions(req: ChatRequest):
    try:
        spark = get_spark()
        cfg = _mistral_cfg_from_env()
        cap = int(cfg["max_tokens"])
        cfg["max_tokens"] = min(req.max_tokens or cap, cap)
        # Inference runs on Spark executors (Python UDF). Driver must expose RPC + block manager
        # ports (see SPARK_DRIVER_BLOCKMANAGER_PORT) so executors can fetch broadcast blocks.

        def call_mistral_on_worker(prompt: str) -> str:
            c = cfg
            url = c.get("url") or ""
            if not url:
                return f"Echo: {prompt}"

            try:
                import requests
            except ImportError:
                return "Error: install requests on Spark workers"

            headers = {"Content-Type": "application/json"}
            if c.get("api_key"):
                headers["Authorization"] = f"Bearer {c['api_key']}"

            payload = {
                "model": c["model"],
                "messages": [{"role": "user", "content": prompt}],
                "max_tokens": c["max_tokens"],
            }
            try:
                r = requests.post(
                    url, json=payload, headers=headers, timeout=c["timeout"]
                )
                r.raise_for_status()
                data = r.json()
                choices = data.get("choices") or []
                if not choices:
                    return f"Error: empty choices: {data!r}"
                msg = choices[0].get("message") or {}
                content = msg.get("content")
                if content is None:
                    return f"Error: no message.content: {data!r}"
                return str(content)
            except Exception as e:
                return f"Error calling LLM: {e}"

        mistral_udf = udf(call_mistral_on_worker, StringType())

        prompt = "\n".join(f"{m.role}: {m.content}" for m in req.messages)

        df = spark.createDataFrame([(prompt,)], ["messages"])
        df = df.withColumn("response", mistral_udf(df["messages"]))
        result = df.collect()[0]["response"]

        if isinstance(result, str) and (
            result.startswith("Error calling LLM:") or result.startswith("Error:")
        ):
            raise HTTPException(status_code=503, detail=result)

        return {"result": result}
    except HTTPException:
        raise
    except Exception as e:
        logger.error("chat_completions failed: %s\n%s", e, traceback.format_exc())
        if os.getenv("DEBUG_SPARK_API", "").lower() in ("1", "true", "yes"):
            raise HTTPException(status_code=503, detail=str(e)) from e
        # Short error in JSON when debugging prod (still log full traceback above).
        if os.getenv("EXPOSE_SPARK_ERROR_DETAIL", "").lower() in ("1", "true", "yes"):
            msg = str(e)[:800]
            raise HTTPException(status_code=503, detail=f"Spark job failed: {msg}") from e
        raise HTTPException(
            status_code=503,
            detail="Spark job failed (check spark-api logs and workers)",
        ) from e


if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8090)
