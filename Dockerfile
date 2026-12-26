FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=secret,id=proxy_ca \
    if [ -f /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi \
    && npm ci --no-audit --no-fund
COPY tsconfig*.json vite.config.ts index.html ./
COPY public/ public/
COPY src/ src/
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim AS runtime
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates ffmpeg libheif-examples gosu \
 && rm -rf /var/lib/apt/lists/* \
 && command -v ffmpeg && command -v ffprobe && command -v heif-convert
WORKDIR /app
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules/ node_modules/
COPY --from=build --chown=node:node /app/dist/ dist/
COPY --chmod=755 deploy/entrypoint.sh /usr/local/bin/wedding-start
ENV NODE_ENV=production PORT=10000 DATA_DIRECTORY=/data/wedding STORAGE_PROVIDER=google
EXPOSE 10000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
ENTRYPOINT ["/usr/local/bin/wedding-start"]
CMD ["node", "dist/server/index.js", "--serve-client"]
