<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div ref="wrapEl" :class="['pari-recap-cover-wrap', 'pari-recap-cover-wrap--bleed', { 'pari-recap-cover-wrap--inactive': !props.active }]">
	<section class="pari-recap-cover-card" :aria-label="i18n.tsx._recap.tabTitle({ year: RECAP_YEAR })">
		<div ref="logoBoxEl" class="pari-recap-cover-logo-box" aria-hidden="true">
			<svg ref="ringSvgEl" class="pari-recap-cover-ring" viewBox="0 0 280 280">
				<defs>
					<path :id="ringId" d="M 140,140 m -116,0 a 116,116 0 1,1 232,0 a 116,116 0 1,1 -232,0"/>
				</defs>
				<text>
					<textPath :href="`#${ringId}`" startOffset="0%">PARI CAFE 2026 ANNUAL ROAST ✦ PARI CAFE 2026 YEAR IN REVIEW ✦ </textPath>
				</text>
			</svg>
			<div class="pari-recap-cover-halo"></div>
			<img :src="logoUrl" alt="" class="pari-recap-cover-logo"/>
		</div>

		<h2 ref="titleEl" class="pari-recap-cover-title">
			<span>Pari Cafe</span>
			<span class="pari-recap-cover-year">{{ RECAP_YEAR }}</span>
		</h2>

		<div v-if="$i" ref="userEl" class="pari-recap-cover-user">
			<img v-if="$i.avatarUrl" :src="$i.avatarUrl" alt="" class="pari-recap-cover-avatar"/>
			<span><strong>{{ $i.name || $i.username }}</strong> <span style="opacity:0.72;">@{{ $i.username }}</span></span>
		</div>

		<p v-if="loadError" class="pari-recap-cover-error">{{ i18n.ts._recap.loadFailed }}</p>

		<button
			type="button"
			class="pari-recap-cover-cta"
			:disabled="loading"
			@click="onEnterClick"
		>
			<template v-if="loading">{{ i18n.tsx._recap.loading({ year: RECAP_YEAR }) }}</template>
			<template v-else-if="loadError">{{ i18n.ts._recap.retry }}</template>
			<template v-else>{{ i18n.tsx._recap.enterButton({ year: RECAP_YEAR }) }} →</template>
		</button>
	</section>

	<Teleport :to="teleportTarget">
		<div v-if="fullscreenOpen" ref="fullscreenHostEl"></div>
	</Teleport>
</div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue';
import '@@/js/recap/recap-cover.css';
import '@@/js/recap/recap-stage.css';
import { mountRecapStage } from '@@/js/recap/recap-stage.js';
import { readElementRotationDeg } from '@@/js/recap/types.js';
import type * as Misskey from 'misskey-js';
import type { ActiveEventTabConfig } from '@@/js/events/event-tab.js';
import type { RecapData, RecapShowResponse, RecapStageHandle, RecapTransitionOrigin } from '@@/js/recap/types.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import { instance } from '@/instance.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { uploadFile } from '@/utility/drive.js';
import * as os from '@/os.js';

const RECAP_YEAR = 2026;

const props = defineProps<{
	eventTab: ActiveEventTabConfig;
	active: boolean;
}>();

const ringId = `mk-recap-cover-ring-${Math.random().toString(36).slice(2, 8)}`;
const recapData = ref<RecapData | null>(null);
const loading = ref(false);
const loadError = ref(false);
const fullscreenOpen = ref(false);
const fullscreenHostEl = useTemplateRef<HTMLDivElement>('fullscreenHostEl');
const wrapEl = useTemplateRef<HTMLDivElement>('wrapEl');
const logoBoxEl = useTemplateRef<HTMLDivElement>('logoBoxEl');
const ringSvgEl = useTemplateRef<SVGSVGElement>('ringSvgEl');
const titleEl = useTemplateRef<HTMLHeadingElement>('titleEl');
const userEl = useTemplateRef<HTMLDivElement>('userEl');
let stageHandle: RecapStageHandle | null = null;
let pushedHistoryState = false;
const uploadedPosterCache = new Map<string, Misskey.entities.DriveFile>();

const logoUrl = computed(() => instance.iconUrl || '/static-assets/icons/512.png');
const teleportTarget = computed<HTMLElement | string>(() => {
	if (typeof window === 'undefined') return 'body';
	return window.document.querySelector<HTMLElement>('#misskey_app > div') ?? window.document.body;
});

let touchStartX = 0;
let touchStartY = 0;

function onCoverWheel(ev: WheelEvent): void {
	if (!props.active || fullscreenOpen.value) return;
	if (Math.abs(ev.deltaY) >= Math.abs(ev.deltaX)) {
		ev.preventDefault();
	}
}

function onCoverTouchStart(ev: TouchEvent): void {
	const t = ev.touches[0];
	if (!t) return;
	touchStartX = t.clientX;
	touchStartY = t.clientY;
}

