FROM nginx:mainline-alpine3.20-slim AS production-stage

WORKDIR /usr/src/app

RUN apk add --no-cache jq gettext

RUN addgroup -g 1000 -S mygroup && \
    adduser -u 1000 -D -S -G mygroup myuser

COPY nginx.conf /etc/nginx/nginx.conf.template
COPY ssl/myip.crt /etc/nginx/myip.crt
COPY ssl/myip.key /etc/nginx/myip.key

COPY entrypoint.sh /usr/src/app/entrypoint.sh
RUN chmod +x /usr/src/app/entrypoint.sh
RUN sed -i 's/\r$//' /usr/src/app/entrypoint.sh

RUN chown -R myuser:mygroup /usr/src/app /var/cache/nginx /tmp /etc/nginx
RUN chmod -R 777 /usr/src/app /var/cache/nginx /tmp /etc/nginx

USER myuser

ENTRYPOINT ["/usr/src/app/entrypoint.sh"]

# ----------------- NODE-RED SETUP ----------------- #
FROM nodered/node-red:4.0.5 AS node-red-stage

RUN npm install node-red-contrib-opcua
RUN npm install node-red-contrib-timer
RUN npm install node-red-contrib-simple-gate

COPY flows.json /data/flows.json
COPY settings.js /data/settings.js

# ----------------- FINAL MERGED IMAGE ----------------- #
FROM alpine:latest

COPY --from=production-stage /etc/nginx /etc/nginx
COPY --from=production-stage /usr/src/app /usr/src/app

COPY --from=node-red-stage /data /data

WORKDIR /usr/src/app

EXPOSE 1880 80

CMD ["/bin/sh", "-c", "/usr/src/app/entrypoint.sh && node-red"]
