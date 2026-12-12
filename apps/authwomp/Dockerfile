# Builds AuthWomp from the repository root, at a release tag:
#
#   git checkout authwomp-v1.0.0
#   docker build -f apps/authwomp/Dockerfile -t authwomp:1.0.0 .
#
# Releases are built by the app-image workflow; see deploy/README.md.
# Run it with AUTHWOMP_ISSUER set and a volume at /data for the database.

FROM node:26-slim AS base
WORKDIR /repo
# Node 25 and later ship without corepack, so install the pnpm that package.json names.
RUN npm install --global pnpm@12.10.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
COPY packages packages
COPY apps/authwomp/package.json apps/authwomp/

FROM base AS build
RUN pnpm install --frozen-lockfile --ignore-scripts --filter authwomp...
COPY apps/authwomp apps/authwomp
RUN pnpm --filter authwomp build

# Node does not strip types from files under node_modules, so the image keeps
# the workspace layout, where @wompland/* packages are links into packages/.
FROM base AS runtime-deps
RUN pnpm install --frozen-lockfile --ignore-scripts --prod --filter authwomp...

FROM node:26-slim
ENV NODE_ENV=production \
    PORT=8788 \
    AUTHWOMP_DB=/data/authwomp.db
COPY --from=runtime-deps /repo /repo
COPY --from=build /repo/apps/authwomp/src /repo/apps/authwomp/src
COPY --from=build /repo/apps/authwomp/dist /repo/apps/authwomp/dist
WORKDIR /repo/apps/authwomp
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8788
CMD ["node", "src/main.ts"]
