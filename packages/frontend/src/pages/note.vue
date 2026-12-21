<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader :actions="headerActions" :tabs="headerTabs">
	<div class="_spacer" style="--MI_SPACER-w: 800px;">
		<Transition :name="prefer.s.animation ? 'fade' : ''" mode="out-in">
			<div v-if="note">
				<div v-if="showNext" class="_margin">
					<MkNotesTimeline direction="up" :withControl="false" :pullToRefresh="false" class="" :paginator="showNext === 'channel' ? nextChannelPaginator : nextUserPaginator" :noGap="true" :forceDisableInfiniteScroll="true" />
				</div>

				<div class="_margin">
					<div v-if="!showNext" class="_buttons" :class="$style.loadNext">
						<MkButton v-if="note.channelId" rounded :class="$style.loadButton" @click="showNext = 'channel'"><i class="ti ti-chevron-up"></i> <i class="ti ti-device-tv"></i></MkButton>
						<MkButton rounded :class="$style.loadButton" @click="showNext = 'user'"><i class="ti ti-chevron-up"></i> <i class="ti ti-user"></i></MkButton>
					</div>
					<div class="_margin _gaps_s">
						<MkRemoteCaution v-if="note.user.host != null" :href="note.url ?? note.uri"/>
						<MkNoteDetailed :key="note.id" v-model:note="note" :initialTab="initialTab" :class="$style.note"/>
					</div>
					<div v-if="clips && clips.length > 0" class="_margin">
						<div style="font-weight: bold; padding: 12px;">{{ i18n.ts.clip }}</div>
						<div class="_gaps">
							<MkClipPreview v-for="item in clips" :key="item.id" :clip="item"/>
						</div>
					</div>
					<div v-if="!showPrev" class="_buttons" :class="$style.loadPrev">
						<MkButton v-if="note.channelId" rounded :class="$style.loadButton" @click="showPrev = 'channel'"><i class="ti ti-chevron-down"></i> <i class="ti ti-device-tv"></i></MkButton>
						<MkButton rounded :class="$style.loadButton" @click="showPrev = 'user'"><i class="ti ti-chevron-down"></i> <i class="ti ti-user"></i></MkButton>
					</div>
				</div>

				<div v-if="showPrev" class="_margin">
					<MkNotesTimeline :withControl="false" :pullToRefresh="false" class="" :paginator="showPrev === 'channel' ? prevChannelPaginator : prevUserPaginator" :noGap="true"/>
				</div>
			</div>
			<MkError v-else-if="error" @retry="fetchNote()"/>
			<MkLoading v-else/>
		</Transition>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, watch, ref, markRaw, onActivated, onDeactivated, onBeforeUnmount } from 'vue';
import * as Misskey from 'misskey-js';
import { host } from '@@/js/config.js';
import MkNoteDetailed from '@/components/MkNoteDetailed.vue';
import MkNotesTimeline from '@/components/MkNotesTimeline.vue';
import MkRemoteCaution from '@/components/MkRemoteCaution.vue';
import MkButton from '@/components/MkButton.vue';
import { misskeyApi } from '@/utility/misskey-api.js';
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';
import { dateString } from '@/filters/date.js';
import MkClipPreview from '@/components/MkClipPreview.vue';
import { prefer } from '@/preferences.js';
import { pleaseLogin } from '@/utility/please-login.js';
import { getAppearNote } from '@/utility/get-appear-note.js';
import { serverContext, assertServerContext } from '@/server-context.js';
import { $i } from '@/i.js';
import { Paginator } from '@/utility/paginator.js';
import { timelineCachePool } from '@/utility/timeline-cache.js';

const CTX_NOTE = !$i && assertServerContext(serverContext, 'note') ? serverContext.note : null;

const props = defineProps<{
	noteId: string;
	initialTab?: string;
}>();

const note = ref<null | Misskey.entities.Note>(CTX_NOTE);
const clips = ref<Misskey.entities.Clip[]>();
const showPrev = ref<'user' | 'channel' | false>(false);
const showNext = ref<'user' | 'channel' | false>(false);
const initialTab = computed<'reactions' | 'replies' | 'renotes' | undefined>(() => {
	if (['reactions', 'replies', 'renotes'].includes(props.initialTab ?? '')) {
		return props.initialTab as 'reactions' | 'replies' | 'renotes';
	}
	return undefined;
});
const error = ref();

const prevUserPaginator = markRaw(new Paginator('users/notes', {
	limit: 10,
	initialId: props.noteId,
	useShallowRef: true,
	computedParams: computed(() => note.value ? ({
		userId: note.value.userId,
		excludeDirectMessages: true,
	}) : undefined),
}));

const nextUserPaginator = markRaw(new Paginator('users/notes', {
	limit: 10,
	initialId: props.noteId,
	initialDirection: 'newer',
	useShallowRef: true,
	computedParams: computed(() => note.value ? ({
		userId: note.value.userId,
		excludeDirectMessages: true,
	}) : undefined),
}));

const prevChannelPaginator = markRaw(new Paginator('channels/timeline', {
	limit: 10,
	initialId: props.noteId,
	useShallowRef: true,
	computedParams: computed(() => note.value && note.value.channelId != null ? ({
		channelId: note.value.channelId,
	}) : undefined),
}));

const nextChannelPaginator = markRaw(new Paginator('channels/timeline', {
	limit: 10,
	initialId: props.noteId,
	initialDirection: 'newer',
	useShallowRef: true,
	computedParams: computed(() => note.value && note.value.channelId != null ? ({
		channelId: note.value.channelId,
	}) : undefined),
}));

