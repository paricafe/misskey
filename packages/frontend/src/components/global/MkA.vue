<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<a
	ref="el"
	:href="href"
	:class="active ? activeClass : null"
	@pointerenter="onPrefetchHover"
	@pointerleave="onPrefetchLeave"
	@pointerdown="onPrefetchPress"
	@click="nav"
	@contextmenu.prevent.stop="onContextmenu"
>
	<slot></slot>
</a>
</template>

<script lang="ts">
export type MkABehavior = 'window' | 'browser' | null;
</script>

<script lang="ts" setup>
import { computed, inject, onBeforeUnmount, useTemplateRef, watch } from 'vue';
import { url } from '@@/js/config.js';
import { resolveSafeLinkTarget } from '@@/js/url.js';
import * as os from '@/os.js';
import { copyToClipboard } from '@/utility/copy-to-clipboard.js';
import { cancelResolvedRouteHover, prefetchResolvedRoute, prefetchResolvedRouteOnHover } from '@/utility/route-warmup.js';
import { i18n } from '@/i18n.js';
import { useRouter } from '@/router.js';

const props = withDefaults(defineProps<{
	to: string;
	activeClass?: null | string;
	behavior?: MkABehavior;
}>(), {
	activeClass: null,
	behavior: null,
});

const injectedBehavior = inject<MkABehavior>('linkNavigationBehavior', null);
const behavior = computed(() => props.behavior ?? injectedBehavior);
const isWindow = inject<boolean>('inWindow', false);

const el = useTemplateRef('el');

defineExpose({ $el: el });

const router = useRouter();

const target = computed(() => resolveSafeLinkTarget(props.to, url));
const href = computed(() => {
	const t = target.value;
	if (t.kind === 'internal') return t.path;
	if (t.kind === 'external') return t.href;
	return undefined;
});
const internalPath = computed(() => (target.value.kind === 'internal' ? target.value.path : null));

const active = computed(() => {
	if (props.activeClass == null || internalPath.value == null) return false;
	const resolved = router.resolve(internalPath.value);
	if (resolved == null) return false;
	if (resolved.route.path === router.currentRoute.value.path) return true;
	if (resolved.route.name == null) return false;
	if (router.currentRoute.value.name == null) return false;
	return resolved.route.name === router.currentRoute.value.name;
});

function onContextmenu(ev: PointerEvent) {
	const t = target.value;
	if (t.kind === 'invalid') return;
	const selection = window.getSelection();
	if (selection && selection.toString() !== '') return;
	if (t.kind === 'external') {
		os.contextMenu([{
			type: 'label',
			text: t.href,
		}, {
			icon: 'ti ti-external-link',
			text: i18n.ts.openInNewTab,
			action: () => {
				window.open(t.href, '_blank', 'noopener');
			},
		}, {
			icon: 'ti ti-link',
			text: i18n.ts.copyLink,
			action: () => {
				copyToClipboard(t.href);
			},
		}], ev);
		return;
	}
	os.contextMenu([{
		type: 'label',
		text: t.path,
	}, {
		icon: 'ti ti-app-window',
		text: i18n.ts.openInWindow,
		action: () => {
			os.pageWindow(t.path);
		},
	}, {
		icon: 'ti ti-player-eject',
		text: i18n.ts.showInPage,
		action: () => {
			router.pushByPath(t.path, 'forcePage');
		},
	}, { type: 'divider' }, {
		icon: 'ti ti-external-link',
		text: i18n.ts.openInNewTab,
		action: () => {
			window.open(t.path, '_blank', 'noopener');
		},
	}, {
		icon: 'ti ti-link',
		text: i18n.ts.copyLink,
		action: () => {
			copyToClipboard(`${url}${t.path}`);
		},
	}], ev);
}

function openWindow() {
	if (internalPath.value == null) return;
	os.pageWindow(internalPath.value);
}

function onPrefetchHover(ev: PointerEvent) {
	if (ev.pointerType && ev.pointerType !== 'mouse') return;
	const p = internalPath.value;
	if (behavior.value === 'browser' || p == null || !p.startsWith('/')) return;
	prefetchResolvedRouteOnHover(router.resolve(p), p);
}

function onPrefetchLeave() {
	const p = internalPath.value;
	if (behavior.value === 'browser' || p == null || !p.startsWith('/')) return;
	cancelResolvedRouteHover(p);
}

function onPrefetchPress(ev: PointerEvent) {
	if (ev.pointerType && ev.pointerType !== 'mouse') return;
	if (ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.altKey) return;
	const p = internalPath.value;
	if (behavior.value === 'browser' || p == null || !p.startsWith('/')) return;
	prefetchResolvedRoute(router.resolve(p), p);
}

watch(() => internalPath.value, (_next, prev) => {
	if (prev && prev.startsWith('/')) {
		cancelResolvedRouteHover(prev);
	}
});

onBeforeUnmount(() => {
	const p = internalPath.value;
	if (behavior.value !== 'browser' && p && p.startsWith('/')) {
		cancelResolvedRouteHover(p);
	}
});

function nav(ev: PointerEvent) {
	const t = target.value;
	if (t.kind === 'invalid') {
		ev.preventDefault();
		return;
	}
	if (ev.metaKey || ev.altKey || ev.ctrlKey) return;

	ev.preventDefault();

	if (t.kind === 'external') {
		window.open(t.href, '_blank', 'noopener');
		return;
	}

	if (behavior.value === 'browser') {
		if (isWindow) {
			window.open(t.path, '_blank', 'noopener');
		} else {
			window.location.href = t.path;
		}
		return;
	}

	if (behavior.value === 'window') {
		return openWindow();
	}

	if (ev.shiftKey) {
		return openWindow();
	}

	router.pushByPath(t.path, ev.ctrlKey ? 'forcePage' : null);
}
</script>
