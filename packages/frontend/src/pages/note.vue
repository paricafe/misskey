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
						<MkSyncErrorBanner
							v-if="syncError"
							:kind="syncError"
							:retrying="retryingSync"
							@retry="fetchNote({ bypassIntentCache: true })"
						/>
						<MkRemoteCaution v-if="note.user.host != null" :href="note.url ?? note.uri"/>
						<MkNoteDetailed
							:key="`${note.id}:${getAppearNote(note)?.id ?? ''}:${note.isHidden ? '1' : '0'}:${getAppearNote(note)?.isHidden ? '1' : '0'}`"
							v-model:note="note"
							:initialTab="initialTab"
							:contextState="detailContextState"
							:detailContext="detailContext"
							:onRetryContext="() => fetchNote({ bypassIntentCache: true })"
							:class="$style.note"
						/>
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
			<MkError v-else-if="error" @retry="fetchNote({ bypassIntentCache: true })"/>
			<MkLoading v-else/>
		</Transition>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, watch, ref, shallowRef, markRaw, onActivated, onDeactivated, onBeforeUnmount } from 'vue';
import * as Misskey from 'misskey-js';
import { host } from '@@/js/config.js';
import {
	classifyApiSyncError,
	extractApiErrorStatusAndCode,
	isCallerAbortError,
	isMissingApiEndpointError,
} from '@@/js/network.js';
import type { ApiSyncErrorKind } from '@@/js/network.js';
import MkNoteDetailed from '@/components/MkNoteDetailed.vue';
import type { NoteDetailContextSeed, NoteDetailContextState } from '@/components/MkNoteDetailed.vue';
import MkNotesTimeline from '@/components/MkNotesTimeline.vue';
import MkRemoteCaution from '@/components/MkRemoteCaution.vue';
import MkSyncErrorBanner from '@/components/MkSyncErrorBanner.vue';
import MkButton from '@/components/MkButton.vue';
import { misskeyApi } from '@/utility/misskey-api.js';
import { fetchClassicNoteDetailWithIntent } from '@/utility/route-warmup.js';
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

const note = shallowRef<null | Misskey.entities.Note>(CTX_NOTE);
const clips = shallowRef<Misskey.entities.Clip[]>();
const detailContextState = ref<NoteDetailContextState>('loading');
const detailContext = shallowRef<NoteDetailContextSeed | null>(null);
const showPrev = ref<'user' | 'channel' | false>(false);
const showNext = ref<'user' | 'channel' | false>(false);
const initialTab = computed<'reactions' | 'replies' | 'renotes' | undefined>(() => {
	if (['reactions', 'replies', 'renotes'].includes(props.initialTab ?? '')) {
		return props.initialTab as 'reactions' | 'replies' | 'renotes';
	}
	return undefined;
});
const error = ref();
const syncError = ref<ApiSyncErrorKind | null>(null);
const retryingSync = ref(false);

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
	'3a8d5f24-9c61-4b7e-8d42-6f1a9c3e5b74',
	'9e2b7c46-1d83-4f5a-b390-4c6e8a2d9f18',
]);
const NO_SUCH_NOTE_ERROR_IDS = new Set([
	'24fcbfc6-2e37-42b6-8388-c29b3861a08d',
	'7c4e9a12-5b38-4d6f-9a21-8e3f1c5d7b90',
]);

