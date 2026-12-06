<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div :class="$style.root">
	<div ref="reactHostEl" :class="$style.host"></div>

	<Teleport v-if="slots.banners && slots.banners.isConnected" :to="slots.banners">
		<XReloadSuggestion v-if="shouldSuggestReload"/>
		<XPreferenceRestore v-if="shouldSuggestRestoreBackup"/>
		<XThemePreviewing v-if="isThemePreviewMode"/>
		<XAnnouncements v-if="$i"/>
	</Teleport>

	<Teleport v-if="slots.page && slots.page.isConnected && !isReactManagedRoute" :to="slots.page">
		<div :class="$style.pageHost" @contextmenu.stop="onContextmenu">
			<StackingRouterView v-if="prefer.s['experimental.stackingRouterView']" :class="$style.content"/>
			<RouterView v-else :class="$style.content"/>
		</div>
	</Teleport>

	<XCommon v-model:drawerMenuShowing="drawerMenuShowing"/>
</div>
</template>

<script lang="ts" setup>
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, provide, ref, shallowRef, useTemplateRef } from 'vue';
import { createRoot } from 'react-dom/client';
import type * as Misskey from 'misskey-js';
import { instanceName } from '@@/js/config.js';
import { isLink } from '@@/js/is-link.js';
import XCommon from './_common_/common.vue';
import type { Root } from 'react-dom/client';
import type { PageMetadata } from '@/page.js';
import type { PakkiSlotTargets } from '@pakki/core/types.js';
import type { PakkiChannelConnection } from '@pakki/core/api-client.js';
import XPreferenceRestore from '@/ui/_common_/PreferenceRestore.vue';
import XReloadSuggestion from '@/ui/_common_/ReloadSuggestion.vue';
import XThemePreviewing from '@/ui/_common_/ThemePreviewing.vue';
import { isPreviewMode as isThemePreviewMode, themeManager } from '@/theme.js';
import * as os from '@/os.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { provideMetadataReceiver, provideReactiveMetadata } from '@/page.js';
import { miLocalStorage } from '@/local-storage.js';
import { mainRouter } from '@/router.js';
import { prefer } from '@/preferences.js';
import { shouldSuggestRestoreBackup } from '@/preferences/utility.js';
import { DI } from '@/di.js';
import { shouldSuggestReload } from '@/utility/reload-suggest.js';
import { misskeyApi, misskeyApiGet } from '@/utility/misskey-api.js';
import { uploadFile } from '@/utility/drive.js';
import { useStream } from '@/stream.js';
import { getCachedThreadConversation } from '@/utility/thread-conversation-cache.js';
import { setPakkiApiRuntime } from '@pakki/core/api-client.js';
import { isPakkiReactRoute, subscribePakkiReactRoutes } from '@pakki/core/route-registry.js';
import {
	registerPakkiBatch3Routes,
	registerPakkiBatch4Routes,
	registerPakkiBatch5BRoutes,
	registerPakkiBatch5Routes,
	registerPakkiBatch6Routes,
} from '@pakki/pages/index.js';
import { setPakkiI18n, setPakkiThreadConversationLookup } from '@pakki/core/runtime.js';
import { h } from '@pakki/shell/h.js';
import { PakkiApp } from '@pakki/shell/PakkiApp.js';
import { createFrontendPakkiI18n, createPakkiBridge } from '@/ui/pakki/bridge.js';
import { PakkiFrontendProviders } from '@/ui/pakki/runtime-providers.js';
import { syncPakkiBootCache } from '@/ui/pakki/pakki-boot-cache.js';
import { getPakkiTheme } from '@pakki/core/pakki-palette.js';
import '@pakki/styles/pakki-theme.scss';
import '@pakki/styles/pakki-contrast.scss';
import '@pakki/styles/pakki-surfaces.scss';

const XAnnouncements = defineAsyncComponent(() => import('@/ui/_common_/announcements.vue'));

const isRoot = computed(() => mainRouter.currentRoute.value.name === 'index');
const pageMetadata = ref<null | PageMetadata>(null);
const drawerMenuShowing = ref(false);
const reactHostEl = useTemplateRef('reactHostEl');

