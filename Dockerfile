FROM python:3.12-slim-bookworm AS app

WORKDIR /app

ENV PNPM_HOME=/pnpm
ENV PATH="/root/.local/bin:${PNPM_HOME}:${PATH}"

RUN apt-get update \
  && apt-get install -y --no-install-recommends curl ca-certificates ffmpeg gnupg tzdata \
  && rm -rf /var/lib/apt/lists/*

RUN curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
  && apt-get update \
  && apt-get install -y --no-install-recommends nodejs \
  && rm -rf /var/lib/apt/lists/*

RUN corepack enable && corepack prepare pnpm@9.15.9 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/client-sdk/package.json packages/client-sdk/package.json
COPY packages/docs/package.json packages/docs/package.json
COPY packages/web/package.json packages/web/package.json
COPY packages/server/package.json packages/server/package.json

RUN pnpm install --frozen-lockfile

COPY . .

RUN pnpm --filter @sanguinius/sabio-client-sdk build \
  && pnpm --filter @sanguinius/sabio-web build \
  && pnpm --filter @sanguinius/sabio-docs build \
  && mkdir -p /mnt/agent/share /mnt/agent/workflow

ENV NODE_ENV=production
ENV TZ=Asia/Shanghai
RUN ln -snf /usr/share/zoneinfo/$TZ /etc/localtime \
  && echo $TZ > /etc/timezone
EXPOSE 3100

CMD ["pnpm", "--filter", "@sanguinius/sabio-server", "exec", "tsx", "src/index.ts"]