function getNoteErrorFields(err: unknown): { id: string | null; code: string | null; status: number | null } {
	if (!err || typeof err !== 'object') return { id: null, code: null, status: null };
	const candidate = err as {
		id?: unknown;
		code?: unknown;
		status?: unknown;
		statusCode?: unknown;
		httpStatus?: unknown;
		httpStatusCode?: unknown;
		info?: { id?: unknown; code?: unknown; httpStatus?: unknown; httpStatusCode?: unknown };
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
	const rawStatus = candidate.httpStatus ?? candidate.httpStatusCode ?? candidate.statusCode ?? candidate.status ?? candidate.info?.httpStatus ?? candidate.info?.httpStatusCode;
	const status = typeof rawStatus === 'number' ? rawStatus : null;
	return { id, code, status };
}

function isSigninRequiredByAuthor(id: string | null, code: string | null): boolean {
	return id === 'fbcc002d-37d9-4944-a6b0-d9e29f2d33ab'
		|| id === '3a8d5f24-9c61-4b7e-8d42-6f1a9c3e5b74'
		|| code === 'CONTENT_RESTRICTED_BY_USER';
}

function isSigninRequiredError(id: string | null, code: string | null): boolean {
	return (id != null && SIGNIN_REQUIRED_ERROR_IDS.has(id))
		|| code === 'CONTENT_RESTRICTED_BY_USER'
		|| code === 'CONTENT_RESTRICTED_BY_SERVER';
}

function isDefinitiveNoteError(err: unknown): boolean {
	if (isMissingApiEndpointError(err)) return false;
	const { id, code, status } = getNoteErrorFields(err);
	if (id != null && (NO_SUCH_NOTE_ERROR_IDS.has(id) || SIGNIN_REQUIRED_ERROR_IDS.has(id))) return true;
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
let cacheBlockedNoteId: string | null = null;

function shouldFetchFallbackClips(appearNote: Misskey.entities.Note): boolean {
	return (appearNote.clippedCount ?? 0) > 0 || new Date(appearNote.createdAt).getTime() < new Date('2023-10-01').getTime();
}

function fetchNote(options?: { bypassIntentCache?: boolean }) {
	const targetId = props.noteId;
	if (cacheBlockedNoteId !== null && cacheBlockedNoteId !== targetId) {
		cacheBlockedNoteId = null;
	}
	const isRetry = Boolean(options?.bypassIntentCache) && note.value != null && note.value.id === targetId;
	if (isRetry && retryingSync.value) return;
	const token = ++fetchNoteToken;
	fetchNotePending = false;
	refetchNoteOnActivate = false;
	if (isRetry) {
		retryingSync.value = true;
		if (detailContextState.value !== 'error') {
			detailContextState.value = 'loading';
		}
	} else {
		showPrev.value = false;
		showNext.value = false;
		clips.value = undefined;
		detailContext.value = null;
		syncError.value = null;
		retryingSync.value = false;
		const previewNote = cacheBlockedNoteId === targetId
			? null
			: (CTX_NOTE && CTX_NOTE.id === targetId
				? CTX_NOTE
				: timelineCachePool.findNoteById(targetId));
		note.value = previewNote;
		detailContextState.value = 'loading';
	}
	error.value = undefined;
	fetchNotePending = true;

	fetchClassicNoteDetailWithIntent(
		{ noteId: targetId },
		options,
	).then(res => {
		if (token !== fetchNoteToken) return;
		if (cacheBlockedNoteId === targetId) {
			cacheBlockedNoteId = null;
		}
		fetchNotePending = false;
		retryingSync.value = false;
		syncError.value = null;
		note.value = res.note;
		clips.value = res.clips ?? undefined;
		const appearNote = getAppearNote(res.note) ?? res.note;
		detailContext.value = {
			appearNoteId: appearNote.id,
			conversation: res.conversation,
			children: res.children,
			childrenPreviews: res.childrenPreviews,
			hasChildrenNoteIds: new Set(res.hasChildrenNoteIds),
		};
		detailContextState.value = 'ready';
	}).catch(err => {
		if (token !== fetchNoteToken) return;
		fetchNotePending = false;
		retryingSync.value = false;
		if (isCallerAbortError(err)) return;
		const { id: errId, code: errCode, status: errStatus } = getNoteErrorFields(err);
		if (isSigninRequiredError(errId, errCode)) {
			pleaseLogin({
				path: '/',
				message: isSigninRequiredByAuthor(errId, errCode) ? i18n.ts.thisContentsAreMarkedAsSigninRequiredByAuthor : i18n.ts.signinOrContinueOnRemote,
				openOnRemote: {
					type: 'lookup',
					url: `https://${host}/notes/${targetId}`,
				},
			});
		}
		if (isDefinitiveNoteError(err)) {
			cacheBlockedNoteId = targetId;
			syncError.value = null;
			note.value = null;
			clips.value = undefined;
			detailContext.value = null;
			detailContextState.value = 'forbidden';
			error.value = err;
			return;
		}
		if (note.value == null) {
			syncError.value = null;
			error.value = err;
			return;
		}
		if (isMissingApiEndpointError(err)) {
			syncError.value = null;
			detailContextState.value = 'fallback';
			const appearNote = getAppearNote(note.value) ?? note.value;
			if (shouldFetchFallbackClips(appearNote)) {
				misskeyApi('notes/clips', {
					noteId: appearNote.id,
				}).then((_clips) => {
					if (token === fetchNoteToken) {
						clips.value = _clips;
					}
				}).catch(() => {
					if (token === fetchNoteToken && clips.value === undefined) {
						clips.value = [];
					}
				});
			}
			return;
		}
		const { httpStatus, errorCode } = extractApiErrorStatusAndCode(err);
		detailContextState.value = 'error';
		syncError.value = classifyApiSyncError(httpStatus ?? errStatus, errorCode ?? errCode);
	});
}

onActivated(() => {
	if (refetchNoteOnActivate) {
		refetchNoteOnActivate = false;
		fetchNote();
	}
});

onDeactivated(() => {
	retryingSync.value = false;
	if (fetchNotePending) {
		fetchNotePending = false;
		refetchNoteOnActivate = true;
	}
	fetchNoteToken++;
});

onBeforeUnmount(() => {
	retryingSync.value = false;
	fetchNotePending = false;
	refetchNoteOnActivate = false;
	fetchNoteToken++;
});

watch(() => props.noteId, () => fetchNote(), {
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
