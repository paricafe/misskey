<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div class="_pageContainer" :class="$style.root">
	<KeepAlive :max="prefer.s.numberOfPageCache">
		<Suspense :timeout="120">
			<component :is="currentPageComponent" :key="key" v-bind="currentPagePropsObj"/>

			<template #fallback>
				<MkLoading/>
			</template>
		</Suspense>
	</KeepAlive>
</div>
</template>

<script lang="ts" setup>
import { computed, inject, provide, ref, shallowRef } from 'vue';
import type { Router } from '@/router.js';
import type { PathResolvedResult } from '@/lib/nirax.js';
import { prefer } from '@/preferences.js';
import MkLoadingPage from '@/pages/_loading_.vue';
import { DI } from '@/di.js';
import { randomId } from '@/utility/random-id.js';
import { deepEqual } from '@/utility/deep-equal.js';

const props = defineProps<{
	router?: Router;
}>();

const _router = props.router ?? inject(DI.router);

if (_router == null) {
	throw new Error('no router provided');
}

const router = _router;

const viewId = randomId();
provide(DI.viewId, viewId);

const currentDepth = inject(DI.routerCurrentDepth, 0);
provide(DI.routerCurrentDepth, currentDepth + 1);

function resolveViewCacheKey(resolved: PathResolvedResult): string {
	if (resolved.child != null) {
		const entries = Array.from(resolved.props.entries());
		if (entries.length === 0) return resolved.route.path;
		return `${resolved.route.path}?${entries.map(([k, v]) => `${k}=${String(v)}`).join('&')}`;
	}
	return router.getCurrentFullPath();
}

const current = router.current;
const currentPageComponent = shallowRef('component' in current.route ? current.route.component : MkLoadingPage);
const currentPageProps = shallowRef(current.props);
const currentPagePropsObj = computed(() => Object.fromEntries(currentPageProps.value));
let currentRoutePath = current.route.path;
const key = ref(resolveViewCacheKey(current));

router.useListener('change', ({ resolved }) => {
	if (resolved == null || 'redirect' in resolved.route) return;
	if (resolved.route.path === currentRoutePath && deepEqual(resolved.props, currentPageProps.value)) return;

	currentPageComponent.value = resolved.route.component;
	currentPageProps.value = resolved.props;
	key.value = resolveViewCacheKey(resolved);
	currentRoutePath = resolved.route.path;
});
</script>

<style lang="scss" module>
@keyframes pageEnter {
	from {
		opacity: 0;
	}
	to {
		opacity: 1;
	}
}

.root {
	height: 100%;
	background-color: var(--MI_THEME-bg);

	contain: size style paint !important;

	> * {
		animation: pageEnter var(--MI-dur-fast) var(--MI-ease-out);
	}
}
</style>
