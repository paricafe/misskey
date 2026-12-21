<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader v-model:tab="tab" :actions="headerActions" :tabs="headerTabs" :swipable="true">
	<MkPolkadots v-if="tab === 'home'" accented :height="200" style="margin-bottom: -200px;"/>
	<div class="_spacer" style="--MI_SPACER-w: 700px;">
		<XHome v-if="tab === 'home'" :refreshKey="historyRefreshKey"/>
		<XInvitations v-else-if="tab === 'invitations'" @updated="pendingInvitationsCount = $event"/>
		<XJoiningRooms v-else-if="tab === 'joiningRooms'"/>
		<XOwnedRooms v-else-if="tab === 'ownedRooms'"/>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, onActivated, onMounted, ref } from 'vue';
import XHome from './home.home.vue';
import XInvitations from './home.invitations.vue';
import XJoiningRooms from './home.joiningRooms.vue';
import XOwnedRooms from './home.ownedRooms.vue';
import type { PageHeaderItem } from '@/types/page-header.js';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import { ensureSignin } from '@/i.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { updateCurrentAccount } from '@/accounts.js';
import { beginFederatedDmReadAll } from '@/utility/unified-chat.js';
import * as os from '@/os.js';
import MkPolkadots from '@/components/MkPolkadots.vue';

const $i = ensureSignin();

const tab = ref('home');
const historyRefreshKey = ref(0);
const pendingInvitationsCount = ref(0);

async function fetchPendingInvitationsCount() {
	if ($i.policies.chatAvailability === 'unavailable') {
		pendingInvitationsCount.value = 0;
		return;
	}
	const invitations = await misskeyApi('chat/rooms/invitations/inbox', { limit: 30 }).catch(() => null);
	if (Array.isArray(invitations)) {
		pendingInvitationsCount.value = invitations.length;
	}
}

const readingAll = ref(false);

async function readAllChatMessages() {
	if (readingAll.value) return;
	readingAll.value = true;
	const tracker = beginFederatedDmReadAll($i.id, Date.now());
	try {
		await os.apiWithDialog('chat/read-all', { includeDirectMessages: true });
		const { hasIncoming } = tracker.finish(true);
		updateCurrentAccount({
			hasUnreadChatMessages: false,
			...(hasIncoming ? {} : { hasUnreadDirectMessages: false }),
		});
		historyRefreshKey.value += 1;
	} finally {
		tracker.finish(false);
		readingAll.value = false;
	}
}

const headerActions = computed<PageHeaderItem[]>(() => [{
	text: i18n.ts.readAllChatMessages,
	icon: 'ti ti-checks',
	handler: () => {
		void readAllChatMessages();
	},
}]);

const headerTabs = computed(() => [{
	key: 'home',
	title: i18n.ts._chat.home,
	icon: 'ti ti-home',
}, {
	key: 'invitations',
	title: pendingInvitationsCount.value > 0
		? `${i18n.ts._chat.invitations} (${pendingInvitationsCount.value})`
		: i18n.ts._chat.invitations,
	icon: 'ti ti-ticket',
}, {
	key: 'joiningRooms',
	title: i18n.ts._chat.joiningRooms,
	icon: 'ti ti-users-group',
}, {
	key: 'ownedRooms',
	title: i18n.ts._chat.yourRooms,
	icon: 'ti ti-settings',
}]);

onMounted(() => {
	void fetchPendingInvitationsCount();
});

onActivated(() => {
	void fetchPendingInvitationsCount();
});

definePage(() => ({
	title: i18n.ts.directMessage,
	icon: 'ti ti-messages',
}));
</script>

<style lang="scss" module>
</style>
