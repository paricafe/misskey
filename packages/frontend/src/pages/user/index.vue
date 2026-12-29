<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader v-model:tab="tab" :tabs="headerTabs" :actions="headerActions" :swipable="true">
	<div v-if="user">
		<div v-if="syncError" class="_spacer" style="--MI_SPACER-w: 1100px; padding-bottom: 0;">
			<MkSyncErrorBanner
				:kind="syncError"
				:retrying="retryingSync"
				@retry="fetchUser({ background: true, bypassIntentCache: true })"
			/>
		</div>
		<XHome
			v-if="tab === 'home'"
			:user="user"
			:refreshUser="refreshUser"
			:initialSeed="initialOverviewSeed"
			:onConsumeNotesSeed="consumeOverviewNotesSeed"
			:onConsumeMediaNotesSeed="consumeOverviewMediaNotesSeed"
			@showMoreFiles="() => { tab = 'files'; }"
		/>
		<XNotes v-else-if="tab === 'notes'" :user="user"/>
		<XFiles v-else-if="tab === 'files'" :user="user"/>
		<XActivity v-else-if="tab === 'activity'" :user="user"/>
		<XAchievements v-else-if="tab === 'achievements'" :user="user"/>
		<XReactions v-else-if="tab === 'reactions'" :user="user"/>
		<XClips v-else-if="tab === 'clips'" :user="user"/>
		<XLists v-else-if="tab === 'lists'" :user="user"/>
		<XPages v-else-if="tab === 'pages'" :user="user"/>
		<XFlashs v-else-if="tab === 'flashs'" :user="user"/>
		<XGallery v-else-if="tab === 'gallery'" :user="user"/>
		<XRaw v-else-if="tab === 'raw'" :user="user"/>
	</div>
	<MkError v-else-if="error" @retry="fetchUser({ bypassIntentCache: true })"/>
	<MkLoading v-else/>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { defineAsyncComponent, computed, isShallow, watch, ref, shallowReactive, shallowRef, toRaw, onActivated, onDeactivated, onBeforeUnmount } from 'vue';
import * as Misskey from 'misskey-js';
import { acct as getAcct } from '@@/js/user.js';
import { host as localHost } from '@@/js/config.js';
import {
	classifyApiSyncError,
	extractApiErrorStatusAndCode,
	isCallerAbortError,
	isMissingApiEndpointError,
} from '@@/js/network.js';
import type { ApiSyncErrorKind } from '@@/js/network.js';
import MkSyncErrorBanner from '@/components/MkSyncErrorBanner.vue';
import { misskeyApi } from '@/utility/misskey-api.js';
import { fetchClassicUserDetailWithIntent } from '@/utility/route-warmup.js';
import { useRouter } from '@/router.js';
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { serverContext, assertServerContext } from '@/server-context.js';
import {
	deleteCachedUserDetailed,
	getCachedUserDetailed,
	ingestClassicUsersFromPayload,
	setCachedUserDetailed,
} from '@/cache.js';

const loadHome = () => import('./home.vue');
const loadHomeTimeline = () => import('./index.timeline.vue');
const loadHomeFiles = () => import('./index.files.vue');
const loadHomeActivity = () => import('./index.activity.vue');

const XHome = defineAsyncComponent(loadHome);
const XNotes = defineAsyncComponent(() => import('./notes.vue'));
const XFiles = defineAsyncComponent(() => import('./files.vue'));
const XActivity = defineAsyncComponent(() => import('./activity.vue'));
const XAchievements = defineAsyncComponent(() => import('./achievements.vue'));
const XReactions = defineAsyncComponent(() => import('./reactions.vue'));
const XClips = defineAsyncComponent(() => import('./clips.vue'));
const XLists = defineAsyncComponent(() => import('./lists.vue'));
const XPages = defineAsyncComponent(() => import('./pages.vue'));
const XFlashs = defineAsyncComponent(() => import('./flashs.vue'));
const XGallery = defineAsyncComponent(() => import('./gallery.vue'));
const XRaw = defineAsyncComponent(() => import('./raw.vue'));

const CTX_USER = !$i && assertServerContext(serverContext, 'user') ? serverContext.user : null;

const props = withDefaults(defineProps<{
	acct: string;
	page?: string;
}>(), {
	page: 'home',
});

const router = useRouter();
const tab = ref(props.page);

