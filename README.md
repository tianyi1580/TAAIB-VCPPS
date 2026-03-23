# BaSyx TAAIB Setup

## 3-server deployment (with overrides)

- Database server:
```bash
docker compose -f docker-compose.yml -f overrides/database/docker-compose.override.yml up -d mongo mongo-express influxdb oauth2-proxy oauth2-influxdb nginxdb spark-worker mistral
```

Pre-checks on Database server (`.83`) before deploy:

```bash
ls -l /opt/ai/models/model.gguf
docker info | rg -i "Runtimes|nvidia"
```

`spark-worker1` connects to:
`spark://45.17.104.88:7077`

- Application server (includes LLM/Spark):
```bash
docker network inspect taaib-vcpps_default >/dev/null 2>&1 || docker network create taaib-vcpps_default
docker compose -f docker-compose.yml -f overrides/application/docker-compose.override.yml up -d nginxapp mosquitto grafana streamsheets nodered oauth2-nodered oauth2-streamsheets spark-master spark-api oauth2-llm oauth2-spark-master
```

- Web server:
```bash
docker compose -f docker-compose.yml -f overrides/webserver/docker-compose.override.yml up -d keycloak aas-env aas-registry sm-registry aas-web-ui databridge telegraf dashboard server oauth2-aas intelligence oauth2-intelligence vcpps-api oauth2-vcpps
```

## Access the containers

- LLM API: `https://llm-api.tiemac.com/health`, `https://llm-api.tiemac.com/v1/chat/completions`
- LLM UI (OIDC): `https://llm-ui.tiemac.com`
- Spark Master UI (OIDC): `https://spark-master.tiemac.com`
- Mongo Express (OIDC): `https://mongo.tiemac.com`
- InfluxDB (OIDC): `https://influxdb.tiemac.com`
- Node-RED (OIDC): `https://nodered.tiemac.com`
- Streamsheets (OIDC): `https://streamsheets.tiemac.com`
- AAS UI (OIDC): `https://aas.tiemac.com`
- Intelligence (OIDC): `https://intelligence.tiemac.com`
- vCPPS API gateway (OIDC): `https://api.tiemac.com`

## Spark firewall (manual, concise)

Open `4040/tcp` and `4041/tcp` on the server where `spark-api` runs, only from Spark worker IPs.

### UFW example
```bash
ufw allow proto tcp from <WORKER_IP_1> to any port 4040
ufw allow proto tcp from <WORKER_IP_1> to any port 4041
ufw allow proto tcp from <WORKER_IP_2> to any port 4040
ufw allow proto tcp from <WORKER_IP_2> to any port 4041
```

### firewalld example
```bash
firewall-cmd --permanent --add-rich-rule='rule family=ipv4 source address=<WORKER_IP_1>/32 port protocol=tcp port=4040 accept'
firewall-cmd --permanent --add-rich-rule='rule family=ipv4 source address=<WORKER_IP_1>/32 port protocol=tcp port=4041 accept'
firewall-cmd --permanent --add-rich-rule='rule family=ipv4 source address=<WORKER_IP_2>/32 port protocol=tcp port=4040 accept'
firewall-cmd --permanent --add-rich-rule='rule family=ipv4 source address=<WORKER_IP_2>/32 port protocol=tcp port=4041 accept'
firewall-cmd --reload
```
