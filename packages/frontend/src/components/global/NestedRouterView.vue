<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<KeepAlive :max="keepAliveMax" :include="keepAliveInclude">
	<Suspense :timeout="120">
		<component :is="currentSlotWrapper" :key="key" :pageProps="currentPagePropsObj"/>

		<template #fallback>
			<MkLoading/>
		</template>
	</Suspense>
</KeepAlive>
</template>

<script lang="ts" setup>
import { computed, defineComponent, h, inject, markRaw, onActivated, onDeactivated, provide, ref, shallowRef } from 'vue';
import type { Component } from 'vue';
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

type SlotEntry = {
	slotName: string;
	component: Component;
	wrapper: Component;
};

const MAX_ACTIVE_SLOT_ENTRIES = 8;
const slotEntriesByKey = new Map<string, SlotEntry>();
let nextSlotId = 0;

function resolveSlotEntry(cacheKey: string, pageComp: Component): SlotEntry {
	const existing = slotEntriesByKey.get(cacheKey);
	if (existing && existing.component === pageComp) {
		slotEntriesByKey.delete(cacheKey);
		slotEntriesByKey.set(cacheKey, existing);
		return existing;
	}
	const slotName = `NestedRouteSlot_${++nextSlotId}`;
	const rawPageComp = markRaw(pageComp as object) as Component;
	const wrapper = markRaw(defineComponent({
		name: slotName,
		props: {
			pageProps: {
				type: Object,
				required: true,
			},
		},
		setup(slotProps) {
			return () => h(rawPageComp, slotProps.pageProps);
		},
	}));
	const entry: SlotEntry = {
		slotName,
		component: pageComp,
		wrapper,
	};
	slotEntriesByKey.set(cacheKey, entry);
	while (slotEntriesByKey.size > MAX_ACTIVE_SLOT_ENTRIES) {
		const oldestKey = slotEntriesByKey.keys().next().value;
		if (oldestKey === undefined || oldestKey === cacheKey) break;
		slotEntriesByKey.delete(oldestKey);
	}
	return entry;
}

const initialCurrent = matchesOwner(router.current) ? resolveNested(router.current) : null;
const initialKey = initialCurrent != null ? resolveNestedCacheKey(initialCurrent) : '';
const initialComponent = initialCurrent != null && 'component' in initialCurrent.route ? initialCurrent.route.component : MkLoadingPage;
const initialSlot = resolveSlotEntry(initialKey, initialComponent);
const currentPageProps = shallowRef(initialCurrent?.props ?? new Map());
const currentPagePropsObj = computed(() => Object.fromEntries(currentPageProps.value));
const key = ref(initialKey);
const currentSlotWrapper = shallowRef<Component>(initialSlot.wrapper);
const currentSlotName = ref(initialSlot.slotName);
const isParentDeactivated = ref(false);
const keepAliveMax = computed(() => (isParentDeactivated.value ? 1 : 4));
const keepAliveInclude = computed(() => (isParentDeactivated.value ? (currentSlotName.value ? [currentSlotName.value] : []) : undefined));

function syncFromResolved(resolved: PathResolvedResult): void {
	if (!matchesOwner(resolved)) return;
	const next = resolveNested(resolved);
	if (next == null || 'redirect' in next.route) return;
	const nextKey = resolveNestedCacheKey(next);
	const slot = resolveSlotEntry(nextKey, next.route.component);
	currentSlotWrapper.value = slot.wrapper;
	currentSlotName.value = slot.slotName;
	currentPageProps.value = next.props;
	key.value = nextKey;
}

router.useListener('change', ({ resolved }) => {
	syncFromResolved(resolved);
});

onDeactivated(() => {
	isParentDeactivated.value = true;
	for (const k of [...slotEntriesByKey.keys()]) {
		if (k !== key.value) {
			slotEntriesByKey.delete(k);
		}
	}
});

onActivated(() => {
	isParentDeactivated.value = false;
	syncFromResolved(router.current);
});
</script>
