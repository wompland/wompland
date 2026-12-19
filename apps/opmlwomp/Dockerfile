# Builds OpmlWomp from the repository root, at a release tag:
#
#   git checkout opmlwomp-v0.1.0
#   docker build -f apps/opmlwomp/Dockerfile -t opmlwomp:0.1.0 .
#
# Releases are built by the app-image workflow; see deploy/README.md.
# Run it with the OIDC_* sign-in variables and a volume at /data for the database.

FROM node:26-slim AS base
WORKDIR /repo
# Node 25 and later ship without corepack, so install the pnpm that package.json names.
RUN npm install --global pnpm@12.10.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
COPY packages packages
COPY apps/opmlwomp/package.json apps/opmlwomp/

FROM base AS build
RUN pnpm install --frozen-lockfile --ignore-scripts --filter opmlwomp...
COPY apps/opmlwomp apps/opmlwomp
RUN pnpm --filter opmlwomp build

# Node does not strip types from files under node_modules, so the image keeps
# the workspace layout, where @wompland/* packages are links into packages/.
FROM base AS runtime-deps
RUN pnpm install --frozen-lockfile --ignore-scripts --prod --filter opmlwomp...

FROM node:26-slim
ENV NODE_ENV=production \
    PORT=8791 \
    OPMLWOMP_DB=/data/opmlwomp.db
COPY --from=runtime-deps /repo /repo
COPY --from=build /repo/apps/opmlwomp/src /repo/apps/opmlwomp/src
COPY --from=build /repo/apps/opmlwomp/dist /repo/apps/opmlwomp/dist
WORKDIR /repo/apps/opmlwomp
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8791
CMD ["node", "src/index.ts"]
