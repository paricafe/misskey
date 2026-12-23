# syntax = docker/dockerfile:1.27

ARG NODE_VERSION=26.13.1-trixie

FROM --platform=$BUILDPLATFORM node:${NODE_VERSION} AS deps

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
	--mount=type=cache,target=/var/lib/apt,sharing=locked \
	rm -f /etc/apt/apt.conf.d/docker-clean \
	; echo 'Binary::apt::APT::Keep-Downloaded-Packages "true";' > /etc/apt/apt.conf.d/keep-cache \
	&& apt-get update \
	&& apt-get install -yqq --no-install-recommends \
	build-essential

WORKDIR /misskey

COPY --link ["pnpm-lock.yaml", "pnpm-workspace.yaml", "package.json", "./"]
COPY --link ["patches", "./patches"]
COPY --link ["packages/backend/package.json", "./packages/backend/"]
COPY --link ["packages/mastodon-compat/package.json", "./packages/mastodon-compat/"]
COPY --link ["packages/frontend-shared/package.json", "./packages/frontend-shared/"]
COPY --link ["packages/frontend/package.json", "./packages/frontend/"]
COPY --link ["packages/frontend-embed/package.json", "./packages/frontend-embed/"]
COPY --link ["packages/frontend-builder/package.json", "./packages/frontend-builder/"]
COPY --link ["packages/pakki/package.json", "./packages/pakki/"]
COPY --link ["packages/i18n/package.json", "./packages/i18n/"]
COPY --link ["packages/icons-subsetter/package.json", "./packages/icons-subsetter/"]
COPY --link ["packages/sw/package.json", "./packages/sw/"]
COPY --link ["packages/misskey-js/package.json", "./packages/misskey-js/"]
COPY --link ["packages/misskey-reversi/package.json", "./packages/misskey-reversi/"]
COPY --link ["packages/misskey-bubble-game/package.json", "./packages/misskey-bubble-game/"]

ARG NODE_ENV=production

RUN --mount=type=cache,target=/root/.npm,sharing=locked \
	node -e "console.log(JSON.parse(require('node:fs').readFileSync('./package.json')).packageManager)" | xargs npm install -g

RUN --mount=type=cache,target=/root/.local/share/pnpm/store,sharing=locked \
	pnpm i --frozen-lockfile --aggregate-output

FROM deps AS shared-libs

COPY --link ["scripts/build-pre.mjs", "./scripts/"]
COPY --link ["packages/mastodon-compat", "./packages/mastodon-compat"]
COPY --link ["packages/misskey-js", "./packages/misskey-js"]
COPY --link ["packages/misskey-reversi", "./packages/misskey-reversi"]
COPY --link ["packages/misskey-bubble-game", "./packages/misskey-bubble-game"]

RUN pnpm build-pre \
	&& pnpm --filter @pari/mastodon-compat --filter misskey-js --filter misskey-reversi --filter misskey-bubble-game build

FROM shared-libs AS shared

COPY --link ["locales", "./locales"]
COPY --link ["packages/i18n", "./packages/i18n"]

RUN pnpm --filter i18n build

FROM shared AS backend-builder

COPY --link ["packages/backend/rolldown.config.ts", "packages/backend/tsconfig.json", "./packages/backend/"]
COPY --link ["packages/backend/lib", "./packages/backend/lib"]
COPY --link ["packages/backend/src", "./packages/backend/src"]

RUN pnpm --filter backend build

FROM shared AS frontend-builder

COPY --link ["packages/backend/assets", "./packages/backend/assets"]
COPY --link ["packages/frontend-shared", "./packages/frontend-shared"]
COPY --link ["packages/frontend-builder", "./packages/frontend-builder"]
COPY --link ["packages/icons-subsetter", "./packages/icons-subsetter"]
COPY --link ["packages/frontend", "./packages/frontend"]

RUN pnpm --filter icons-subsetter build && pnpm --filter frontend build

FROM shared AS frontend-embed-builder

