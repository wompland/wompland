# Builds SiteWomp from the repository root, at a release tag:
#
#   git checkout sitewomp-v1.0.0
#   docker build -f apps/sitewomp/Dockerfile -t sitewomp:1.0.0 .
#
# Releases are built by the app-image workflow; see deploy/README.md.
# The image has two programs: SiteWomp, and with `node src/builder/index.ts` its builder.
# deploy/compose.yaml runs both.

FROM node:26-slim AS base
WORKDIR /repo
# Node 25 and later ship without corepack, so install the pnpm that package.json names.
RUN npm install --global pnpm@12.10.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
COPY packages packages
COPY apps/sitewomp/package.json apps/sitewomp/

FROM base AS build
RUN pnpm install --frozen-lockfile --ignore-scripts --filter sitewomp...
COPY apps/sitewomp apps/sitewomp
RUN pnpm --filter sitewomp build

# Node does not strip types from files under node_modules, so the image keeps
# the workspace layout, where @wompland/* packages are links into packages/.
FROM base AS runtime-deps
RUN pnpm install --frozen-lockfile --ignore-scripts --prod --filter sitewomp...

FROM node:26-slim
ENV NODE_ENV=production \
    PORT=8794 \
    SITEWOMP_DATA=/data \
    SITEWOMP_WORKSPACE=/workspace
# SiteWomp needs git and ssh for the repositories of sites.
RUN apt-get update \
 && apt-get install --yes --no-install-recommends ca-certificates git openssh-client \
 && rm -rf /var/lib/apt/lists/*
COPY --from=runtime-deps /repo /repo
COPY --from=build /repo/apps/sitewomp/src /repo/apps/sitewomp/src
COPY --from=build /repo/apps/sitewomp/dist /repo/apps/sitewomp/dist
WORKDIR /repo/apps/sitewomp
# The code of sites runs as the second user, which src/builder/isolated-builds.ts names by its number.
RUN mkdir /data /workspace && chown node:node /data /workspace \
 && useradd --uid 1001 --no-create-home --home-dir /tmp/home site
USER node
VOLUME /data /workspace
EXPOSE 8794
CMD ["node", "src/index.ts"]
