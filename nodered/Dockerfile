FROM nodered/node-red:4.0.5

RUN npm install node-red-contrib-opcua
RUN npm install node-red-contrib-timer
RUN npm install node-red-contrib-uibuilder
RUN npm install node-red-contrib-simple-gate
RUN npm install node-red-contrib-mongodb4
RUN npm install node-red-contrib-influxdb
RUN npm install node-red-contrib-cip-ethernet-ip
RUN npm install node-red-contrib-opcua
RUN npm install node-red-contrib-modbus

# Copy flows and settings
COPY flows.json /data/flows.json
COPY settings.js /data/settings.js
#Work in Progress
#RUN mkdir -p /data/uibuilder
#COPY plclogic /data/uibuilder/plclogic
