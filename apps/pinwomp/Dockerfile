# Builds PinWomp from the repository root, at a release tag:
#
#   git checkout pinwomp-v0.1.0
#   docker build -f apps/pinwomp/Dockerfile -t pinwomp:0.1.0 .
#
# Releases are built by the app-image workflow; see deploy/README.md.
# Run it with the OIDC_* sign-in variables and a volume at /data for the database.

FROM node:26-slim AS base
WORKDIR /repo
# Node 25 and later ship without corepack, so install the pnpm that package.json names.
RUN npm install --global pnpm@12.10.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
COPY packages packages
COPY apps/pinwomp/package.json apps/pinwomp/

FROM base AS build
RUN pnpm install --frozen-lockfile --ignore-scripts --filter pinwomp...
COPY apps/pinwomp apps/pinwomp
RUN pnpm --filter pinwomp build

# Node does not strip types from files under node_modules, so the image keeps
# the workspace layout, where @wompland/* packages are links into packages/.
FROM base AS runtime-deps
RUN pnpm install --frozen-lockfile --ignore-scripts --prod --filter pinwomp...

FROM node:26-slim
ENV NODE_ENV=production \
    PORT=8796 \
    PINWOMP_DB=/data/pinwomp.db
COPY --from=runtime-deps /repo /repo
COPY --from=build /repo/apps/pinwomp/src /repo/apps/pinwomp/src
COPY --from=build /repo/apps/pinwomp/dist /repo/apps/pinwomp/dist
WORKDIR /repo/apps/pinwomp
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8796
CMD ["node", "src/index.ts"]