const slots = shallowRef<PakkiSlotTargets>({
	page: null,
	banners: null,
});

provide(DI.router, mainRouter);
provideMetadataReceiver((metadataGetter) => {
	const info = metadataGetter();
	pageMetadata.value = info;
	if (isRoot.value && info.title === instanceName) {
		window.document.title = info.title;
	} else {
		window.document.title = `${info.title} | ${instanceName}`;
	}
});
provideReactiveMetadata(pageMetadata);

if (window.innerWidth > 1024) {
	const tempUI = miLocalStorage.getItem('ui_temp');
	if (tempUI) {
		miLocalStorage.setItem('ui', tempUI);
		miLocalStorage.removeItem('ui_temp');
		window.location.reload();
	}
}

let pakkiSerifFontLoaded = false;

function ensurePakkiSerifFontLoaded(): void {
	if (pakkiSerifFontLoaded) return;
	pakkiSerifFontLoaded = true;
	void import('@pakki/styles/pakki-cjk-font.css');
}

setPakkiI18n(createFrontendPakkiI18n());
setPakkiThreadConversationLookup(getCachedThreadConversation);

const hostNoteListeners = new Map<string, Set<(type: string, body: unknown) => void>>();
let hostStreamNoteBound = false;

function handleHostNoteUpdated(data: Parameters<Misskey.StreamEvents['noteUpdated']>[0]) {
	const set = hostNoteListeners.get(data.id);
	if (!set) return;
	for (const fn of [...set]) {
		fn(data.type, data.body);
	}
}

function handleHostStreamConnected() {
	const stream = useStream();
	for (const noteId of hostNoteListeners.keys()) {
		stream.send('sr', { id: noteId });
	}
}

setPakkiApiRuntime({
	request: <T = unknown>(
		endpoint: string,
		params: Record<string, unknown> = {},
		signal?: AbortSignal,
		tokenOverride?: string | null,
	): Promise<T> => (
		misskeyApi(endpoint as keyof Misskey.Endpoints, { ...params } as never, tokenOverride, signal) as Promise<T>
	),
	requestGet: <T = unknown>(endpoint: string, params: Record<string, unknown> = {}): Promise<T> => (
		misskeyApiGet(endpoint as keyof Misskey.Endpoints, { ...params } as never) as Promise<T>
	),
	uploadFile: (file, folderId) => uploadFile(file, { folderId }).filePromise,
	connectChannel: (channel, params): PakkiChannelConnection => {
		const stream = useStream();
		const conn = stream.useChannel(channel as keyof Misskey.Channels, params as never);
		const listenerMap = new Map<(payload: unknown) => void, (...args: unknown[]) => void>();
		return {
			on(event, cb) {
				if (listenerMap.has(cb)) return;
				const fn = (payload: unknown) => cb(payload);
				listenerMap.set(cb, fn);
				(conn.on as (ev: string, listener: (...args: unknown[]) => void) => void)(event, fn);
			},
			off(event, cb) {
				const fn = listenerMap.get(cb);
				if (!fn) return;
				listenerMap.delete(cb);
				(conn.off as (ev: string, listener: (...args: unknown[]) => void) => void)(event, fn);
			},
			send(type, body) {
				(conn.send as (t: string, b?: unknown) => void)(type, body);
			},
			dispose() {
				listenerMap.clear();
				conn.dispose();
			},
		};
	},
	subscribeNote: (noteId, onUpdate) => {
		const stream = useStream();
		if (!hostStreamNoteBound) {
			hostStreamNoteBound = true;
			stream.on('noteUpdated', handleHostNoteUpdated);
			stream.on('_connected_', handleHostStreamConnected);
		}
		let set = hostNoteListeners.get(noteId);
		const isFirst = set == null || set.size === 0;
		if (!set) {
			set = new Set();
			hostNoteListeners.set(noteId, set);
		}
		set.add(onUpdate);
		if (isFirst) {
			stream.send('sr', { id: noteId });
		}
		let disposed = false;
		return () => {
			if (disposed) return;
			disposed = true;
			const current = hostNoteListeners.get(noteId);
			if (!current) return;
			current.delete(onUpdate);
			if (current.size === 0) {
				hostNoteListeners.delete(noteId);
				stream.send('un', { id: noteId });
				if (hostNoteListeners.size === 0 && hostStreamNoteBound) {
					hostStreamNoteBound = false;
					stream.off('noteUpdated', handleHostNoteUpdated);
					stream.off('_connected_', handleHostStreamConnected);
				}
			}
		};
	},
	sendStream: (type, body) => {
		useStream().send(type as never, body as never);
	},
});