COPY --link ["packages/backend/assets", "./packages/backend/assets"]
COPY --link ["packages/frontend-shared", "./packages/frontend-shared"]
COPY --link ["packages/frontend-builder", "./packages/frontend-builder"]
COPY --link ["packages/icons-subsetter", "./packages/icons-subsetter"]
COPY --link ["packages/frontend-embed", "./packages/frontend-embed"]

RUN pnpm --filter icons-subsetter build && pnpm --filter frontend-embed build

FROM shared AS pakki-builder

COPY --link ["packages/frontend-shared", "./packages/frontend-shared"]
COPY --link ["packages/icons-subsetter", "./packages/icons-subsetter"]
COPY --link ["packages/pakki", "./packages/pakki"]

RUN pnpm --filter icons-subsetter build && pnpm --filter pakki build

FROM shared AS sw-builder

COPY --link ["packages/frontend-shared", "./packages/frontend-shared"]
COPY --link ["packages/sw", "./packages/sw"]

RUN pnpm --filter sw build

FROM --platform=$TARGETPLATFORM node:${NODE_VERSION} AS target-builder

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
	--mount=type=cache,target=/var/lib/apt,sharing=locked \
	rm -f /etc/apt/apt.conf.d/docker-clean \
	; echo 'Binary::apt::APT::Keep-Downloaded-Packages "true";' > /etc/apt/apt.conf.d/keep-cache \
	&& apt-get update \
	&& apt-get install -yqq --no-install-recommends \
	build-essential

WORKDIR /misskey

COPY --link ["pnpm-lock.yaml", "pnpm-workspace.yaml", "package.json", "./"]
COPY --link ["patches", "./patches"]
COPY --link ["packages/backend/package.json", "./packages/backend/"]
COPY --link ["packages/mastodon-compat/package.json", "./packages/mastodon-compat/"]
COPY --link ["packages/misskey-js/package.json", "./packages/misskey-js/"]
COPY --link ["packages/misskey-reversi/package.json", "./packages/misskey-reversi/"]
COPY --link ["packages/misskey-bubble-game/package.json", "./packages/misskey-bubble-game/"]

ARG NODE_ENV=production

RUN --mount=type=cache,target=/root/.npm,sharing=locked \
	node -e "console.log(JSON.parse(require('node:fs').readFileSync('./package.json')).packageManager)" | xargs npm install -g

RUN --mount=type=cache,target=/root/.local/share/pnpm/store,sharing=locked \
	pnpm i --frozen-lockfile --prod --aggregate-output

FROM --platform=$TARGETPLATFORM node:${NODE_VERSION}-slim AS runner

ARG UID="991"
ARG GID="991"

ENV PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=false

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
	--mount=type=cache,target=/var/lib/apt,sharing=locked \
	rm -f /etc/apt/apt.conf.d/docker-clean \
	; echo 'Binary::apt::APT::Keep-Downloaded-Packages "true";' > /etc/apt/apt.conf.d/keep-cache \
	&& apt-get update \
	&& apt-get install -y --no-install-recommends \
	ffmpeg tini curl libjemalloc-dev libjemalloc2 \
	&& ln -s /usr/lib/$(uname -m)-linux-gnu/libjemalloc.so.2 /usr/local/lib/libjemalloc.so \
	&& groupadd -g "${GID}" misskey \
	&& useradd -l -u "${UID}" -g "${GID}" -m -d /misskey misskey \
	&& find / -type d -path /sys -prune -o -type d -path /proc -prune -o -type f -perm /u+s -ignore_readdir_race -exec chmod u-s {} \; \
	&& find / -type d -path /sys -prune -o -type d -path /proc -prune -o -type f -perm /g+s -ignore_readdir_race -exec chmod g-s {} \;

RUN --mount=type=bind,source=package.json,target=/tmp/package.json \
	--mount=type=cache,target=/root/.npm,sharing=locked \
	node -e "console.log(JSON.parse(require('node:fs').readFileSync('/tmp/package.json')).packageManager)" | xargs npm install -g

USER misskey
WORKDIR /misskey

