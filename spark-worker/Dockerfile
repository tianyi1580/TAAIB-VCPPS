
# Spark Worker Node
# Deployed on .82 server at /opt/ai/spark/worker
#
# BUILD:
#   docker build -t spark-worker .
#
# RUN:
# docker run -d \
#   --name spark-worker1 \
#   -p 8081:8081 \
#   --restart unless-stopped \
#   -e SPARK_WORKER_OPTS="-Dspark.authenticate=true -Dspark.authenticate.secret=dB70P9KBOFgMSBHdmombiYu" \
#   spark-worker \
#   spark://45.17.104.88:7077
#
# NOTE: The master address (spark://<host>:7077) must be passed as a CMD argument
#       or set via SPARK_MASTER_URL environment variable in docker-compose.
# Worker Web UI available at: http://<host>:8081

FROM ubuntu:22.04

# Install Java, Python and essential tools
RUN apt-get update && apt-get install -y openjdk-17-jdk wget python3 python3-pip && rm -rf /var/lib/apt/lists/*

# Install requests library for PySpark jobs (used for Mistral integration)
RUN pip3 install requests

# Download and install Apache Spark 4.1.1 with Hadoop 3 binaries
RUN wget https://archive.apache.org/dist/spark/spark-4.1.1/spark-4.1.1-bin-hadoop3.tgz && \
    tar xvfz spark-4.1.1-bin-hadoop3.tgz && \
    mv spark-4.1.1-bin-hadoop3 /opt/spark && \
    rm spark-4.1.1-bin-hadoop3.tgz

ENV SPARK_HOME=/opt/spark
ENV PATH=$PATH:$SPARK_HOME/bin:$SPARK_HOME/sbin

# 8081 - Worker Web UI port
EXPOSE 8081

# The Spark Master URL (spark://<host>:7077) should be appended as a CMD argument
ENTRYPOINT ["/opt/spark/bin/spark-class", "org.apache.spark.deploy.worker.Worker"]

