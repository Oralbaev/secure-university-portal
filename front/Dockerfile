# syntax=docker/dockerfile:1

FROM node:22-alpine@sha256:4e5e4d771c83a7427bf92fa7706b43a3bb0e0374ff2583319a4af2e46e05e694 AS build

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# Same-origin API path: the edge proxies /api to the backend service.
ARG VITE_API_URL=/api
ENV VITE_API_URL=$VITE_API_URL

RUN npm run build


FROM nginxinc/nginx-unprivileged:stable-alpine@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03 AS runtime

# The static web proxy does not use the optional, version-locked modules.
USER root
RUN apk del nginx-module-geoip nginx-module-image-filter nginx-module-njs nginx-module-xslt \
    && apk add --no-cache 'nginx>=1.30.8-r2' \
    && apk upgrade --no-cache

# The nginx config is mounted by compose; only the built assets are baked in.
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 8080
USER nginx
