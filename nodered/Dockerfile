FROM nodered/node-red:4.0.5

# Install required palette modules during image build.
RUN npm install \
    node-red-contrib-cip-ethernet-ip \
    node-red-contrib-influxdb \
    node-red-contrib-influxdb3@1.0.5 \
    node-red-contrib-modbus \
    node-red-contrib-mongodb4@3.4.0 \
    node-red-contrib-opcua \
    node-red-contrib-postgresql@0.16.2 \
    node-red-contrib-simple-gate \
    node-red-contrib-timer \
    node-red-contrib-uibuilder \
    node-red-mongodb \
    jose

# CP12.2 palettes (disabled by default). Do not install addendum2-import or
# group2-engine here — those live in the nodered_data volume (/data/node_modules).
# group2-promotion is not installed: its load path requires omitted
# references/group2-seed and would error on every Node-RED startup.
COPY --chown=node-red:node-red \
    cp122/palettes/foundation \
    cp122/palettes/wp03-guided-0.3.4.tgz \
    cp122/palettes/wp04 \
    cp122/palettes/wp05 \
    cp122/palettes/wp06 \
    cp122/palettes/wp07 \
    cp122/palettes/wp08 \
    /opt/taaib-cp122-palettes/
RUN cd /usr/src/node-red && npm install --no-audit --no-fund --omit=dev --install-links \
    /opt/taaib-cp122-palettes/foundation \
    /opt/taaib-cp122-palettes/wp03-guided-0.3.4.tgz \
    /opt/taaib-cp122-palettes/wp04 \
    /opt/taaib-cp122-palettes/wp05 \
    /opt/taaib-cp122-palettes/wp06 \
    /opt/taaib-cp122-palettes/wp07 \
    /opt/taaib-cp122-palettes/wp08

# Copy flows and settings with write permissions for Node-RED runtime.
COPY --chown=node-red:node-red flows.json /data/flows.json
COPY --chown=node-red:node-red settings.js /data/settings.js
COPY --chown=node-red:node-red admin-auth-keycloak.js /data/admin-auth-keycloak.js
# flows_cred.json is a runtime/volume secret (gitignored) — do not COPY from git
RUN touch /data/flows_cred.json && chown node-red:node-red /data/flows_cred.json
RUN mkdir -p /data/uibuilder/preprocessing/src /data/uibuilder/plc-logic/src /data/uibuilder/dashboard/src
COPY --chown=node-red:node-red uibuilder/preprocessing/src/ /data/uibuilder/preprocessing/src/
COPY --chown=node-red:node-red uibuilder/plc-logic/src/ /data/uibuilder/plc-logic/src/
COPY --chown=node-red:node-red uibuilder/dashboard/src/ /data/uibuilder/dashboard/src/
RUN chown -R node-red:node-red /data/uibuilder
#Work in Progress
#RUN mkdir -p /data/uibuilder
#COPY plclogic /data/uibuilder/plclogic
