
# Spark Master Node
# Deployed on .82 server at /opt/ai/spark/master
#
# BUILD:
#   docker build -t spark-master .
#
# RUN (standalone):
#     docker run -d \
#   --name spark-master \
#   -p 7077:7077 \
#   -p 8080:8080 \
#   --restart unless-stopped \
#   -e SPARK_MASTER_OPTS="-Dspark.authenticate=true -Dspark.authenticate.secret=dB70P9KBOFgMSBHdmombiYu -Dspark.master.rest.enabled=false" \
#   spark-master
#
# Web UI available at: http://<host>:8080
# Workers connect to:  spark://<host>:7077

FROM ubuntu:22.04

# Install Java, Python and essential tools
RUN apt-get update && apt-get install -y \
    openjdk-17-jdk \
    wget \
    python3 \
    python3-pip \
    && rm -rf /var/lib/apt/lists/*

# Install requests library for PySpark jobs (used for Mistral integration)
RUN pip3 install requests

# Download and install Apache Spark 4.1.1 with Hadoop 3 binaries
RUN wget https://archive.apache.org/dist/spark/spark-4.1.1/spark-4.1.1-bin-hadoop3.tgz && \
    tar xvfz spark-4.1.1-bin-hadoop3.tgz && \
    mv spark-4.1.1-bin-hadoop3 /opt/spark && \
    rm spark-4.1.1-bin-hadoop3.tgz

ENV SPARK_HOME=/opt/spark
ENV PATH=$PATH:$SPARK_HOME/bin:$SPARK_HOME/sbin

# 7077 - Spark cluster communication port, 8080 - Web UI
EXPOSE 7077 8080

CMD ["/opt/spark/bin/spark-class", "org.apache.spark.deploy.master.Master", "--host", "0.0.0.0"]