function toShallowReactiveUser(target: Misskey.entities.UserDetailed | null): Misskey.entities.UserDetailed | null {
	if (target == null) return null;
	return isShallow(target) ? target : shallowReactive({ ...toRaw(target) });
}

const user = shallowRef<null | Misskey.entities.UserDetailed>(toShallowReactiveUser(CTX_USER));
const initialOverviewSeed = shallowRef<{
	userId: string;
	notes: Misskey.entities.Note[] | null;
	mediaNotes: Misskey.entities.Note[] | null;
} | null>(null);
const error = ref<any>(null);
const syncError = ref<ApiSyncErrorKind | null>(null);
const retryingSync = ref(false);

function consumeOverviewNotesSeed(userId: string): Misskey.entities.Note[] | null {
	const seed = initialOverviewSeed.value;
	if (!seed || seed.userId !== userId || seed.notes == null) return null;
	const notes = seed.notes;
	initialOverviewSeed.value = seed.mediaNotes != null ? { ...seed, notes: null } : null;
	return notes;
}

function consumeOverviewMediaNotesSeed(userId: string): Misskey.entities.Note[] | null {
	const seed = initialOverviewSeed.value;
	if (!seed || seed.userId !== userId || seed.mediaNotes == null) return null;
	const mediaNotes = seed.mediaNotes;
	initialOverviewSeed.value = seed.notes != null ? { ...seed, mediaNotes: null } : null;
	return mediaNotes;
}

let fetchUserToken = 0;
let fetchUserPending = false;
let refetchUserOnActivate = false;
let wasDeactivated = false;
let cacheBlockedUserKey: string | null = null;

const NO_SUCH_USER_ERROR_ID = '4362f8dc-731f-4ad8-a694-be5a88922a24';

function getApiErrorFields(err: unknown): { id: string | null; code: string | null; kind: string | null; status: number | null } {
	if (!err || typeof err !== 'object') return { id: null, code: null, kind: null, status: null };
	const candidate = err as {
		id?: unknown;
		kind?: unknown;
		info?: { id?: unknown; kind?: unknown };
	};
	const id = typeof candidate.id === 'string'
		? candidate.id
		: typeof candidate.info?.id === 'string'
			? candidate.info.id
			: null;
	const kind = typeof candidate.kind === 'string'
		? candidate.kind
		: typeof candidate.info?.kind === 'string'
			? candidate.info.kind
			: null;
	const { httpStatus, errorCode } = extractApiErrorStatusAndCode(err);
	return { id, code: errorCode, kind, status: httpStatus };
}

function isNoSuchUserError(err: unknown): boolean {
	if (isMissingApiEndpointError(err)) return false;
	const { id, code, status } = getApiErrorFields(err);
	return code === 'NO_SUCH_USER' || id === NO_SUCH_USER_ERROR_ID || status === 404;
}

function isDefinitiveUserError(err: unknown): boolean {
	if (isMissingApiEndpointError(err)) return false;
	if (isNoSuchUserError(err)) return true;
	const { code, kind, status } = getApiErrorFields(err);
	if (kind === 'permission' || status === 401 || status === 403) return true;
	return code === 'ACCESS_DENIED'
		|| code === 'PERMISSION_DENIED'
		|| code === 'AUTHENTICATION_FAILED'
		|| code === 'CREDENTIAL_REQUIRED'
		|| code === 'USER_SUSPENDED'
		|| code === 'YOUR_ACCOUNT_SUSPENDED'
		|| code === 'YOUR_ACCOUNT_DELETED'
		|| code === 'USER_IS_DELETED';
}

function stripAccountToken<T extends object>(value: T): Omit<T, 'token'> {
	const copy = { ...toRaw(value) } as Record<string, unknown>;
	delete copy.token;
	return copy as Omit<T, 'token'>;
}

