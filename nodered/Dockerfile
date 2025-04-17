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

RUN mkdir -p /data/uibuilder
RUN mkdir -p /data/uibuilder/preprocessing
RUN mkdir -p /data/uibuilder/preprocessing/assets


RUN mkdir -p /data/nodes


COPY images/logo.png /data/uibuilder/preprocessing/assets/logo.png
COPY images/taaib_landing_page_image.png /data/uibuilder/preprocessing/assets/taaib_landing_page_image.png

COPY files/advanced-condition.html /data/nodes/advanced-condition.html
COPY files/advanced-condition.js /data/nodes/advanced-condition.js
