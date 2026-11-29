FROM node:24-bookworm-slim AS build
WORKDIR /src
COPY . .
RUN npm install && npm run build
FROM nginx:alpine
COPY --from=build /src/dist/ /usr/share/nginx/html/
COPY deploy/docker-nginx.conf /etc/nginx/templates/default.conf.template
