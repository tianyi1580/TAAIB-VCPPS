# spark-api Dockerfile
# PySpark needs a JVM (Java gateway). python:3.10-slim has no Java — install JRE.
FROM python:3.10-slim

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    openjdk-17-jre-headless \
    && rm -rf /var/lib/apt/lists/*

ENV JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY main.py ./

ENV SPARK_MASTER_URL=spark://spark-master:7077

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8090"]
