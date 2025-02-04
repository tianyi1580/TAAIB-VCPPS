FROM nginx:mainline-alpine3.20-slim AS production-stage

WORKDIR /usr/src/app

# Install necessary packages
RUN apk add --no-cache jq gettext

# Create a non-root user
RUN addgroup -g 1000 -S mygroup && \
    adduser -u 1000 -D -S -G mygroup myuser

# Copy Nginx configuration
COPY nginx.conf /etc/nginx/nginx.conf.template

# Copy SSL certificates
COPY ssl/myip.crt /etc/nginx/myip.crt
COPY ssl/myip.key /etc/nginx/myip.key

# Copy entrypoint script
COPY entrypoint.sh /usr/src/app/entrypoint.sh
RUN chmod +x /usr/src/app/entrypoint.sh
RUN sed -i 's/\r$//' /usr/src/app/entrypoint.sh

# Change ownership and permissions
RUN chown -R myuser:mygroup /usr/src/app /var/cache/nginx /tmp /etc/nginx
RUN chmod -R 777 /usr/src/app /var/cache/nginx /tmp /etc/nginx

# Set non-root user
USER myuser

# Expose Nginx port
EXPOSE 80

# Use correct entrypoint script
ENTRYPOINT ["/usr/src/app/entrypoint.sh"]

# ---- NODE-RED STAGE ----
FROM nodered/node-red:4.0.5 AS node-red-stage

RUN npm install node-red-contrib-opcua
RUN npm install node-red-contrib-timer
RUN npm install node-red-contrib-simple-gate

COPY flows.json /data/flows.json
COPY settings.js /data/settings.js

# ---- FINAL MERGED IMAGE ----
FROM alpine:latest

# Copy Nginx and Node-RED files
COPY --from=production-stage /etc/nginx /etc/nginx
COPY --from=production-stage /usr/src/app /usr/src/app
COPY --from=node-red-stage /data /data

WORKDIR /usr/src/app

# Ensure necessary tools are installed
RUN apk add --no-cache nginx gettext jq

# Expose necessary ports
EXPOSE 1880 80

# Start both Nginx and Node-RED
CMD ["/bin/sh", "-c", "/usr/src/app/entrypoint.sh && node-red"]
