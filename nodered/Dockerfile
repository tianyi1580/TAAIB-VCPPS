FROM nodered/node-red:4.0.5

RUN npm install node-red-contrib-opcua
RUN npm install node-red-contrib-timer
RUN npm install node-red-contrib-simple-gate
# Copy flows and settings
COPY flows.json /data/flows.json
COPY settings.js /data/settings.js

#FROM nginx:mainline-alpine3.20-slim AS production-stage
## Set working directory
#WORKDIR /usr/src/app
## Install jq
#RUN apk add --no-cache jq
## Install gettext for envsubst
#RUN apk add --no-cache gettext
#
#RUN addgroup -g 1000 -S mygroup && \
#    adduser -u 1000 -D -S -G mygroup myuser
#
#COPY nginx.conf /etc/nginx/nginx.conf.template
#
#COPY ssl/myip.crt /etc/nginx/myip.crt
#COPY ssl/myip.key /etc/nginx/myip.key
## Copy the entrypoint script and make it executable
#
#COPY entrypoint.sh /usr/src/app/entrypoint.sh
#RUN chmod +x /usr/src/app/entrypoint.sh
#RUN sed -i 's/\r$//' /usr/src/app/entrypoint.sh
#
## Change the ownership of the /usr/src/app, /var/cache/nginx and /tmp directories to the non-root user
#RUN chown -R myuser:mygroup /usr/src/app /var/cache/nginx /tmp /etc/nginx
## Give the myuser/mygroup/other read/write/execute permissions to the /usr/src/app, /var/cache/nginx and /tmp directories
#RUN chmod -R 777 /usr/src/app /var/cache/nginx /tmp /etc/nginx
## Switch to the non-root user
#USER myuser
## Set the entrypoint
#ENTRYPOINT ["/usr/src/app/entrypoint.sh"]