function fetchUser(options?: { background?: boolean; bypassIntentCache?: boolean }): void {
	const background = Boolean(options?.background);
	if (background && options?.bypassIntentCache && retryingSync.value) return;
	const token = ++fetchUserToken;
	fetchUserPending = false;
	refetchUserOnActivate = false;
	const { username, host } = Misskey.acct.parse(props.acct);
	const isLocal = host == null || host.toLowerCase() === localHost.toLowerCase();
	const normalizedHost = isLocal ? null : host;
	const userCacheKey = `${username.toLowerCase()}@${(normalizedHost ?? '').toLowerCase()}`;
	if (cacheBlockedUserKey !== null && cacheBlockedUserKey !== userCacheKey) {
		cacheBlockedUserKey = null;
	}
	const isCacheBlocked = cacheBlockedUserKey === userCacheKey;

	if (!background && !isCacheBlocked && CTX_USER && CTX_USER.username === username && CTX_USER.host === normalizedHost) {
		user.value = toShallowReactiveUser(CTX_USER);
		initialOverviewSeed.value = null;
		syncError.value = null;
		retryingSync.value = false;
		return;
	}

	if (!background) {
		const selfMatch: Misskey.entities.UserDetailed | null = !isCacheBlocked && isLocal && $i && $i.username.toLowerCase() === username.toLowerCase()
			? stripAccountToken($i)
			: null;
		const cached = isCacheBlocked ? null : (getCachedUserDetailed(username, normalizedHost) ?? selfMatch);
		user.value = toShallowReactiveUser(cached);
		initialOverviewSeed.value = null;
		error.value = null;
		syncError.value = null;
		retryingSync.value = false;
	} else if (options?.bypassIntentCache && user.value != null) {
		retryingSync.value = true;
	}

	const wantHomeFeeds = tab.value === 'home';
	const needSeedFeeds = !background && user.value == null && wantHomeFeeds;
	const wantDesktopFiles = needSeedFeeds && typeof window !== 'undefined' && window.innerWidth >= 1000;
	let homeChunkPromise: Promise<unknown> = Promise.resolve();
	if (wantHomeFeeds && !background) {
		homeChunkPromise = loadHome().catch(() => {});
		void loadHomeTimeline().catch(() => {});
		void loadHomeFiles().catch(() => {});
		void loadHomeActivity().catch(() => {});
	}

	fetchUserPending = true;
	fetchClassicUserDetailWithIntent({
		username,
		host: normalizedHost,
		notesLimit: needSeedFeeds ? 10 : 0,
		filesLimit: wantDesktopFiles ? 10 : 0,
	}, {
		bypassIntentCache: options?.bypassIntentCache,
	}).then(async res => {
		if (needSeedFeeds) {
			await homeChunkPromise;
		}
		if (token !== fetchUserToken) return;
		if (cacheBlockedUserKey === userCacheKey) {
			cacheBlockedUserKey = null;
		}
		setCachedUserDetailed(res.user);
		if (res.notes.length > 0) ingestClassicUsersFromPayload(res.notes);
		if (res.mediaNotes && res.mediaNotes.length > 0) ingestClassicUsersFromPayload(res.mediaNotes);
		fetchUserPending = false;
		retryingSync.value = false;
		syncError.value = null;
		error.value = null;
		if (needSeedFeeds && tab.value === 'home') {
			initialOverviewSeed.value = {
				userId: res.user.id,
				notes: res.notes,
				mediaNotes: res.mediaNotes,
			};
		} else {
			initialOverviewSeed.value = null;
		}
		user.value = toShallowReactiveUser(res.user);
	}).catch(async err => {
		if (token !== fetchUserToken) return;
		retryingSync.value = false;
		if (isCallerAbortError(err)) {
			fetchUserPending = false;
			return;
		}
		if (isLocal && username.toLowerCase().startsWith('ch_') && isNoSuchUserError(err)) {
			const channel = await misskeyApi('channels/show', { handle: username }).catch(() => null);
			if (token !== fetchUserToken) return;
			if (channel != null) {
				fetchUserPending = false;
				syncError.value = null;
				router.replace('/channels/:channelId', { params: { channelId: channel.id } });
				return;
			}
		}
		fetchUserPending = false;
		if (isDefinitiveUserError(err)) {
			cacheBlockedUserKey = userCacheKey;
			deleteCachedUserDetailed(username, normalizedHost);
			syncError.value = null;
			user.value = null;
			initialOverviewSeed.value = null;
			error.value = err;
			return;
		}
		if (user.value == null) {
			syncError.value = null;
			error.value = err;
			return;
		}
		const { status, code } = getApiErrorFields(err);
		syncError.value = classifyApiSyncError(status, code);
	});
}

