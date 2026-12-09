# syntax=docker/dockerfile:1

# Install production dependencies in a separate layer so the runtime image
# does not carry the npm cache or build metadata.
FROM node:22-alpine AS deps

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev


FROM node:22-alpine AS runtime

ENV NODE_ENV=production
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY --chown=node:node . .

# Uploaded student files live on a mounted volume. Creating the directory in
# the image fixes its ownership when Docker initializes an empty volume.
RUN mkdir -p /data/uploads && chown -R node:node /data/uploads

USER node
EXPOSE 5001

CMD ["node", "index.js"]
