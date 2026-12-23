<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkModalWindow
	ref="dialogEl"
	:width="560"
	:height="620"
	:withOkButton="false"
	@click="close()"
	@close="close()"
	@closed="emit('closed')"
	@esc="close()"
>
	<template #header>
		<i class="ti ti-history" style="margin-right: 6px;"></i>{{ i18n.ts.editHistory }}
	</template>

	<div class="_spacer">
		<MkLoading v-if="loading"/>
		<MkError v-else-if="error" @retry="fetchHistory()"/>
		<div v-else class="_gaps_m" data-testid="note-edit-history-list">
			<article
				v-for="rev in revisions"
				:key="rev.key"
				class="_panel"
				:class="$style.revision"
				data-testid="note-edit-history-item"
			>
				<header :class="$style.header">
					<MkTime :time="rev.createdAt" mode="detail"/>
					<span v-if="rev.isCurrent" :class="$style.badge">{{ i18n.ts.currentVersion }}</span>
				</header>

				<div v-if="rev.cw != null" :class="$style.cw">
					<div>
						<i class="ti ti-eye-off" style="margin-right: 4px; opacity: 0.7;"></i>
						<Mfm
							v-if="rev.cw !== ''"
							:text="rev.cw"
							:author="author"
							:nyaize="'respect'"
							:emojiUrls="rev.emojiUrls"
							class="_textAutoSpacing"
						/>
					</div>
					<MkCwButton
						:modelValue="Boolean(expandedRevisions[rev.key])"
						:text="rev.text"
						:files="rev.files"
						:poll="rev.poll"
						@click.stop
						@update:modelValue="v => expandedRevisions[rev.key] = v"
					/>
				</div>

				<template v-if="rev.cw == null || expandedRevisions[rev.key]">
					<div v-if="rev.text" :class="$style.text">
						<Mfm
							:text="rev.text"
							:author="author"
							:nyaize="'respect'"
							:emojiUrls="rev.emojiUrls"
							class="_selectable _textAutoSpacing"
						/>
					</div>

					<div v-if="rev.files.length > 0" :class="$style.files">
						<MkMediaList :mediaList="rev.files" :user="author"/>
						<div v-if="rev.files.some(f => f.comment)" :class="$style.captions">
							<div v-for="file in rev.files.filter(f => f.comment)" :key="file.id" :class="$style.captionItem">
								<span :class="$style.captionName">{{ file.name }}:</span> {{ file.comment }}
							</div>
						</div>
					</div>

					<div v-if="rev.poll" :class="$style.poll">
						<div v-for="(choice, cIdx) in rev.poll.choices" :key="cIdx" :class="$style.pollChoice">
							<span>{{ choice.text }}</span>
							<span :class="$style.pollVotes">{{ choice.votes }}</span>
						</div>
					</div>
				</template>
			</article>
		</div>
	</div>
</MkModalWindow>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref, useTemplateRef } from 'vue';
import * as Misskey from 'misskey-js';
import MkModalWindow from '@/components/MkModalWindow.vue';
import MkMediaList from '@/components/MkMediaList.vue';
import MkCwButton from '@/components/MkCwButton.vue';
import { misskeyApi } from '@/utility/misskey-api.js';
import { i18n } from '@/i18n.js';

type HistoryRevisionView = {
	key: string;
	createdAt: string;
	isCurrent: boolean;
	cw: string | null;
	text: string | null;
	files: Misskey.entities.DriveFile[];
	emojiUrls?: Record<string, string>;
	poll: Misskey.entities.Note['poll'];
};

const props = defineProps<{
	note: Misskey.entities.Note;
}>();

const emit = defineEmits<{
	(ev: 'closed'): void;
}>();

const dialogEl = useTemplateRef('dialogEl');
const loading = ref(true);
const error = ref(false);
const fetchedNote = ref<Misskey.entities.Note | null>(null);
const expandedRevisions = ref<Record<string, boolean>>({});

const author = computed(() => fetchedNote.value?.user ?? props.note.user);

const revisions = computed<HistoryRevisionView[]>(() => {
	const current = fetchedNote.value ?? props.note;
	const past = (current.history ?? []).map<HistoryRevisionView>((rev, idx) => ({
		key: `past-${idx}-${rev.createdAt}`,
		createdAt: rev.createdAt,
		isCurrent: false,
		cw: rev.cw ?? null,
		text: rev.text ?? null,
		files: rev.files ?? [],
		emojiUrls: rev.emojiUrls,
		poll: rev.poll ?? null,
	}));
	const latest: HistoryRevisionView = {
		key: `current-${current.updatedAt ?? current.createdAt}`,
		createdAt: current.updatedAt ?? current.createdAt,
		isCurrent: true,
		cw: current.cw ?? null,
		text: current.text ?? null,
		files: current.files ?? [],
		emojiUrls: current.emojis,
		poll: current.poll ?? null,
	};
	return [...past, latest].toReversed();
});

async function fetchHistory() {
	loading.value = true;
	error.value = false;
	expandedRevisions.value = {};
	try {
		fetchedNote.value = await misskeyApi('notes/show', {
			noteId: props.note.id,
			withHistory: true,
		});
	} catch {
		error.value = true;
	} finally {
		loading.value = false;
	}
}

function close() {
	dialogEl.value?.close();
}

onMounted(() => {
	void fetchHistory();
});
</script>

<style lang="scss" module>
.revision {
	padding: 14px 16px;
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	font-size: 0.88em;
	opacity: 0.8;
}

.badge {
	padding: 2px 8px;
	border-radius: 999px;
	font-size: 0.85em;
	font-weight: 600;
	color: var(--MI_THEME-accent);
	background: var(--MI_THEME-accentedBg);
}

.cw {
	display: flex;
	flex-direction: column;
	gap: 6px;
	font-weight: bold;
	padding-bottom: 4px;
	border-bottom: 1px dashed var(--MI_THEME-divider);
}

.text {
	overflow-wrap: break-word;
}

.files {
	display: flex;
	flex-direction: column;
	gap: 6px;
}

.captions {
	display: flex;
	flex-direction: column;
	gap: 4px;
	font-size: 0.85em;
	opacity: 0.8;
}

.captionItem {
	overflow-wrap: break-word;
}

.captionName {
	font-weight: 600;
}

.poll {
	display: flex;
	flex-direction: column;
	gap: 4px;
	font-size: 0.9em;
}

.pollChoice {
	display: flex;
	justify-content: space-between;
	gap: 12px;
	padding: 6px 10px;
	border-radius: 6px;
	background: var(--MI_THEME-bg);
}

.pollVotes {
	opacity: 0.75;
	font-variant-numeric: tabular-nums;
}
</style>