COPY --link --chown=misskey:misskey --from=target-builder /misskey/node_modules ./node_modules
COPY --link --chown=misskey:misskey --from=target-builder /misskey/packages/backend/node_modules ./packages/backend/node_modules
COPY --link --chown=misskey:misskey --from=target-builder /misskey/packages/mastodon-compat/node_modules ./packages/mastodon-compat/node_modules
COPY --link --chown=misskey:misskey --from=target-builder /misskey/packages/misskey-js/node_modules ./packages/misskey-js/node_modules
COPY --link --chown=misskey:misskey --from=target-builder /misskey/packages/misskey-reversi/node_modules ./packages/misskey-reversi/node_modules
COPY --link --chown=misskey:misskey --from=target-builder /misskey/packages/misskey-bubble-game/node_modules ./packages/misskey-bubble-game/node_modules

COPY --link --chown=misskey:misskey packages/backend/assets ./packages/backend/assets
COPY --link --chown=misskey:misskey packages/frontend/assets ./packages/frontend/assets
COPY --link --chown=misskey:misskey packages/backend/src/server/assets ./packages/backend/src/server/assets
COPY --link --chown=misskey:misskey healthcheck.sh package.json pnpm-workspace.yaml ./
COPY --link --chown=misskey:misskey scripts/start.mjs ./scripts/
COPY --link --chown=misskey:misskey packages/backend/ormconfig.js ./packages/backend/
COPY --link --chown=misskey:misskey packages/backend/scripts ./packages/backend/scripts
COPY --link --chown=misskey:misskey packages/backend/package.json ./packages/backend/
COPY --link --chown=misskey:misskey packages/mastodon-compat/package.json ./packages/mastodon-compat/
COPY --link --chown=misskey:misskey packages/i18n/package.json ./packages/i18n/
COPY --link --chown=misskey:misskey packages/misskey-js/package.json ./packages/misskey-js/
COPY --link --chown=misskey:misskey packages/misskey-reversi/package.json ./packages/misskey-reversi/
COPY --link --chown=misskey:misskey packages/misskey-bubble-game/package.json ./packages/misskey-bubble-game/

COPY --link --chown=misskey:misskey packages/backend/migration ./packages/backend/migration
COPY --link --chown=misskey:misskey --from=shared-libs /misskey/built/meta.json ./built/meta.json
COPY --link --chown=misskey:misskey --from=shared-libs /misskey/packages/mastodon-compat/dist ./packages/mastodon-compat/dist
COPY --link --chown=misskey:misskey --from=shared-libs /misskey/packages/misskey-js/built ./packages/misskey-js/built
COPY --link --chown=misskey:misskey --from=shared-libs /misskey/packages/misskey-reversi/built ./packages/misskey-reversi/built
COPY --link --chown=misskey:misskey --from=shared-libs /misskey/packages/misskey-bubble-game/built ./packages/misskey-bubble-game/built
COPY --link --chown=misskey:misskey --from=shared /misskey/built/_frontend_dist_ ./built/_frontend_dist_
COPY --link --chown=misskey:misskey --from=shared /misskey/packages/i18n/built ./packages/i18n/built

COPY --link --chown=misskey:misskey --from=frontend-builder /misskey/built/_frontend_vite_ ./built/_frontend_vite_
COPY --link --chown=misskey:misskey --from=frontend-embed-builder /misskey/built/_frontend_embed_vite_ ./built/_frontend_embed_vite_
COPY --link --chown=misskey:misskey --from=pakki-builder /misskey/built/_pakki_vite_ ./built/_pakki_vite_
COPY --link --chown=misskey:misskey --from=sw-builder /misskey/built/_sw_dist_ ./built/_sw_dist_
COPY --link --chown=misskey:misskey --from=backend-builder /misskey/packages/backend/built ./packages/backend/built

ENV LD_PRELOAD=/usr/local/lib/libjemalloc.so
ENV NODE_ENV=production
HEALTHCHECK --interval=5s --retries=20 CMD ["/bin/bash", "/misskey/healthcheck.sh"]
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "scripts/start.mjs", "--migrate"]
