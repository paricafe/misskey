<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div class="_gaps">
	<MkInput
		v-model="searchQuery"
		:placeholder="i18n.ts._chat.searchMessages"
		type="search"
		@enter="search()"
	>
		<template #prefix><i class="ti ti-search"></i></template>
	</MkInput>

	<MkButton primary rounded @click="search">{{ i18n.ts.search }}</MkButton>

	<MkFoldableSection v-if="searched">
		<template #header>{{ i18n.ts.searchResult }}</template>

		<div v-if="searchResults.length > 0" class="_gaps_s">
			<div v-for="message in searchResults" :key="message.id" :class="$style.searchResultItem">
				<XMessage :message="message" :isSearchResult="true"/>
			</div>
		</div>
		<MkResult v-else type="notFound"/>
	</MkFoldableSection>
</div>
</template>

<script lang="ts" setup>
import { ref } from 'vue';
import * as Misskey from 'misskey-js';
import XMessage from './XMessage.vue';
import type { NormalizedChatMessage } from '@/utility/unified-chat.js';
import MkButton from '@/components/MkButton.vue';
import { i18n } from '@/i18n.js';
import { ensureSignin } from '@/i.js';
import MkInput from '@/components/MkInput.vue';
import MkFoldableSection from '@/components/MkFoldableSection.vue';
import { searchUnifiedChatMessages } from '@/utility/unified-chat.js';

const $i = ensureSignin();

const props = defineProps<{
	userId?: string;
	roomId?: string;
	peer?: Misskey.entities.UserLite | null;
	directPeers?: Misskey.entities.UserLite[];
	isFederated?: boolean;
}>();

const searchQuery = ref('');
const searched = ref(false);
const searchResults = ref<NormalizedChatMessage[]>([]);

async function search() {
	const participantIds = (props.directPeers?.length ?? 0) >= 2
		? props.directPeers!.map(u => u.id).sort()
		: undefined;
	const peersMap = participantIds
		? new Map<string, Misskey.entities.UserLite>(props.directPeers!.map(u => [u.id, u]))
		: undefined;

	searchResults.value = await searchUnifiedChatMessages({
		query: searchQuery.value,
		me: $i,
		canLocalChat: $i.policies.chatAvailability !== 'unavailable',
		userId: props.userId,
		roomId: props.roomId,
		isFederated: props.isFederated,
		peer: props.peer,
		participantIds,
		peersMap,
	});
	searched.value = true;
}
</script>

<style lang="scss" module>
.searchResultItem {
	padding: 12px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 12px;
}
</style>
