<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkModalWindow
	ref="dialogEl"
	:width="440"
	:height="480"
	@click="close()"
	@close="close()"
	@esc="close()"
	@closed="emit('closed')"
>
	<template #header>{{ displayName }}</template>
	<div :class="$style.root" data-instance-info-dialog="true">
		<div v-if="themeColor" :class="$style.accentBar" :style="{ background: themeColor }"></div>
		<div :class="$style.headerCard">
			<img v-if="iconUrl" :class="$style.icon" :src="iconUrl" alt="">
			<div v-else :class="$style.iconFallback"><i class="ti ti-server"></i></div>
			<div :class="$style.titleCol">
				<div :class="$style.name">{{ displayName }}</div>
				<div :class="$style.host">@{{ unicodeHost }}</div>
				<div v-if="softwareLabel" :class="$style.software">{{ softwareLabel }}</div>
			</div>
		</div>

		<div v-if="loading && !summary" :class="$style.loading">
			<MkLoading mini/>
		</div>

		<template v-else-if="summary">
			<p v-if="summary.description" :class="$style.description">{{ summary.description }}</p>

			<div :class="$style.statsGrid">
				<div :class="$style.statItem">
					<span :class="$style.statLabel">{{ i18n.ts.users }}</span>
					<strong :class="$style.statValue">{{ number(summary.usersCount) }}</strong>
				</div>
				<div :class="$style.statItem">
					<span :class="$style.statLabel">{{ i18n.ts.notes }}</span>
					<strong :class="$style.statValue">{{ number(summary.notesCount) }}</strong>
				</div>
				<div v-if="summary.followingCount != null" :class="$style.statItem">
					<span :class="$style.statLabel">{{ i18n.ts.following }}</span>
					<strong :class="$style.statValue">{{ number(summary.followingCount) }}</strong>
				</div>
				<div v-if="summary.followersCount != null" :class="$style.statItem">
					<span :class="$style.statLabel">{{ i18n.ts.followers }}</span>
					<strong :class="$style.statValue">{{ number(summary.followersCount) }}</strong>
				</div>
			</div>

			<dl v-if="summary.maintainerName || summary.maintainerEmail" :class="$style.metaList">
				<div v-if="summary.maintainerName" :class="$style.metaRow">
					<dt>{{ i18n.ts.administrator }}</dt>
					<dd>{{ summary.maintainerName }}</dd>
				</div>
				<div v-if="summary.maintainerEmail" :class="$style.metaRow">
					<dt>{{ i18n.ts.emailAddress }}</dt>
					<dd>{{ summary.maintainerEmail }}</dd>
				</div>
			</dl>
		</template>

		<div :class="$style.footerLinks">
			<a :href="`https://${host}`" target="_blank" rel="noopener noreferrer" :class="$style.actionLink">
				<i class="ti ti-external-link"></i> https://{{ unicodeHost }}
			</a>
			<MkA :to="isLocal ? '/about' : `/instance-info/${host}`" :class="$style.actionLink" @click="close()">
				<i class="ti ti-info-circle"></i> {{ i18n.ts.instanceInfo }}
			</MkA>
		</div>
	</div>
</MkModalWindow>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref, useTemplateRef } from 'vue';
import { toUnicode } from 'punycode.js';
import * as Misskey from 'misskey-js';
import MkModalWindow from '@/components/MkModalWindow.vue';
import { misskeyApi } from '@/utility/misskey-api.js';
import { instance } from '@/instance.js';
import { i18n } from '@/i18n.js';
import number from '@/filters/number.js';

const props = defineProps<{
	host: string;
	initialInstance?: Misskey.entities.UserLite['instance'];
	isLocal?: boolean;
}>();

const emit = defineEmits<{
	(ev: 'closed'): void;
}>();

const dialogEl = useTemplateRef('dialogEl');
const loadedInstance = ref<Misskey.entities.FederationInstance | null>(null);
const localStats = ref<{ usersCount: number; notesCount: number } | null>(null);
const loading = ref(true);

const unicodeHost = computed(() => toUnicode(props.host));
const themeColor = computed(() => (
	props.isLocal
		? (instance.themeColor ?? null)
		: (loadedInstance.value?.themeColor ?? props.initialInstance?.themeColor ?? null)
));
const iconUrl = computed(() => (
	props.isLocal
		? (instance.iconUrl ?? null)
		: (loadedInstance.value?.iconUrl ?? loadedInstance.value?.faviconUrl ?? props.initialInstance?.iconUrl ?? props.initialInstance?.faviconUrl ?? null)
));
const displayName = computed(() => (
	props.isLocal
		? (instance.name ?? unicodeHost.value)
		: (loadedInstance.value?.name ?? props.initialInstance?.name ?? unicodeHost.value)
));
const softwareLabel = computed(() => {
	if (props.isLocal) {
		return instance.version ? `Misskey ${instance.version}` : 'Misskey';
	}
	const name = loadedInstance.value?.softwareName ?? props.initialInstance?.softwareName;
	const ver = loadedInstance.value?.softwareVersion ?? props.initialInstance?.softwareVersion;
	if (!name && !ver) return '';
	return [name, ver].filter(Boolean).join(' ');
});

