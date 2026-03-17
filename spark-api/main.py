from fastapi import FastAPI, Request, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from pyspark.sql import SparkSession
from pyspark.sql.functions import udf
from pyspark.sql.types import StringType
import uvicorn
import os

app = FastAPI()

# Allow browser-based clients (frontend) to call this API.
# In production you can narrow this via env + explicit origins.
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
    """
    Simple shared-secret auth for non-browser callers.
    If LLM_API_KEY is set, requests must include either:
      - Authorization: Bearer <LLM_API_KEY>
      - X-API-Key: <LLM_API_KEY>
    """
    api_key = os.getenv("LLM_API_KEY")
    if api_key:
        provided = (
            _get_bearer_token(request.headers.get("authorization"))
            or request.headers.get("x-api-key")
        )
        if provided != api_key:
            raise HTTPException(status_code=401, detail="Unauthorized")
    return await call_next(request)

# Persistent SparkSession
def get_spark():
    if not hasattr(get_spark, "spark"):
        get_spark.spark = SparkSession.builder \
            .appName("llm-inference") \
            .master(os.getenv("SPARK_MASTER_URL", "spark://spark-master:7077")) \
            .getOrCreate()
    return get_spark.spark

# Example UDF for LLM inference (replace with real logic)
def llm_inference(messages: str) -> str:
    # TODO: Replace with actual LLM call
    return f"Echo: {messages}"

llm_udf = udf(llm_inference, StringType())

class ChatRequest(BaseModel):
    messages: str

@app.post("/v1/chat/completions")
def chat_completions(req: ChatRequest):
    spark = get_spark()
    df = spark.createDataFrame([(req.messages,)], ["messages"])
    df = df.withColumn("response", llm_udf(df["messages"]))
    result = df.collect()[0]["response"]
    return {"result": result}

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8090)
