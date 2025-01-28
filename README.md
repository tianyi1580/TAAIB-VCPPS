# BaSyx TAAIB Setup

This is the BaSyx setup for the TAAIB plattform. The only prerequisite is to have Docker installed on your device.

## How to run the containers

1. Open a terminal in the root directory of this repository.
2. Run the following command to start the containers:
 
```bash
docker-compose up -d
```

## Access the containers

- **BaSyx AAS Web UI**: [http://localhost:3000](http://localhost:3000)
- **InfluxDB**: [http://localhost:8086](http://localhost:8086)
  > Username: `admin`
  > Password: `influxpassword`
- **Grafana**: [http://localhost:3001](http://localhost:3001)
  > Username: `admin`
  > Password: `grafanapassword`
- **Streamsheet**: [http://localhost:8084](http://localhost:8084)
  > Username: `admin`
  > Password: `1234`
- **MongoDB Express**: [http://localhost:8085](http://localhost:8085)
- **Node-RED**: [http://localhost:1880](http://localhost:1880)
- **Frontend/Dashboard**: [http://localhost:8080](http://localhost:5173)

## Include your own Asset Administration Shells

To include your own Asset Administration Shells, you can either put them in the `aas` folder or upload them via the BaSyx AAS Web UI.

## Manually import the Streamsheets

If the TAAIB Simulation dashboard is not shown automatically, click on the down-arrow on the top right and import the "TAAIB Simulation Dashboard.json" in the demonstrator/streamsheet folder
