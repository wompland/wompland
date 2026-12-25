#!/bin/sh
# Tests the builds that keep sites apart, in a container with the rights that deploy/compose.yaml gives.
set -eu
repo=$(cd "$(dirname "$0")/../../.." && pwd)
exec docker run --rm --init --user root \
  --cap-drop ALL --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add FOWNER \
  --cap-add KILL --cap-add SETGID --cap-add SETUID \
  --security-opt no-new-privileges --memory 550m --pids-limit 512 \
  --read-only --volume /tmp --volume /workspaces \
  --env BUILDER_ALONE=1 --volume "$repo:/repo:ro" --workdir /repo/apps/sitewomp \
  node:26-slim node test/isolated-builds.test.ts
