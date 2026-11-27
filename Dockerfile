FROM node:24-bookworm-slim AS build

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN ONNXRUNTIME_NODE_INSTALL=skip npm ci --omit=dev && npm cache clean --force

COPY src/speech.js src/speech-worker.js ./src/
COPY scripts/prefetch-models.js ./scripts/
RUN node scripts/prefetch-models.js

FROM node:24-bookworm-slim AS runtime

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    SECURE_COOKIES=true
WORKDIR /app

COPY --from=build /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.models ./.models
COPY package.json ./
COPY src ./src
COPY public ./public

EXPOSE 8080
USER node
CMD ["node", "src/server.js"]
