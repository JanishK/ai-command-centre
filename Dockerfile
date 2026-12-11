# Production image: the API serves the built web app from one origin.
# Build:  docker build -t command-centre .
# Run:    see docs/DEPLOY.md (needs DATABASE_URL, ENCRYPTION_KEY, APP_ORIGIN and a persistent STORAGE_DIR)
FROM node:25-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
COPY server/prisma server/prisma
COPY server/prisma.config.ts server/
# Prisma's config needs a URL to generate the client; no connection is made at build time.
ENV DATABASE_URL=postgresql://build:build@localhost:5432/build
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:25-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4000 WEB_DIST=/app/web/dist STORAGE_DIR=/data/storage
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/* \
 && groupadd -r app && useradd -r -g app app && mkdir -p /data/storage && chown -R app:app /data
COPY --from=build --chown=app:app /app/package.json ./
COPY --from=build --chown=app:app /app/node_modules ./node_modules
COPY --from=build --chown=app:app /app/server/package.json /app/server/prisma.config.ts ./server/
COPY --from=build --chown=app:app /app/server/prisma ./server/prisma
COPY --from=build --chown=app:app /app/server/dist ./server/dist
COPY --from=build --chown=app:app /app/web/dist ./web/dist
USER app
WORKDIR /app/server
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Apply any new database migrations, then start.
CMD ["npm", "run", "start:prod"]
