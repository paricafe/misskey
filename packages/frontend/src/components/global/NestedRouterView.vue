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
import { computed, inject, onActivated, provide, ref, shallowRef } from 'vue';
import type { Router } from '@/router.js';
import type { PathResolvedResult } from '@/lib/nirax.js';
import MkLoadingPage from '@/pages/_loading_.vue';
import { DI } from '@/di.js';

const props = defineProps<{
	router?: Router;
	ownerPath?: string;
}>();

const _router = props.router ?? inject(DI.router);

if (_router == null) {
	throw new Error('no router provided');
}

const router = _router;

const currentDepth = inject(DI.routerCurrentDepth, 0);
provide(DI.routerCurrentDepth, currentDepth + 1);

type AncestorRouteEntry = {
	route: PathResolvedResult['route'];
	propsKey: string;
};

function serializeProps(propsMap: Map<string, unknown>): string {
	if (propsMap.size === 0) return '';
	return Array.from(propsMap.entries())
		.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
		.map(([k, v]) => `${k}=${String(v)}`)
		.join('&');
}

function getParentRouteChain(resolved: PathResolvedResult, depth: number): AncestorRouteEntry[] {
	const chain: AncestorRouteEntry[] = [];
	let node: PathResolvedResult | null = resolved;
	for (let d = 0; d < depth; d++) {
		if (node == null) break;
		chain.push({
			route: node.route,
			propsKey: serializeProps(node.props),
		});
		node = node.child ?? null;
	}
	return chain;
}

function matchesParentRouteChain(resolved: PathResolvedResult, expected: AncestorRouteEntry[]): boolean {
	if (expected.length !== currentDepth) return false;
	let node: PathResolvedResult | null = resolved;
	for (let d = 0; d < expected.length; d++) {
		if (
			node == null ||
			node.route !== expected[d].route ||
			serializeProps(node.props) !== expected[d].propsKey
		) {
			return false;
		}
		node = node.child ?? null;
	}
	return true;
}

function matchesOwnerPath(resolved: PathResolvedResult, ownerPath: string): boolean {
	if (currentDepth === 0) return true;
	let node: PathResolvedResult | null = resolved;
	for (let d = 0; d < currentDepth - 1; d++) {
		if (node == null) return false;
		node = node.child ?? null;
	}
	return node?.route.path === ownerPath;
}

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
		const serialized = serializeProps(resolved.props);
		if (serialized === '') return resolved.route.path;
		return `${resolved.route.path}?${serialized}`;
	}
	return router.getCurrentFullPath();
}

const initialOwnerChain = getParentRouteChain(router.current, currentDepth);
const useCapturedChain = props.ownerPath == null
	? initialOwnerChain.length === currentDepth
	: (initialOwnerChain.length === currentDepth && matchesOwnerPath(router.current, props.ownerPath));
const ownerChain: AncestorRouteEntry[] | null = useCapturedChain ? initialOwnerChain : null;

function matchesOwner(resolved: PathResolvedResult): boolean {
	if (props.ownerPath != null && !matchesOwnerPath(resolved, props.ownerPath)) {
		return false;
	}
	if (ownerChain != null) {
		return matchesParentRouteChain(resolved, ownerChain);
	}
	return props.ownerPath != null;
}

const initialCurrent = matchesOwner(router.current) ? resolveNested(router.current) : null;
const currentPageComponent = shallowRef(
	initialCurrent != null && 'component' in initialCurrent.route ? initialCurrent.route.component : MkLoadingPage,
);
const currentPageProps = shallowRef(initialCurrent?.props ?? new Map());
const currentPagePropsObj = computed(() => Object.fromEntries(currentPageProps.value));
const key = ref(initialCurrent != null ? resolveNestedCacheKey(initialCurrent) : '');

function syncFromResolved(resolved: PathResolvedResult): void {
	if (!matchesOwner(resolved)) return;
	const next = resolveNested(resolved);
	if (next == null || 'redirect' in next.route) return;
	currentPageComponent.value = next.route.component;
	currentPageProps.value = next.props;
	key.value = resolveNestedCacheKey(next);
}

router.useListener('change', ({ resolved }) => {
	syncFromResolved(resolved);
});

onActivated(() => {
	syncFromResolved(router.current);
});
</script>
