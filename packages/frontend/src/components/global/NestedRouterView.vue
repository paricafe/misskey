<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<KeepAlive :max="4">
	<Suspense :timeout="120">
		<component :is="currentPageComponent" :key="key" v-bind="currentPagePropsObj"/>

		<template #fallback>
			<MkLoading/>
		</template>
	</Suspense>
</KeepAlive>
</template>

<script lang="ts" setup>
import { computed, inject, provide, ref, shallowRef } from 'vue';
import type { Router } from '@/router.js';
import type { PathResolvedResult } from '@/lib/nirax.js';
import MkLoadingPage from '@/pages/_loading_.vue';
import { DI } from '@/di.js';

const props = defineProps<{
	router?: Router;
}>();

const _router = props.router ?? inject(DI.router);

if (_router == null) {
	throw new Error('no router provided');
}

const router = _router;

const currentDepth = inject(DI.routerCurrentDepth, 0);
provide(DI.routerCurrentDepth, currentDepth + 1);

function resolveNested(current: PathResolvedResult, d = 0): PathResolvedResult | null {
	if (d === currentDepth) {
		return current;
	} else {
		if (current.child) {
			return resolveNested(current.child, d + 1);
		} else {
			return null;
		}
	}
}

function resolveNestedCacheKey(resolved: PathResolvedResult): string {
	if (resolved.child != null) {
		const entries = Array.from(resolved.props.entries());
		if (entries.length === 0) return resolved.route.path;
		return `${resolved.route.path}?${entries.map(([k, v]) => `${k}=${String(v)}`).join('&')}`;
	}
	return router.getCurrentFullPath();
}

const current = resolveNested(router.current)!;
const currentPageComponent = shallowRef('component' in current.route ? current.route.component : MkLoadingPage);
const currentPageProps = shallowRef(current.props);
const currentPagePropsObj = computed(() => Object.fromEntries(currentPageProps.value));
const key = ref(resolveNestedCacheKey(current));

router.useListener('change', ({ resolved }) => {
	const current = resolveNested(resolved);
	if (current == null || 'redirect' in current.route) return;
	currentPageComponent.value = current.route.component;
	currentPageProps.value = current.props;
	key.value = resolveNestedCacheKey(current);
});
</script>
