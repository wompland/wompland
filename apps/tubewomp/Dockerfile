# Builds TubeWomp from the repository root, at a release tag:
#
#   git checkout tubewomp-v1.2.0
#   docker build -f apps/tubewomp/Dockerfile -t tubewomp:1.2.0 .
#
# Releases are built by the app-image workflow; see deploy/README.md.
# Run it with the OIDC_* sign-in variables and a volume at /data for the database.

FROM node:26-slim AS base
WORKDIR /repo
# Node 25 and later ship without corepack, so install the pnpm that package.json names.
RUN npm install --global pnpm@12.10.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
COPY packages packages
COPY apps/tubewomp/package.json apps/tubewomp/

FROM base AS build
RUN pnpm install --frozen-lockfile --ignore-scripts --filter tubewomp...
COPY apps/tubewomp apps/tubewomp
RUN pnpm --filter tubewomp build

# Node does not strip types from files under node_modules, so the image keeps
# the workspace layout, where @wompland/* packages are links into packages/.
FROM base AS runtime-deps
RUN pnpm install --frozen-lockfile --ignore-scripts --prod --filter tubewomp...

FROM node:26-slim
ENV NODE_ENV=production \
    PORT=8787 \
    TUBEWOMP_DB=/data/tubewomp.db
COPY --from=runtime-deps /repo /repo
COPY --from=build /repo/apps/tubewomp/src /repo/apps/tubewomp/src
COPY --from=build /repo/apps/tubewomp/dist /repo/apps/tubewomp/dist
WORKDIR /repo/apps/tubewomp
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8787
CMD ["node", "src/main.ts"]
