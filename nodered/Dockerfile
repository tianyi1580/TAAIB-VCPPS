FROM nodered/node-red:4.0.5

RUN npm install node-red-contrib-opcua
RUN npm install node-red-contrib-timer
RUN npm install node-red-contrib-uibuilder
RUN npm install node-red-contrib-simple-gate
RUN npm install node-red-mongodb

# Copy flows and settings
COPY flows.json /data/flows.json
COPY settings.js /data/settings.js
#Work in Progress
#RUN mkdir -p /data/uibuilder
#COPY plclogic /data/uibuilder/plclogic

RUN ls -R /data

# Ensure folders exist
RUN mkdir -p /data/uibuilder/preprocessing/assets
RUN mkdir -p /data/nodes

RUN ls -R /data

# Copy only the files, not the folders
COPY images/logo.png /data/uibuilder/preprocessing/assets/
COPY images/taaib_landing_page_image.png /data/uibuilder/preprocessing/assets/

COPY files/advanced-condition.html /data/nodes/
COPY files/advanced-condition.js /data/nodes/
