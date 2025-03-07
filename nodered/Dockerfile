FROM nodered/node-red:4.0.5

RUN npm install node-red-contrib-opcua
RUN npm install node-red-contrib-timer
RUN npm install node-red-contrib-simple-gate
RUN npm install node-red-contrib-uibuilder

# Copy flows and settings
COPY flows.json /data/flows.json
COPY settings.js /data/settings.js
COPY plclogic /data/uibuilder/plclogic
