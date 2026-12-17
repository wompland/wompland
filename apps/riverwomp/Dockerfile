# Builds RiverWomp from the repository root, at a release tag:
#
#   git checkout riverwomp-v0.1.0
#   docker build -f apps/riverwomp/Dockerfile -t riverwomp:0.1.0 .
#
# Releases are built by the app-image workflow; see deploy/README.md.
# Run it with the OIDC_* sign-in variables and a volume at /data for the database.

FROM node:26-slim AS base
WORKDIR /repo
# Node 25 and later ship without corepack, so install the pnpm that package.json names.
RUN npm install --global pnpm@12.10.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
COPY packages packages
COPY apps/riverwomp/package.json apps/riverwomp/

FROM base AS build
RUN pnpm install --frozen-lockfile --ignore-scripts --filter riverwomp...
COPY apps/riverwomp apps/riverwomp
RUN pnpm --filter riverwomp build

# Node does not strip types from files under node_modules, so the image keeps
# the workspace layout, where @wompland/* packages are links into packages/.
FROM base AS runtime-deps
RUN pnpm install --frozen-lockfile --ignore-scripts --prod --filter riverwomp...

FROM node:26-slim
ENV NODE_ENV=production \
    PORT=8789 \
    RIVERWOMP_DB=/data/riverwomp.db
COPY --from=runtime-deps /repo /repo
COPY --from=build /repo/apps/riverwomp/src /repo/apps/riverwomp/src
COPY --from=build /repo/apps/riverwomp/dist /repo/apps/riverwomp/dist
COPY --from=build /repo/apps/riverwomp/public /repo/apps/riverwomp/public
# The /embed page is docs/EMBED.md.
COPY --from=build /repo/apps/riverwomp/docs /repo/apps/riverwomp/docs
WORKDIR /repo/apps/riverwomp
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8789
CMD ["node", "src/index.ts"]
