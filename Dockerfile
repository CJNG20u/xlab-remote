FROM node:24-bookworm-slim AS build
WORKDIR /src
COPY . .
RUN npm install && npm run build
FROM nginx:alpine
COPY --from=build /src/dist/ /usr/share/nginx/html/
RUN apk add --no-cache python3 ca-certificates
COPY deploy/docker-nginx.conf deploy/gateway_devices.py /app/
COPY --chmod=755 deploy/20-xlab-gateway.sh /docker-entrypoint.d/20-xlab-gateway.sh
