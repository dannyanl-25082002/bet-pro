# Build reproducible del monorepo y runtime de la API.
FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10 --activate
COPY . .
RUN pnpm install --frozen-lockfile --prod=false
RUN pnpm --filter @workspace/api-server run build

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production PORT=3000
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/artifacts/api-server/dist ./artifacts/api-server/dist
COPY --from=build /app/lib/db/drizzle ./lib/db/drizzle
EXPOSE 3000
CMD ["node", "artifacts/api-server/dist/index.mjs"]
