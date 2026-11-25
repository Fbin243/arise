FROM oven/bun:1.4-debian AS build
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile && bun run build

FROM oven/bun:1.4-debian
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates curl \
  && curl -fsSL https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -o /usr/local/bin/cloudflared \
  && chmod +x /usr/local/bin/cloudflared \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app /app
ENV ARISE_HOME=/data ARISE_HOST=0.0.0.0 ARISE_PORT=7777 ARISE_TUNNEL=none
VOLUME ["/data", "/workspaces"]
EXPOSE 7777
CMD ["bun", "packages/server/src/boot/main.ts"]
