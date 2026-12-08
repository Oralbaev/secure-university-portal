# syntax=docker/dockerfile:1

FROM node:22-alpine AS build

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# Same-origin API path: the edge proxies /api to the backend service.
ARG VITE_API_URL=/api
ENV VITE_API_URL=$VITE_API_URL

RUN npm run build


FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime

# The nginx config is mounted by compose; only the built assets are baked in.
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 8080