onActivated(() => {
	const returningFromCache = wasDeactivated;
	wasDeactivated = false;
	if (refetchUserOnActivate) {
		refetchUserOnActivate = false;
		fetchUser({ background: user.value != null });
	} else if (returningFromCache && syncError.value == null) {
		fetchUser({ background: user.value != null });
	}
});

onDeactivated(() => {
	wasDeactivated = true;
	retryingSync.value = false;
	if (fetchUserPending) {
		fetchUserPending = false;
		refetchUserOnActivate = true;
	}
	fetchUserToken++;
});

onBeforeUnmount(() => {
	retryingSync.value = false;
	fetchUserPending = false;
	refetchUserOnActivate = false;
	fetchUserToken++;
});

watch(tab, (nextTab) => {
	if (nextTab !== 'home') {
		initialOverviewSeed.value = null;
	}
});

watch(() => props.acct, () => {
	fetchUser();
}, {
	immediate: true,
});

async function refreshUser(): Promise<void> {
	if (props.acct == null) return;
	const token = ++fetchUserToken;
	fetchUserPending = true;
	initialOverviewSeed.value = null;

	const { username, host } = Misskey.acct.parse(props.acct);
	const isLocal = host == null || host.toLowerCase() === localHost.toLowerCase();
	const normalizedHost = isLocal ? null : host;
	const userCacheKey = `${username.toLowerCase()}@${(normalizedHost ?? '').toLowerCase()}`;
	try {
		const refreshed = await misskeyApi('users/show', { username, host: normalizedHost });
		if (token !== fetchUserToken) return;
		if (cacheBlockedUserKey === userCacheKey) {
			cacheBlockedUserKey = null;
		}
		fetchUserPending = false;
		setCachedUserDetailed(refreshed);
		syncError.value = null;
		error.value = null;
		user.value = toShallowReactiveUser(refreshed);
	} catch (err) {
		if (token !== fetchUserToken) return;
		fetchUserPending = false;
		if (isDefinitiveUserError(err)) {
			cacheBlockedUserKey = userCacheKey;
			deleteCachedUserDetailed(username, normalizedHost);
			syncError.value = null;
			user.value = null;
			error.value = err;
		} else if (user.value == null) {
			syncError.value = null;
			error.value = err;
		} else if (!isCallerAbortError(err)) {
			const { status, code } = getApiErrorFields(err);
			syncError.value = classifyApiSyncError(status, code);
		}
		throw err;
	}
}

const headerActions = computed(() => []);

const headerTabs = computed(() => user.value ? [{
	key: 'home',
	title: i18n.ts.overview,
	icon: 'ti ti-home',
}, {
	key: 'notes',
	title: i18n.ts.notes,
	icon: 'ti ti-pencil',
}, {
	key: 'files',
	title: i18n.ts.files,
	icon: 'ti ti-photo',
}, {
	key: 'activity',
	title: i18n.ts.activity,
	icon: 'ti ti-chart-line',
}, ...(user.value.host == null ? [{
	key: 'achievements',
	title: i18n.ts.achievements,
	icon: 'ti ti-medal',
}] : []), ...($i && ($i.id === user.value.id || $i.isAdmin || $i.isModerator)) || user.value.publicReactions ? [{
	key: 'reactions',
	title: i18n.ts.reaction,
	icon: 'ti ti-mood-happy',
}] : [], {
	key: 'clips',
	title: i18n.ts.clips,
	icon: 'ti ti-paperclip',
}, {
	key: 'lists',
	title: i18n.ts.lists,
	icon: 'ti ti-list',
}, {
	key: 'pages',
	title: i18n.ts.pages,
	icon: 'ti ti-news',
}, {
	key: 'flashs',
	title: 'Play',
	icon: 'ti ti-player-play',
}, {
	key: 'gallery',
	title: i18n.ts.gallery,
	icon: 'ti ti-icons',
}, {
	key: 'raw',
	title: 'Raw',
	icon: 'ti ti-code',
}] : []);

definePage(() => ({
	title: i18n.ts.user,
	icon: 'ti ti-user',
	...user.value ? {
		title: user.value.name ? `${user.value.name} (@${user.value.username})` : `@${user.value.username}`,
		subtitle: `@${getAcct(user.value)}`,
		userName: user.value,
		avatar: user.value,
		path: `/@${user.value.username}`,
		share: {
			title: user.value.name,
		},
	} : {},
}));
</script>
