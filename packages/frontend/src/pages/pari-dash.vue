<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader>
	<div ref="stageHostEl" :class="$style.stageHost"></div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { onMounted, onUnmounted, useTemplateRef } from 'vue';
import '@@/js/games/pari-dash/pari-dash.css';
import type { PariDashHandle, PariDashRankingResponse, PariDashStartResponse, PariDashSubmitResponse } from '@@/js/games/pari-dash/types.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import { misskeyApi, misskeyApiGet } from '@/utility/misskey-api.js';
import { useStream } from '@/stream.js';
import { useRouter } from '@/router.js';
import * as os from '@/os.js';

const router = useRouter();
const stageHostEl = useTemplateRef<HTMLDivElement>('stageHostEl');
let stageHandle: PariDashHandle | null = null;
let disposed = false;

onMounted(async () => {
	const host = stageHostEl.value;
	if (!host) return;
	const { mountPariDashStage } = await import('@@/js/games/pari-dash/pari-dash-stage.js');
	if (disposed || !stageHostEl.value) return;

	stageHandle = mountPariDashStage(host, {
		user: $i ? {
			id: $i.id,
			name: $i.name || $i.username,
			username: $i.username,
			avatarUrl: $i.avatarUrl,
		} : null,
		gameUrl: `${window.location.origin}/pari-dash`,
		onStartRun: async () => {
			return await misskeyApi('pari-games/start', { gameId: 'pari-dash' }) as unknown as PariDashStartResponse;
		},
		onSubmitScore: async (payload) => {
			return await misskeyApi('pari-games/submit', {
				gameId: 'pari-dash',
				...payload,
			}) as unknown as PariDashSubmitResponse;
		},
		onFetchRanking: async (scope) => {
			return await misskeyApiGet('pari-games/ranking', {
				gameId: 'pari-dash',
				scope,
				limit: 20,
			}) as unknown as PariDashRankingResponse;
		},
		connectChannel: () => {
			const conn = useStream().useChannel('pariDash');
			return {
				onWelcome: (cb) => conn.on('welcome', cb),
				onState: (cb) => conn.on('state', cb),
				onHit: (cb) => conn.on('hit', cb),
				onPickup: (cb) => conn.on('pickup', cb),
				onRam: (cb) => conn.on('ram', cb),
				onPong: (cb) => conn.on('pong', cb),
				onLeave: (cb) => conn.on('leave', cb),
				sendState: (payload) => conn.send('state', payload),
				sendHit: (payload) => conn.send('hit', payload),
				sendPickup: (payload) => conn.send('pickup', payload),
				sendRam: (payload) => conn.send('ram', payload),
				sendPing: (payload) => conn.send('ping', payload),
				sendLeave: () => conn.send('leave', {}),
				dispose: () => conn.dispose(),
			};
		},
		onShare: $i ? ({ text }) => {
			void os.post({
				initialText: text,
				instant: true,
			});
		} : undefined,
		onExit: () => {
			router.push('/games');
		},
	});
});

onUnmounted(() => {
	disposed = true;
	if (stageHandle) {
		stageHandle.destroy();
		stageHandle = null;
	}
});

definePage(() => ({
	title: i18n.ts._pariDash.title,
	icon: 'ti ti-sparkles',
}));
</script>

<style lang="scss" module>
.stageHost {
	width: 100%;
	height: calc(100dvh - var(--MI_stickyTop, 56px));
	min-height: 520px;
	overflow: hidden;
}
</style>
