<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div v-if="history.length > 0" class="_gaps_s">
	<MkA
		v-for="item in history"
		:key="item.key"
		:class="[$style.message, { [$style.isMe]: item.isMe, [$style.isRead]: item.isRead }]"
		class="_panel"
		:to="item.to"
	>
		<MkAvatar v-if="item.message.toRoomId" :class="$style.messageAvatar" :user="item.message.fromUser" indicator :preview="false"/>
		<MkAvatar v-else-if="item.other" :class="$style.messageAvatar" :user="item.other" indicator :preview="false"/>
		<div :class="$style.messageBody">
			<header v-if="item.message.toRoom" :class="$style.messageHeader">
				<span :class="$style.messageHeaderName"><i class="ti ti-users"></i> {{ item.message.toRoom.name }}</span>
				<MkTime :time="item.message.createdAt" :class="$style.messageHeaderTime"/>
			</header>
			<header v-else-if="item.groupPeers.length > 0" :class="$style.messageHeader">
				<span :class="$style.messageHeaderName"><i class="ti ti-users"></i> {{ item.groupTitle }}</span>
				<MkTime :time="item.message.createdAt" :class="$style.messageHeaderTime"/>
			</header>
			<header v-else-if="item.other" :class="$style.messageHeader">
				<MkUserName :class="$style.messageHeaderName" :user="item.other"/>
				<MkAcct :class="$style.messageHeaderUsername" :user="item.other"/>
				<MkTime :time="item.message.createdAt" :class="$style.messageHeaderTime"/>
			</header>
			<div :class="$style.messageBodyText">
				<span v-if="item.isMe" :class="$style.youSaid">{{ i18n.ts.you }}:</span>{{ item.message.text ?? (item.message.file ? `[${item.message.file.name}]` : '') }}
			</div>
		</div>
	</MkA>
</div>
<MkResult v-if="!initializing && history.length == 0" type="empty" :text="i18n.ts._chat.noHistory"/>
<MkLoading v-if="initializing"/>
</template>

<script lang="ts" setup>
import { onActivated, onDeactivated, onMounted, ref } from 'vue';
import { useInterval } from '@@/js/use-interval.js';
import type { UnifiedChatHistoryEntry } from '@/utility/unified-chat.js';
import { i18n } from '@/i18n.js';
import { ensureSignin } from '@/i.js';
import { store } from '@/store.js';
import { fetchUnifiedChatHistory } from '@/utility/unified-chat.js';

const $i = ensureSignin();

const history = ref<UnifiedChatHistoryEntry[]>([]);

const initializing = ref(true);
const fetching = ref(false);

const CHAT_HISTORY_ERROR_BACKOFF_MS = 15_000;
let lastHistoryErrorAt = 0;

async function fetchHistory(force = false) {
	if (fetching.value) return;
	if (!force && lastHistoryErrorAt > 0 && (Date.now() - lastHistoryErrorAt) < CHAT_HISTORY_ERROR_BACKOFF_MS) return;

	fetching.value = true;

	try {
		history.value = await fetchUnifiedChatHistory($i, $i.policies.chatAvailability !== 'unavailable');
		lastHistoryErrorAt = 0;
	} catch {
		lastHistoryErrorAt = Date.now();
	} finally {
		fetching.value = false;
		initializing.value = false;
	}
}

let isActivated = true;

onActivated(() => {
	isActivated = true;
});

onDeactivated(() => {
	isActivated = false;
});

const CHAT_HISTORY_POLL_MS = store.s.realtimeMode ? 1000 * 30 : 1000 * 10;

useInterval(() => {
	if (isActivated) {
		fetchHistory();
	}
}, CHAT_HISTORY_POLL_MS, {
	immediate: false,
	afterMounted: true,
});

onActivated(() => {
	fetchHistory();
});

onMounted(() => {
	fetchHistory();
});
</script>

<style lang="scss" module>
.message {
	position: relative;
	display: flex;
	padding: 16px 24px;

	&.isRead,
	&.isMe {
		opacity: 0.8;
	}

	&:not(.isMe):not(.isRead) {
		&::before {
			content: '';
			position: absolute;
			top: 8px;
			right: 8px;
			width: 8px;
			height: 8px;
			border-radius: 100%;
			background-color: var(--MI_THEME-accent);
		}
	}
}

@container (max-width: 500px) {
	.message {
		font-size: 90%;
		padding: 14px 20px;
	}
}

@container (max-width: 450px) {
	.message {
		font-size: 80%;
		padding: 12px 16px;
	}
}

.messageAvatar {
	width: 50px;
	height: 50px;
	margin: 0 16px 0 0;
}

@container (max-width: 500px) {
	.messageAvatar {
		width: 45px;
		height: 45px;
	}
}

@container (max-width: 450px) {
	.messageAvatar {
		width: 40px;
		height: 40px;
	}
}

.messageBody {
	flex: 1;
	min-width: 0;
}

.messageHeader {
	display: flex;
	align-items: center;
	margin-bottom: 2px;
	white-space: nowrap;
	overflow: clip;
}

.messageHeaderName {
	margin: 0;
	padding: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	font-size: 1em;
	font-weight: bold;
}

.messageHeaderUsername {
	margin: 0 8px;
}

.messageHeaderTime {
	margin-left: auto;
}

.messageBodyText {
	overflow: hidden;
	overflow-wrap: break-word;
	font-size: 1.1em;
}

.youSaid {
	font-weight: bold;
	margin-right: 0.5em;
}
</style>
