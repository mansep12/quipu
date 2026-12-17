FROM node:22-slim
WORKDIR /repo
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm install -g pnpm@12.25.1

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY app/package.json app/
COPY packages/alarm/package.json packages/alarm/
COPY packages/payments/package.json packages/payments/
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm --filter @levanta/app build && chown -R node:node app/.next

ENV NODE_ENV=production PORT=3100
USER node
WORKDIR /repo/app
# One long-lived process: it drives payments between requests and holds Postgres session locks.
CMD ["sh", "-c", "exec node_modules/.bin/next start -p $PORT"]
