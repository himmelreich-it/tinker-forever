# One image for both processes: the web server (default) and the worker
# (`node src/worker/main.ts`). Node runs the TypeScript directly.
FROM node:26-slim AS deps
WORKDIR /app
RUN npm install -g pnpm@12.26.0
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
RUN pnpm build

FROM deps AS prod-deps
RUN pnpm install --frozen-lockfile --prod

FROM node:26-slim
ENV NODE_ENV=production TZ=UTC
WORKDIR /app
COPY package.json ./
COPY --from=prod-deps /app/node_modules ./node_modules
COPY migrations ./migrations
COPY src ./src
COPY --from=build /app/dist/web ./dist/web
USER node
EXPOSE 8095
CMD ["node", "src/server/main.ts"]