const SIGNIN_REQUIRED_ERROR_IDS = new Set([
	'fbcc002d-37d9-4944-a6b0-d9e29f2d33ab',
	'145f88d2-b03d-4087-8143-a78928883c4b',
]);
const NO_SUCH_NOTE_ERROR_ID = '24fcbfc6-2e37-42b6-8388-c29b3861a08d';

function getNoteErrorFields(err: unknown): { id: string | null; code: string | null; status: number | null } {
	if (!err || typeof err !== 'object') return { id: null, code: null, status: null };
	const candidate = err as {
		id?: unknown;
		code?: unknown;
		status?: unknown;
		statusCode?: unknown;
		httpStatusCode?: unknown;
		info?: { id?: unknown; code?: unknown; httpStatusCode?: unknown };
	};
	const id = typeof candidate.id === 'string'
		? candidate.id
		: typeof candidate.info?.id === 'string'
			? candidate.info.id
			: null;
	const code = typeof candidate.code === 'string'
		? candidate.code
		: typeof candidate.info?.code === 'string'
			? candidate.info.code
			: null;
	const rawStatus = candidate.httpStatusCode ?? candidate.statusCode ?? candidate.status ?? candidate.info?.httpStatusCode;
	const status = typeof rawStatus === 'number' ? rawStatus : null;
	return { id, code, status };
}

function isDefinitiveNoteError(err: unknown): boolean {
	const { id, code, status } = getNoteErrorFields(err);
	if (id != null && (id === NO_SUCH_NOTE_ERROR_ID || SIGNIN_REQUIRED_ERROR_IDS.has(id))) return true;
	if (status === 401 || status === 403 || status === 404) return true;
	return code === 'NO_SUCH_NOTE'
		|| code === 'CONTENT_RESTRICTED_BY_USER'
		|| code === 'CONTENT_RESTRICTED_BY_SERVER'
		|| code === 'ACCESS_DENIED'
		|| code === 'PERMISSION_DENIED'
		|| code === 'AUTHENTICATION_FAILED';
}

let fetchNoteToken = 0;
let fetchNotePending = false;
let refetchNoteOnActivate = false;

function fetchNote() {
	const token = ++fetchNoteToken;
	fetchNotePending = false;
	refetchNoteOnActivate = false;
	const targetId = props.noteId;
	showPrev.value = false;
	showNext.value = false;
	clips.value = undefined;
	error.value = undefined;

	if (CTX_NOTE && CTX_NOTE.id === targetId) {
		note.value = CTX_NOTE;
		return;
	}

	const cached = timelineCachePool.findNoteById(targetId);
	note.value = cached;
	fetchNotePending = true;

	misskeyApi('notes/show', {
		noteId: targetId,
	}).then(res => {
		if (token !== fetchNoteToken) return;
		note.value = res;
		const appearNote = getAppearNote(res) ?? res;
		if ((appearNote.clippedCount ?? 0) > 0 || new Date(appearNote.createdAt).getTime() < new Date('2023-10-01').getTime()) {
			misskeyApi('notes/clips', {
				noteId: appearNote.id,
			}).then((_clips) => {
				if (token === fetchNoteToken) {
					clips.value = _clips;
				}
			}).finally(() => {
				if (token === fetchNoteToken) {
					fetchNotePending = false;
				}
			});
		} else {
			fetchNotePending = false;
		}
	}).catch(err => {
		if (token !== fetchNoteToken) return;
		fetchNotePending = false;
		const { id: errId } = getNoteErrorFields(err);
		if (errId != null && SIGNIN_REQUIRED_ERROR_IDS.has(errId)) {
			pleaseLogin({
				path: '/',
				message: errId === 'fbcc002d-37d9-4944-a6b0-d9e29f2d33ab' ? i18n.ts.thisContentsAreMarkedAsSigninRequiredByAuthor : i18n.ts.signinOrContinueOnRemote,
				openOnRemote: {
					type: 'lookup',
					url: `https://${host}/notes/${targetId}`,
				},
			});
		}
		if (isDefinitiveNoteError(err)) {
			note.value = null;
			clips.value = undefined;
			error.value = err;
			return;
		}
		if (note.value == null) {
			error.value = err;
		}
	});
}

onActivated(() => {
	if (refetchNoteOnActivate) {
		refetchNoteOnActivate = false;
		fetchNote();
	}
});

onDeactivated(() => {
	if (fetchNotePending) {
		fetchNotePending = false;
		refetchNoteOnActivate = true;
	}
	fetchNoteToken++;
});

onBeforeUnmount(() => {
	fetchNotePending = false;
	refetchNoteOnActivate = false;
	fetchNoteToken++;
});

watch(() => props.noteId, fetchNote, {
	immediate: true,
});

const headerActions = computed(() => []);

const headerTabs = computed(() => []);

definePage(() => ({
	title: i18n.ts.note,
	...note.value ? {
		subtitle: dateString(note.value.createdAt),
		avatar: note.value.user,
		path: `/notes/${note.value.id}`,
		share: {
			title: i18n.tsx.noteOf({ user: note.value.user.name ?? note.value.user.username }),
			text: note.value.text,
		},
	} : {},
}));
</script>

<style lang="scss" module>
.fade-enter-active,
.fade-leave-active {
	transition: opacity 0.125s ease;
}
.fade-enter-from,
.fade-leave-to {
	opacity: 0;
}

.loadNext,
.loadPrev {
	justify-content: center;
}

.loadNext {
	margin-bottom: var(--MI-margin);
}

.loadPrev {
	margin-top: var(--MI-margin);
}

.loadButton {
	min-width: 0;
}

.note {
	border-radius: var(--MI-radius);
	background: var(--MI_THEME-panel);
}
</style>
