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
				<XMessage :message="message" :user="message.fromUser" :isSearchResult="true"/>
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
import MkButton from '@/components/MkButton.vue';
import { i18n } from '@/i18n.js';
import { ensureSignin } from '@/i.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import MkInput from '@/components/MkInput.vue';
import MkFoldableSection from '@/components/MkFoldableSection.vue';
import { noteToUnifiedMessage } from '@/utility/direct-message.js';
import type { UnifiedChatMessage } from '@/utility/direct-message.js';

const $i = ensureSignin();

const props = defineProps<{
	userId?: string;
	roomId?: string;
	isFederated?: boolean;
	peer?: Misskey.entities.UserLite | null;
	participantIds?: string[];
	peersMap?: ReadonlyMap<string, Misskey.entities.UserLite>;
}>();

const searchQuery = ref('');
const searched = ref(false);
const searchResults = ref<(UnifiedChatMessage | Misskey.entities.ChatMessage)[]>([]);

async function search() {
	if (props.participantIds && props.participantIds.length >= 2) {
		const notes = await misskeyApi('notes/direct-messages', {
			query: searchQuery.value,
			participantIds: props.participantIds,
			limit: 20,
		});
		const map = props.peersMap ?? new Map<string, Misskey.entities.UserLite>();
		searchResults.value = notes.map((note) => noteToUnifiedMessage(note, $i, map));
		searched.value = true;
		return;
	}

	if (props.isFederated && props.userId && props.peer) {
		const notes = await misskeyApi('notes/direct-messages', {
			query: searchQuery.value,
			userId: props.userId,
			limit: 20,
		});
		searchResults.value = notes.map((note) => noteToUnifiedMessage(note, $i, props.peer!));
		searched.value = true;
		return;
	}

	const [chatRes, directNotes] = await Promise.all([
		$i.policies.chatAvailability !== 'unavailable'
			? misskeyApi('chat/messages/search', {
				query: searchQuery.value,
				roomId: props.roomId,
				userId: props.userId,
			})
			: Promise.resolve([] as Misskey.entities.ChatMessage[]),
		props.userId && props.peer
			? misskeyApi('notes/direct-messages', {
				query: searchQuery.value,
				userId: props.userId,
				limit: 20,
			})
			: Promise.resolve([] as Misskey.entities.Note[]),
	]);

	const mergedDirect = props.peer ? directNotes.map((note) => noteToUnifiedMessage(note, $i, props.peer!)) : [];
	searchResults.value = [...chatRes, ...mergedDirect]
		.toSorted((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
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
