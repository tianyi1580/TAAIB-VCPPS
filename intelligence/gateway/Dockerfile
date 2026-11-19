FROM node:20-alpine AS frontend-build

WORKDIR /app/frontend

COPY frontend/package*.json ./
RUN npm ci

COPY frontend/ ./

ARG VITE_APP_BASE_PATH=/intelligence/
ENV VITE_APP_BASE_PATH=${VITE_APP_BASE_PATH}
ARG VITE_API_BASE_URL=/intelligence
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
ARG VITE_TRUST_GATEWAY_IDENTITY=false
ENV VITE_TRUST_GATEWAY_IDENTITY=${VITE_TRUST_GATEWAY_IDENTITY}
ARG VITE_ENABLE_MANUAL_TENANT_FALLBACK=true
ENV VITE_ENABLE_MANUAL_TENANT_FALLBACK=${VITE_ENABLE_MANUAL_TENANT_FALLBACK}
ARG VITE_ENABLE_DEV_FALLBACK_DATA=false
ENV VITE_ENABLE_DEV_FALLBACK_DATA=${VITE_ENABLE_DEV_FALLBACK_DATA}

RUN npm run build

FROM nginx:1.30.7-alpine

# envsubst on start → /etc/nginx/conf.d/default.conf (EDGE_ACCESS_* from compose)
COPY intelligence/gateway/templates/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=frontend-build /app/frontend/dist /usr/share/nginx/html/intelligence

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
