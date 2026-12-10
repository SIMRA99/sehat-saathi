# Build stage: install everything, build the React client and bundle the server.
# Node 22+ is needed for the built-in WebSocket used by realtime speech-to-text.
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json vite.config.ts ./
COPY server ./server
COPY client ./client
# The release gate: a failing safety rehearsal (or any test) stops the deploy.
RUN npm test
RUN npm run build

# Runtime stage: only the bundled server and the static client (no node_modules).
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0
COPY --from=build /app/dist-server ./dist-server
COPY --from=build /app/client/dist ./client/dist
# Original photos (only used when PHOTO_STORE_DIR=/data/photos). A new named volume copies this ownership.
RUN mkdir -p /data/photos && chown node:node /data/photos
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "dist-server/index.cjs"]
