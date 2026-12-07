FROM node:24.22.3-bookworm-slim AS build
WORKDIR /app
RUN npm install -g pnpm@11.18.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm build

FROM gcr.io/distroless/cc-debian13:debug-nonroot@sha256:05f88e288b11f6194f6f962387816daf3e8f7f2436c7a3a405695585fa8d948b
USER 0:0
# The managed AWS SDK credential process invokes the image's POSIX shell.
RUN ["/busybox/sh", "-c", "mkdir -p /bin && ln -s /busybox/sh /bin/sh"]
COPY --from=build /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
ENV NODE_ENV=production PORT=8080 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=1000:1000 /app/.next/standalone ./
COPY --from=build --chown=1000:1000 /app/.next/static ./.next/static
COPY --from=build --chown=1000:1000 /app/public ./public
COPY --chown=1000:1000 scripts/seed.mjs ./scripts/
COPY --chown=1000:1000 lib/echo/password.mjs ./lib/echo/password.mjs
COPY .neander/entrypoint.sh /entrypoint.sh
USER 1000:1000
EXPOSE 8080
ENTRYPOINT ["/busybox/sh", "/entrypoint.sh"]
CMD ["node", "server.js"]
