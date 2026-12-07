FROM python:3.11-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV PYTHONPATH=/app/backend:/app/workbench/src

COPY backend/requirements.txt /tmp/backend-requirements.txt
COPY services/ws-c-agentic-orchestration/requirements.txt /tmp/wsc-requirements.txt
RUN pip install --no-cache-dir -r /tmp/backend-requirements.txt && \
    pip install --no-cache-dir -r /tmp/wsc-requirements.txt

COPY backend /app/backend
COPY services/five-source-workbench/src /app/workbench/src
COPY services/ws-b-knowledge-rag/workbench_bindings/bindings.json /app/services/ws-b-knowledge-rag/workbench_bindings/bindings.json
COPY services/ws-c-agentic-orchestration/app.py /app/ws-c/ws_c_app.py

WORKDIR /app/ws-c

EXPOSE 8002

CMD ["uvicorn", "ws_c_app:app", "--host", "0.0.0.0", "--port", "8002"]