const bridge = createPakkiBridge({
	pageMetadata,
});

const htmlEl = window.document.documentElement;
const bodyEl = window.document.body;
htmlEl.dataset.ui = 'pakki';
bodyEl.dataset.ui = 'pakki';
if (bridge.getSnapshot().pakkiFont === 'serif') {
	ensurePakkiSerifFontLoaded();
}
let lastAppliedDarkMode: boolean | null = bridge.getSnapshot().darkMode;
let lastAppliedContrast = bridge.getSnapshot().pakkiContrast;
syncPakkiBootCache(lastAppliedDarkMode, lastAppliedContrast);
themeManager.setUiOverride(getPakkiTheme(lastAppliedDarkMode, lastAppliedContrast), false);

const disposeBatch3Routes = registerPakkiBatch3Routes({
	isSignedIn: () => $i != null,
	getChatAvailability: () => $i?.policies?.chatAvailability,
	onNavigate: (path: string) => {
		mainRouter.pushByPath(path);
	},
});
const disposeBatch4Routes = registerPakkiBatch4Routes({
	isSignedIn: () => $i != null,
	onNavigate: (path: string) => {
		mainRouter.pushByPath(path);
	},
});
const disposeBatch5Routes = registerPakkiBatch5Routes({
	isSignedIn: () => $i != null,
	onNavigate: (path: string) => {
		mainRouter.pushByPath(path);
	},
});
const disposeBatch5BRoutes = registerPakkiBatch5BRoutes({
	isSignedIn: () => $i != null,
	isAdmin: () => Boolean($i?.isAdmin),
	isModerator: () => Boolean($i?.isAdmin || $i?.isModerator),
	canManageCustomEmojis: () => Boolean($i?.isAdmin || $i?.policies?.canManageCustomEmojis),
	canManageAvatarDecorations: () => Boolean($i?.isAdmin || $i?.policies?.canManageAvatarDecorations),
	onNavigate: (path: string) => {
		mainRouter.pushByPath(path);
	},
});
const disposeBatch6Routes = registerPakkiBatch6Routes({
	isSignedIn: () => $i != null,
	onNavigate: (path: string) => {
		mainRouter.pushByPath(path);
	},
});

const isReactManagedRoute = ref(isPakkiReactRoute(mainRouter.getCurrentFullPath()));

const handleRouteChange = () => {
	drawerMenuShowing.value = false;
	pageMetadata.value = null;
	isReactManagedRoute.value = isPakkiReactRoute(mainRouter.getCurrentFullPath());
};
mainRouter.on('change', handleRouteChange);

const stopReactRoutesSync = subscribePakkiReactRoutes(() => {
	isReactManagedRoute.value = isPakkiReactRoute(mainRouter.getCurrentFullPath());
});

let reactRoot: Root | null = null;
let stopDomSync: (() => void) | null = null;

function handleSlotsReady(nextSlots: PakkiSlotTargets) {
	slots.value = nextSlots;
}

