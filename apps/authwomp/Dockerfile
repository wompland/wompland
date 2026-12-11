# Builds AuthWomp from the repository root, at a release tag:
#
#   git checkout authwomp-v1.0.0
#   docker build -f apps/authwomp/Dockerfile -t authwomp:1.0.0 .
#
# Releases are built by the app-image workflow; see deploy/README.md.
# Run it with AUTHWOMP_ISSUER set and a volume at /data for the database.

FROM node:26-slim AS build
WORKDIR /repo
# Node 25 and later ship without corepack, so install the pnpm that package.json names.
RUN npm install --global pnpm@12.10.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
COPY apps/authwomp/package.json apps/authwomp/
RUN pnpm install --frozen-lockfile --ignore-scripts --filter authwomp
COPY apps/authwomp apps/authwomp
RUN pnpm --filter authwomp build \
  && pnpm --filter authwomp deploy --prod /app \
  && cp -r apps/authwomp/dist /app/dist

FROM node:26-slim
ENV NODE_ENV=production \
    PORT=8788 \
    AUTHWOMP_DB=/data/authwomp.db
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/src ./src
COPY --from=build /app/dist ./dist
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8788
CMD ["node", "src/main.ts"]
