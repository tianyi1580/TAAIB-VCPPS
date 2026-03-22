# spark-api Dockerfile
# PySpark needs a JVM (Java gateway). python:3.10-slim has no Java — install JRE.
FROM python:3.10-slim

WORKDIR /app

# Current python:3.10-slim uses Debian trixie — OpenJDK 17 meta is gone; use 21 or default-jre.
RUN apt-get update && apt-get install -y --no-install-recommends \
    default-jre-headless \
    && rm -rf /var/lib/apt/lists/*

# Symlink works on amd64 and arm64 (avoids hardcoding java-21-openjdk-amd64).
ENV JAVA_HOME=/usr/lib/jvm/default-java

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY main.py ./

ENV SPARK_MASTER_URL=spark://spark-master:7077

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8090"]
