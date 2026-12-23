# Builds ReaderWomp from the repository root, at a release tag:
#
#   git checkout readerwomp-v0.1.0
#   docker build -f apps/readerwomp/Dockerfile -t readerwomp:0.1.0 .
#
# Releases are built by the app-image workflow; see deploy/README.md.
# Run it with the OIDC_* sign-in variables and a volume at /data for the database.

FROM node:26-slim AS base
WORKDIR /repo
# Node 25 and later ship without corepack, so install the pnpm that package.json names.
RUN npm install --global pnpm@12.10.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
COPY packages packages
COPY apps/readerwomp/package.json apps/readerwomp/

FROM base AS build
RUN pnpm install --frozen-lockfile --ignore-scripts --filter readerwomp...
COPY apps/readerwomp apps/readerwomp
RUN pnpm --filter readerwomp build

# Node does not strip types from files under node_modules, so the image keeps
# the workspace layout, where @wompland/* packages are links into packages/.
FROM base AS runtime-deps
RUN pnpm install --frozen-lockfile --ignore-scripts --prod --filter readerwomp...

FROM node:26-slim
ENV NODE_ENV=production \
    PORT=8793 \
    READERWOMP_DB=/data/readerwomp.db
COPY --from=runtime-deps /repo /repo
COPY --from=build /repo/apps/readerwomp/src /repo/apps/readerwomp/src
COPY --from=build /repo/apps/readerwomp/dist /repo/apps/readerwomp/dist
WORKDIR /repo/apps/readerwomp
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8793
CMD ["node", "src/index.ts"]
