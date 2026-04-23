from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from basyx_router import router as basyx_router


app = FastAPI(title = "WS-B Knowledge / BaSyx Integration Service")


app.add_middleware(
    CORSMiddleware,
    allow_origins = ["*"],
    allow_credentials = True,
    allow_methods = ["*"],
    allow_headers = ["*"]
)


@app.get("/")
def root():
    return {
        "message": "WS-B BaSyx service is running"
    }


@app.get("/health")
def health():
    return {
        "status": "ok"
    }


app.include_router(basyx_router)