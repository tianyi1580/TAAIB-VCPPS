FROM python:3.11-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV PYTHONPATH=/app/ws-b:/app/five-source-workbench/src

COPY services/ws-b-knowledge-rag/requirements.txt /tmp/wsb-requirements.txt
RUN pip install --no-cache-dir -r /tmp/wsb-requirements.txt

COPY services/five-source-workbench /app/five-source-workbench
RUN pip install --no-cache-dir -e "/app/five-source-workbench[mongo]"

COPY services/ws-b-knowledge-rag /app/ws-b

WORKDIR /app/ws-b

EXPOSE 8001

CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8001"]
