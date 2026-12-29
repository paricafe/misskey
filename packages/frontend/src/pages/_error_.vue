<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<Transition :name="prefer.s.animation ? '_transition_zoom' : ''" appear>
	<div :class="$style.root">
		<img v-if="instance.serverErrorImageUrl" :src="instance.serverErrorImageUrl" loading="lazy" decoding="async" draggable="false" :class="$style.img"/>
		<div class="_gaps">
			<div><b><i class="ti ti-alert-triangle"></i> {{ i18n.ts.pageLoadError }}</b></div>
			<template v-if="hasNewVersion">
				<div>{{ i18n.ts.newVersionOfClientAvailable }}</div>
				<div>{{ i18n.ts.youShouldUpgradeClient }}</div>
				<MkButton style="margin: 8px auto;" @click="reload">{{ i18n.ts.reload }}</MkButton>
			</template>
			<template v-else-if="serverIsDead">
				<div>{{ i18n.ts.serverIsDead }}</div>
				<MkButton style="margin: 8px auto;" @click="reload">{{ i18n.ts.reload }}</MkButton>
			</template>
			<template v-else>
				<div>{{ i18n.ts.pageLoadErrorDescription }}</div>
				<MkButton style="margin: 8px auto;" @click="reload">{{ i18n.ts.reload }}</MkButton>
			</template>
			<div><MkLink url="https://misskey-hub.net/docs/for-users/resources/troubleshooting/" target="_blank">{{ i18n.ts.troubleshooting }}</MkLink></div>
			<div v-if="error" style="opacity: 0.7;">ERROR: {{ error }}</div>
		</div>
	</div>
</Transition>
</template>

<script lang="ts" setup>
import { ref, computed, onBeforeUnmount } from 'vue';
import * as Misskey from 'misskey-js';
import { version } from '@@/js/config.js';
import { isNavigatorOnline } from '@@/js/network.js';
import { activateWaitingSwBeforeReload } from '@@/js/sw-update.js';
import MkButton from '@/components/MkButton.vue';
import MkLink from '@/components/MkLink.vue';
import { misskeyApi } from '@/utility/misskey-api.js';
import { unisonReload } from '@/utility/unison-reload.js';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import { miLocalStorage } from '@/local-storage.js';
import { prefer } from '@/preferences.js';
import { instance } from '@/instance.js';

const props = withDefaults(defineProps<{
	error?: Error;
}>(), {
});

const serverIsDead = ref(!isNavigatorOnline());
const meta = ref<Misskey.entities.MetaResponse | null>(null);
const hasNewVersion = computed(() => meta.value != null && meta.value.version !== version);

const metaAbortController = new AbortController();
onBeforeUnmount(() => {
	metaAbortController.abort();
});

misskeyApi('meta', {
	detail: false,
}, undefined, metaAbortController.signal, {
	timeoutMs: 4_000,
	maxRetries: 0,
	silent: true,
	priority: 'low',
}).then(res => {
	if (metaAbortController.signal.aborted) return;
	serverIsDead.value = false;
	meta.value = res;
	miLocalStorage.setItem('v', res.version);
	if (res.version !== version) {
		try {
			navigator.serviceWorker?.controller?.postMessage({ msg: 'evictAppShell' });
		} catch {
		}
	}
}, () => {
	if (metaAbortController.signal.aborted) return;
	serverIsDead.value = true;
});

function reload() {
	if (hasNewVersion.value) {
		try {
			navigator.serviceWorker?.controller?.postMessage({ msg: 'evictAppShell' });
		} catch {
		}
		let bypassUrl: string | undefined;
		try {
			const target = new URL(window.location.href);
			target.searchParams.set('__mk_sw_bypass', '1');
			bypassUrl = target.toString();
		} catch {
		}
		activateWaitingSwBeforeReload(() => {
			if (bypassUrl !== undefined) {
				unisonReload(bypassUrl, true);
			} else {
				unisonReload();
			}
		});
		return;
	}
	unisonReload();
}

const headerActions = computed(() => []);

const headerTabs = computed(() => []);

definePage(() => ({
	title: i18n.ts.error,
	icon: 'ti ti-alert-triangle',
}));
</script>

<style lang="scss" module>
.root {
	padding: 32px;
	text-align: center;
}

.img {
	vertical-align: bottom;
	height: 128px;
	margin-bottom: 24px;
	border-radius: 16px;
}
</style>
