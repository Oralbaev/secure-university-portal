# syntax=docker/dockerfile:1

# Install production dependencies in a separate layer so the runtime image
# does not carry the npm cache or build metadata.
FROM node:22-alpine@sha256:4e5e4d771c83a7427bf92fa7706b43a3bb0e0374ff2583319a4af2e46e05e694 AS deps

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev


FROM node:22-alpine@sha256:4e5e4d771c83a7427bf92fa7706b43a3bb0e0374ff2583319a4af2e46e05e694 AS runtime

ENV NODE_ENV=production
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY --chown=node:node . .

# Uploaded student files live on a mounted volume. Creating the directory in
# the image fixes its ownership when Docker initializes an empty volume.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
    && mkdir -p /data/uploads && chown -R node:node /data/uploads

USER node
EXPOSE 5001

CMD ["node", "index.js"]
