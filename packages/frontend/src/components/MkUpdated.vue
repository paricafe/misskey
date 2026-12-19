<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkModal ref="modal" preferType="dialog" :zPriority="'middle'" @click="modal?.close()" @closed="emit('closed')">
	<div :class="$style.root">
		<div :class="$style.title"><MkSparkle>{{ i18n.ts.misskeyUpdated }}</MkSparkle></div>
		<div :class="$style.version">✨{{ version }}🚀</div>
		<div v-if="isBeta" :class="$style.beta">{{ i18n.ts.thankYouForTestingBeta }}</div>
		<div v-if="showingInstallGuide && installState.showInstallButton" :class="$style.guide">
			<div :class="$style.guideTitle">
				<i class="ti ti-device-mobile-plus" aria-hidden="true"></i>
				<span>{{ i18n.ts._pwaInstall.installGuideTitle }}</span>
			</div>
			<p :class="$style.guideBody">{{ installGuideText }}</p>
			<div v-if="showCopyUrl" :class="$style.guideActions">
				<MkButton small full @click="copyUrl">
					<i class="ti ti-copy" aria-hidden="true"></i> {{ i18n.ts._pwaInstall.copyUrl }}
				</MkButton>
			</div>
		</div>
		<div :class="$style.actions">
			<MkButton
				v-if="installState.showInstallButton"
				:class="$style.installBtn"
				gradate
				small
				:wait="installing"
				@click="installToHomeScreen"
			>
				<i class="ti ti-device-mobile-plus" aria-hidden="true"></i> {{ i18n.ts._pwaInstall.installToHomeScreen }}
			</MkButton>
			<MkButton primary full @click.stop="modal?.close()">{{ i18n.ts.gotIt }}</MkButton>
		</div>
	</div>
</MkModal>
</template>

<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref, useTemplateRef } from 'vue';
import { lang, version } from '@@/js/config.js';
import {
	getPwaInstallState,
	subscribePwaInstallState,
	triggerNativePwaInstall,
} from '@@/js/pwa-install.js';
import { requestPwaHandoffAndNavigate } from '@@/js/pwa-handoff.js';
import type { PwaInstallState } from '@@/js/pwa-install.js';
import MkModal from '@/components/MkModal.vue';
import MkButton from '@/components/MkButton.vue';
import MkSparkle from '@/components/MkSparkle.vue';
import * as os from '@/os.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import { confetti } from '@/utility/confetti.js';

const modal = useTemplateRef('modal');

const emit = defineEmits<{
	(ev: 'closed'): void;
}>();

const isBeta = version.includes('-beta') || version.includes('-alpha') || version.includes('-rc');
const installState = ref<PwaInstallState>(getPwaInstallState());
const showingInstallGuide = ref(false);
const installing = ref(false);

const installGuideText = computed(() => {
	switch (installState.value.mode) {
		case 'ios-safari':
			return i18n.ts._pwaInstall.iosSafariGuide;
		case 'ios-other':
			return i18n.ts._pwaInstall.iosOtherGuide;
		case 'in-app-browser':
			return i18n.ts._pwaInstall.inAppBrowserGuide;
		default:
			return i18n.ts._pwaInstall.androidManualGuide;
	}
});

const showCopyUrl = computed(() => installState.value.mode === 'in-app-browser' || installState.value.mode === 'ios-other');

async function installToHomeScreen() {
	if (installing.value) return;
	if (installState.value.mode === 'native') {
		installing.value = true;
		try {
			const outcome = await triggerNativePwaInstall();
			if (outcome === 'accepted') {
				os.success();
				showingInstallGuide.value = false;
				return;
			}
			if (outcome === 'dismissed') return;
			if ($i?.token) {
				const navigated = await requestPwaHandoffAndNavigate({
					token: $i.token,
					ui: 'default',
					lang,
				});
				if (navigated) return;
			}
			showingInstallGuide.value = true;
		} finally {
			installing.value = false;
		}
		return;
	}
	if ((installState.value.mode === 'ios-safari' || installState.value.mode === 'android-manual') && $i?.token) {
		installing.value = true;
		try {
			const navigated = await requestPwaHandoffAndNavigate({
				token: $i.token,
				ui: 'default',
				lang,
			});
			if (navigated) return;
		} finally {
			installing.value = false;
		}
	}
	showingInstallGuide.value = !showingInstallGuide.value;
}

async function copyUrl() {
	try {
		await navigator.clipboard.writeText(window.location.href);
		os.success();
	} catch (err) {
		console.warn('Failed to copy URL:', err);
	}
}

let unsubInstall: (() => void) | null = null;

onMounted(() => {
	confetti({
		duration: 1000 * 3,
	});
	unsubInstall = subscribePwaInstallState((next) => {
		installState.value = next;
		if (!next.showInstallButton) {
			showingInstallGuide.value = false;
		}
	});
});

onUnmounted(() => {
	unsubInstall?.();
	unsubInstall = null;
});
</script>

<style lang="scss" module>
.root {
	margin: auto;
	position: relative;
	padding: 32px;
	min-width: 320px;
	max-width: 480px;
	width: min(480px, calc(100vw - 32px));
	box-sizing: border-box;
	text-align: center;
	background: var(--MI_THEME-panel);
	border-radius: var(--MI-radius);
}

.title {
	font-weight: bold;
}

.version {
	margin: 1em 0 16px;
}

.beta {
	margin: 0 0 16px;
}

.guide {
	margin: 0 0 16px;
	padding: 12px 14px;
	border-radius: var(--MI-radius-sm, 8px);
	background: var(--MI_THEME-X2);
	text-align: left;
	font-size: 0.9em;
	line-height: 1.5;
}

.guideTitle {
	font-weight: bold;
	margin-bottom: 6px;
	display: flex;
	align-items: center;
	gap: 6px;
}

.guideBody {
	margin: 0;
	opacity: 0.9;
}

.guideActions {
	margin-top: 10px;
}

.actions {
	display: flex;
	flex-direction: column;
	gap: 16px;
}

.installBtn {
	width: 50%;
	min-width: max-content;
	max-width: 100%;
	margin: 0 auto;
}
</style>
