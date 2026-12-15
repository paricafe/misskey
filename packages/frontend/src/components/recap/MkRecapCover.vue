<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div class="pari-recap-cover-wrap">
	<section class="pari-recap-cover-card" :aria-label="i18n.tsx._recap.tabTitle({ year: selectedYear })">
		<div class="pari-recap-cover-logo-box" aria-hidden="true">
			<svg class="pari-recap-cover-ring" viewBox="0 0 280 280">
				<defs>
					<path :id="ringId" d="M 140,140 m -116,0 a 116,116 0 1,1 232,0 a 116,116 0 1,1 -232,0"/>
				</defs>
				<text>
					<textPath :href="`#${ringId}`" startOffset="0%">PARI CAFE · {{ selectedYear }} ANNUAL ROAST · PARI CAFE {{ selectedYear }} · YEAR IN REVIEW · </textPath>
				</text>
			</svg>
			<div class="pari-recap-cover-halo"></div>
			<img :src="logoUrl" alt="" class="pari-recap-cover-logo"/>
		</div>

		<h2 class="pari-recap-cover-title">
			<span>Pari Cafe</span>
			<span class="pari-recap-cover-year">{{ selectedYear }}</span>
		</h2>

		<div v-if="$i" class="pari-recap-cover-user">
			<img v-if="$i.avatarUrl" :src="$i.avatarUrl" alt="" class="pari-recap-cover-avatar"/>
			<span><strong>{{ $i.name || $i.username }}</strong> · @{{ $i.username }}</span>
		</div>

		<p class="pari-recap-cover-lead">{{ i18n.tsx._recap.coverLead({ days: companionDays, year: selectedYear }) }}</p>

		<p v-if="loadError" class="pari-recap-cover-error">{{ i18n.ts._recap.loadFailed }}</p>

		<button
			type="button"
			class="pari-recap-cover-cta"
			:disabled="loading"
			@click="onEnterClick"
		>
			<template v-if="loading">{{ i18n.tsx._recap.loading({ year: selectedYear }) }}</template>
			<template v-else-if="loadError">{{ i18n.ts._recap.retry }}</template>
			<template v-else>{{ i18n.tsx._recap.enterButton({ year: selectedYear }) }} →</template>
		</button>

		<div v-if="availableYears.length > 1" class="pari-recap-cover-years" role="tablist">
			<button
				v-for="y in availableYears"
				:key="y"
				type="button"
				class="pari-recap-cover-year-btn"
				:class="{ active: y === selectedYear }"
				@click="selectYear(y)"
			>
				{{ y }}
			</button>
		</div>
	</section>

	<Teleport to="body">
		<div v-if="fullscreenOpen" ref="fullscreenHostEl"></div>
	</Teleport>
</div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onUnmounted, ref, useTemplateRef, watch } from 'vue';
import '@@/js/recap/recap-cover.css';
import '@@/js/recap/recap-stage.css';
import { mountRecapStage } from '@@/js/recap/recap-stage.js';
import type { ActiveEventTabConfig } from '@@/js/events/event-tab.js';
import type { RecapAvailability, RecapData, RecapShowResponse } from '@@/js/recap/types.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import { instance } from '@/instance.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { uploadFile } from '@/utility/drive.js';
import * as os from '@/os.js';

const props = defineProps<{
	eventTab: ActiveEventTabConfig;
	active: boolean;
}>();

const parsedYearFromId = Number(props.eventTab.id.replace(/^recap-/, ''));
const initialYear = Number.isInteger(parsedYearFromId) && parsedYearFromId >= 2015
	? parsedYearFromId
	: new Date().getFullYear();

const ringId = `mk-recap-cover-ring-${Math.random().toString(36).slice(2, 8)}`;
const availableYears = ref<number[]>([initialYear]);
const selectedYear = ref<number>(initialYear);
const recapData = ref<RecapData | null>(null);
const loading = ref(false);
const loadError = ref(false);
const fullscreenOpen = ref(false);
const fullscreenHostEl = useTemplateRef<HTMLDivElement>('fullscreenHostEl');
let availabilityLoaded = false;
let stageHandle: { destroy: () => void } | null = null;
let pushedHistoryState = false;

const logoUrl = computed(() => instance.iconUrl || '/static-assets/icons/512.png');

const companionDays = computed(() => {
	if (recapData.value) return recapData.value.companionDays;
	const createdAt = $i?.createdAt ? Date.parse($i.createdAt) : NaN;
	if (!Number.isFinite(createdAt)) return 1;
	return Math.max(1, Math.floor((Date.now() - createdAt) / 86_400_000));
});

async function fetchRecapForYear(year: number): Promise<RecapData | null> {
	loading.value = true;
	loadError.value = false;
	try {
		const tzOffsetMinutes = -new Date().getTimezoneOffset();
		const res = await misskeyApi('i/recap/show', {
			year,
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

function selectYear(year: number): void {
	if (selectedYear.value === year) return;
	selectedYear.value = year;
	recapData.value = null;
	loadError.value = false;
	void fetchRecapForYear(year);
}

watch(() => props.active, (isActive) => {
	if (!isActive) return;
	if (!availabilityLoaded) {
		availabilityLoaded = true;
		void misskeyApi('i/recap/available', {}).then((res) => {
			const avail = res as unknown as RecapAvailability;
			if (avail.years.length > 0) {
				availableYears.value = avail.years;
				if (!avail.years.includes(selectedYear.value) && avail.defaultYear != null) {
					selectedYear.value = avail.defaultYear;
				}
			}
		}).catch(() => undefined);
	}
	if (!recapData.value && !loading.value) {
		void fetchRecapForYear(selectedYear.value);
	}
}, { immediate: true });

function onPopState(): void {
	if (fullscreenOpen.value) {
		pushedHistoryState = false;
		closeFullscreen(false);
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

async function openFullscreen(data: RecapData): Promise<void> {
	fullscreenOpen.value = true;
	await nextTick();
	const host = fullscreenHostEl.value;
	if (!host) return;
	try {
		window.history.pushState({ ...(window.history.state ?? {}), pariRecapOpen: true }, '');
		pushedHistoryState = true;
		window.addEventListener('popstate', onPopState);
	} catch {
		pushedHistoryState = false;
	}
	stageHandle = mountRecapStage(host, {
		data,
		logoUrl: logoUrl.value,
		onShare: async ({ blob, filename, altText, text }) => {
			const uploaded = await uploadFile(blob, { name: filename, caption: altText }).filePromise;
			await os.post({
				initialText: text,
				initialFiles: [uploaded],
			});
		},
		onExit: () => closeFullscreen(true),
	});
}

async function onEnterClick(): Promise<void> {
	const data = recapData.value ?? await fetchRecapForYear(selectedYear.value);
	if (!data) return;
	await openFullscreen(data);
}

onUnmounted(() => {
	closeFullscreen(false);
});
</script>