onMounted(() => {
	const syncBodyDom = () => {
		const snapshot = bridge.getSnapshot();
		htmlEl.dataset.pakkiThemePreview = snapshot.themePreviewMode ? 'true' : 'false';
		bodyEl.dataset.pakkiThemePreview = snapshot.themePreviewMode ? 'true' : 'false';
		bodyEl.dataset.pakkiAnimate = snapshot.animation ? 'true' : 'false';
		bodyEl.dataset.pakkiTimelineManaged = snapshot.isTimelineRoute ? 'true' : 'false';
		bodyEl.dataset.pakkiViewport = snapshot.viewport;
		htmlEl.dataset.pakkiFont = snapshot.pakkiFont;
		bodyEl.dataset.pakkiFont = snapshot.pakkiFont;
		if (snapshot.pakkiFont === 'serif') {
			ensurePakkiSerifFontLoaded();
		}
		htmlEl.dataset.pakkiContrast = snapshot.pakkiContrast;
		bodyEl.dataset.pakkiContrast = snapshot.pakkiContrast;
		bodyEl.style.setProperty(
			'--MI-minBottomSpacing',
			snapshot.viewport === 'mobile' ? 'var(--MI-minBottomSpacingMobile)' : '0px',
		);
		if (lastAppliedDarkMode !== snapshot.darkMode || lastAppliedContrast !== snapshot.pakkiContrast) {
			lastAppliedDarkMode = snapshot.darkMode;
			lastAppliedContrast = snapshot.pakkiContrast;
			syncPakkiBootCache(snapshot.darkMode, snapshot.pakkiContrast);
			themeManager.setUiOverride(getPakkiTheme(snapshot.darkMode, snapshot.pakkiContrast), false);
		}
	};
	syncBodyDom();
	stopDomSync = bridge.subscribe(syncBodyDom);

	if (reactHostEl.value) {
		reactRoot = createRoot(reactHostEl.value);
		reactRoot.render(h(PakkiApp, {
			bridge,
			onSlotsReady: handleSlotsReady,
			renderRouteProviders: (children) => h(PakkiFrontendProviders, null, children),
		}));
	}
});

onBeforeUnmount(() => {
	disposeBatch6Routes();
	disposeBatch5BRoutes();
	disposeBatch5Routes();
	disposeBatch4Routes();
	disposeBatch3Routes();
	mainRouter.off('change', handleRouteChange);
	stopReactRoutesSync();
	if (hostStreamNoteBound) {
		const stream = useStream();
		stream.off('noteUpdated', handleHostNoteUpdated);
		stream.off('_connected_', handleHostStreamConnected);
		for (const noteId of hostNoteListeners.keys()) {
			stream.send('un', { id: noteId });
		}
		hostNoteListeners.clear();
		hostStreamNoteBound = false;
	}
	setPakkiApiRuntime(null);
	slots.value = { page: null, banners: null };
	stopDomSync?.();
	stopDomSync = null;
	reactRoot?.unmount();
	reactRoot = null;
	bridge.dispose();
	themeManager.setUiOverride(null, false);
	delete window.document.documentElement.dataset.ui;
	delete window.document.documentElement.dataset.pakkiThemePreview;
	delete window.document.documentElement.dataset.pakkiFont;
	delete window.document.documentElement.dataset.pakkiContrast;
	delete window.document.body.dataset.ui;
	delete window.document.body.dataset.pakkiThemePreview;
	delete window.document.body.dataset.pakkiAnimate;
	delete window.document.body.dataset.pakkiTimelineManaged;
	delete window.document.body.dataset.pakkiViewport;
	delete window.document.body.dataset.pakkiDrawerOpen;
	delete window.document.body.dataset.pakkiFont;
	delete window.document.body.dataset.pakkiContrast;
	window.document.body.style.removeProperty('--MI-minBottomSpacing');
});

function onContextmenu(ev: PointerEvent) {
	if (ev.defaultPrevented) return;
	if (ev.pointerType && ev.pointerType !== 'mouse') return;
	if (isLink(ev.target as HTMLElement)) return;
	if (['INPUT', 'TEXTAREA', 'IMG', 'VIDEO', 'CANVAS'].includes((ev.target as HTMLElement).tagName) || (ev.target as HTMLElement).attributes.getNamedItem('contenteditable') != null) return;
	if (window.getSelection()?.toString() !== '') return;
	const path = mainRouter.getCurrentFullPath();
	os.contextMenu([{
		type: 'label',
		text: path,
	}, {
		icon: 'ti ti-window-maximize',
		text: i18n.ts.openInWindow,
		action: () => {
			os.pageWindow(path);
		},
	}], ev);
}
</script>

<style lang="scss" module>
.root {
	height: 100%;
	overflow: clip;
	background: var(--MI_THEME-bg);
}

.host {
	height: 100%;
	overflow: clip;
}

.pageHost {
	min-width: 0;
}

.content {
	min-width: 0;
}
</style>
