FROM node:22-alpine AS frontend-build
WORKDIR /src
COPY frontend/package.json frontend/package-lock.json ./frontend/
WORKDIR /src/frontend
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM nginx:1.27-alpine
RUN apk add --no-cache certbot openssl gettext-envsubst
COPY deploy/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY deploy/nginx-entrypoint.sh /usr/local/bin/sdi-nginx-entrypoint
COPY --from=frontend-build /src/frontend/dist/frontend/browser/ /usr/share/nginx/html/
RUN chmod +x /usr/local/bin/sdi-nginx-entrypoint
ENTRYPOINT ["/usr/local/bin/sdi-nginx-entrypoint"]
