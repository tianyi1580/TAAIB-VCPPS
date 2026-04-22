FROM nodered/node-red:4.0.5

# Install required palette modules during image build.
RUN npm install \
    node-red-contrib-cip-ethernet-ip \
    node-red-contrib-influxdb \
    node-red-contrib-influxdb3@1.0.5 \
    node-red-contrib-modbus \
    node-red-contrib-mongodb4@3.4.0 \
    node-red-contrib-opcua \
    node-red-contrib-simple-gate \
    node-red-contrib-timer \
    node-red-contrib-uibuilder \
    node-red-mongodb

# Copy flows and settings
COPY flows.json /data/flows.json
COPY flows_cred.json /data/flows_cred.json
COPY settings.js /data/settings.js
RUN mkdir -p /data/uibuilder/preprocessing/src
COPY uibuilder/preprocessing/src/ /data/uibuilder/preprocessing/src/
RUN mkdir -p /data/uibuilder/plc-logic/src
COPY uibuilder/plc-logic/src/ /data/uibuilder/plc-logic/src/
RUN mkdir -p /data/uibuilder/dashboard/src
COPY uibuilder/dashboard/src/ /data/uibuilder/dashboard/src/
#Work in Progress
#RUN mkdir -p /data/uibuilder
#COPY plclogic /data/uibuilder/plclogic