function onCoverTouchMove(ev: TouchEvent): void {
	if (!props.active || fullscreenOpen.value) return;
	const t = ev.touches[0];
	if (!t) return;
	const dx = Math.abs(t.clientX - touchStartX);
	const dy = Math.abs(t.clientY - touchStartY);
	if (dy > 8 && dy > dx * 1.2) {
		ev.preventDefault();
	}
}

let coverEventsBoundEl: HTMLDivElement | null = null;

function syncCoverEventListeners(): void {
	const targetEl = props.active ? (wrapEl.value ?? null) : null;
	if (coverEventsBoundEl === targetEl) return;
	if (coverEventsBoundEl != null) {
		coverEventsBoundEl.removeEventListener('wheel', onCoverWheel);
		coverEventsBoundEl.removeEventListener('touchstart', onCoverTouchStart);
		coverEventsBoundEl.removeEventListener('touchmove', onCoverTouchMove);
		coverEventsBoundEl = null;
	}
	if (targetEl != null) {
		targetEl.addEventListener('wheel', onCoverWheel, { passive: false });
		targetEl.addEventListener('touchstart', onCoverTouchStart, { passive: true });
		targetEl.addEventListener('touchmove', onCoverTouchMove, { passive: false });
		coverEventsBoundEl = targetEl;
	}
}

onMounted(() => {
	syncCoverEventListeners();
});

async function fetchRecap(): Promise<RecapData | null> {
	loading.value = true;
	loadError.value = false;
	try {
		const tzOffsetMinutes = -new Date().getTimezoneOffset();
		const res = await misskeyApi('i/recap/show', {
			year: RECAP_YEAR,
			tzOffsetMinutes,
		}) as unknown as RecapShowResponse;
		if (res.status === 'ready' && res.recap) {
			recapData.value = res.recap;
			return res.recap;
		}
		loadError.value = true;
		return null;
	} catch {
		loadError.value = true;
		return null;
	} finally {
		loading.value = false;
	}
}

watch(() => props.active, (isActive) => {
	syncCoverEventListeners();
	if (isActive && !recapData.value && !loading.value) {
		void fetchRecap();
	}
}, { immediate: true });

function onPopState(): void {
	if (fullscreenOpen.value) {
		pushedHistoryState = false;
		if (stageHandle) {
			stageHandle.animateOut(() => closeFullscreen(false));
		} else {
			closeFullscreen(false);
		}
	}
}

function closeFullscreen(popHistory = true): void {
	window.removeEventListener('popstate', onPopState);
	if (stageHandle) {
		stageHandle.destroy();
		stageHandle = null;
	}
	fullscreenOpen.value = false;
	if (popHistory && pushedHistoryState) {
		pushedHistoryState = false;
		window.history.back();
	}
}

function captureTransitionOrigin(): RecapTransitionOrigin {
	const toRect = (el: HTMLElement | null) => {
		if (!el) return null;
		const r = el.getBoundingClientRect();
		return r.width > 0 && r.height > 0 ? { left: r.left, top: r.top, width: r.width, height: r.height } : null;
	};
	return {
		logoRect: toRect(logoBoxEl.value),
		logoRingDeg: readElementRotationDeg(ringSvgEl.value),
		titleRect: toRect(titleEl.value),
		userRect: toRect(userEl.value),
	};
}

async function openFullscreen(data: RecapData, transitionOrigin: RecapTransitionOrigin): Promise<void> {
	if (fullscreenOpen.value || stageHandle) return;
	fullscreenOpen.value = true;
	await nextTick();
	const host = fullscreenHostEl.value;
	if (!host) {
		fullscreenOpen.value = false;
		return;
	}
	try {
		window.history.pushState({ ...(window.history.state ?? {}), pariRecapOpen: true }, '');
		pushedHistoryState = true;
		window.addEventListener('popstate', onPopState);
	} catch {
		pushedHistoryState = false;
	}
	try {
		stageHandle = mountRecapStage(host, {
			data,
			logoUrl: logoUrl.value,
			transitionOrigin,
			onShare: async ({ blob, filename, altText, text, cacheKey }) => {
				let uploaded = uploadedPosterCache.get(cacheKey);
				if (!uploaded) {
					const file = new File([blob], filename, { type: blob.type || 'image/webp' });
					uploaded = await uploadFile(file, { name: filename, caption: altText }).filePromise;
					uploadedPosterCache.set(cacheKey, uploaded);
				}
				void os.post({
					initialText: text,
					initialFiles: [uploaded],
					instant: true,
				});
			},
			onExit: () => closeFullscreen(true),
		});
	} catch {
		closeFullscreen(true);
	}
}

async function onEnterClick(): Promise<void> {
	const data = recapData.value ?? await fetchRecap();
	if (!data) return;
	const origin = captureTransitionOrigin();
	await openFullscreen(data, origin);
}

onUnmounted(() => {
	if (coverEventsBoundEl != null) {
		coverEventsBoundEl.removeEventListener('wheel', onCoverWheel);
		coverEventsBoundEl.removeEventListener('touchstart', onCoverTouchStart);
		coverEventsBoundEl.removeEventListener('touchmove', onCoverTouchMove);
		coverEventsBoundEl = null;
	}
	closeFullscreen(false);
});
</script>