const summary = computed(() => {
	if (props.isLocal) {
		if (!localStats.value) return null;
		return {
			description: instance.description ?? null,
			usersCount: localStats.value.usersCount,
			notesCount: localStats.value.notesCount,
			followingCount: null as number | null,
			followersCount: null as number | null,
			maintainerName: instance.maintainerName ?? null,
			maintainerEmail: instance.maintainerEmail ?? null,
		};
	}
	if (!loadedInstance.value) return null;
	return {
		description: loadedInstance.value.description,
		usersCount: loadedInstance.value.usersCount,
		notesCount: loadedInstance.value.notesCount,
		followingCount: loadedInstance.value.followingCount,
		followersCount: loadedInstance.value.followersCount,
		maintainerName: loadedInstance.value.maintainerName,
		maintainerEmail: loadedInstance.value.maintainerEmail,
	};
});

function close() {
	dialogEl.value?.close();
}

onMounted(async () => {
	loading.value = true;
	if (props.isLocal) {
		const stats = await misskeyApi('stats', {}).catch(() => null);
		if (stats) {
			localStats.value = {
				usersCount: stats.usersCount,
				notesCount: stats.notesCount,
			};
		}
	} else {
		loadedInstance.value = await misskeyApi('federation/show-instance', { host: props.host }).catch(() => null);
	}
	loading.value = false;
});
</script>

<style lang="scss" module>
.root {
	padding: 16px 20px 20px;
}

.accentBar {
	height: 6px;
	border-radius: 999px;
	margin-bottom: 14px;
}

.headerCard {
	display: flex;
	align-items: center;
	gap: 12px;
	margin-bottom: 14px;
}

.icon,
.iconFallback {
	width: 48px;
	height: 48px;
	border-radius: var(--pakki-radius-avatar, 12px);
	corner-shape: var(--pakki-corner, round);
	object-fit: cover;
	flex-shrink: 0;
}

.iconFallback {
	display: flex;
	align-items: center;
	justify-content: center;
	background: var(--MI_THEME-X5);
	font-size: 20px;
}

.titleCol {
	min-width: 0;
	flex: 1;
}

.name {
	font-weight: 700;
	font-size: 1.05em;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.host {
	font-size: 0.88em;
	opacity: 0.72;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.software {
	margin-top: 2px;
	font-size: 0.8em;
	opacity: 0.64;
}

.loading {
	padding: 24px 0;
	display: flex;
	justify-content: center;
}

.description {
	margin: 0 0 14px;
	font-size: 0.92em;
	line-height: 1.5;
	white-space: pre-wrap;
	word-break: break-word;
}

.statsGrid {
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 8px;
	margin-bottom: 14px;
}

.statItem {
	display: flex;
	flex-direction: column;
	gap: 2px;
	padding: 10px 12px;
	border-radius: var(--pakki-radius-md, 12px);
	corner-shape: var(--pakki-corner, round);
	background: var(--MI_THEME-X5);
}

.statLabel {
	font-size: 0.78em;
	opacity: 0.7;
}

.statValue {
	font-size: 1em;
}

.metaList {
	margin: 0 0 14px;
	padding: 10px 12px;
	border-radius: var(--pakki-radius-md, 12px);
	corner-shape: var(--pakki-corner, round);
	background: var(--MI_THEME-X5);
	display: flex;
	flex-direction: column;
	gap: 6px;
}

.metaRow {
	display: flex;
	justify-content: space-between;
	gap: 12px;
	font-size: 0.86em;

	> dt {
		opacity: 0.7;
	}

	> dd {
		margin: 0;
		text-align: right;
		word-break: break-all;
	}
}

.footerLinks {
	display: flex;
	flex-wrap: wrap;
	gap: 10px;
	margin-top: 8px;
}

.actionLink {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	padding: 8px 12px;
	border-radius: var(--pakki-radius-sm, 10px);
	corner-shape: var(--pakki-corner, round);
	background: var(--MI_THEME-X5);
	font-size: 0.86em;
	text-decoration: none;

	&:hover {
		text-decoration: underline;
	}
}
</style>
