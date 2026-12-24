<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader v-model:tab="tab" :tabs="headerTabs" :actions="headerActions" :swipable="true">
	<div v-if="user">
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
	<MkError v-else-if="error" @retry="fetchUser()"/>
	<div v-else-if="previewUser && tab === 'home'" class="_spacer" style="--MI_SPACER-w: 1100px;">
		<div class="_gaps">
			<div class="_panel" style="position: relative; overflow: clip;">
				<div style="position: relative; height: 220px; background: #4c5e6d; overflow: clip;">
					<div style="position: absolute; bottom: 0; left: 0; width: 100%; height: 78px; background: linear-gradient(transparent, rgba(0, 0, 0, 0.7));"></div>
					<div style="position: absolute; bottom: 0; left: 0; width: 100%; padding: 0 0 8px 154px; box-sizing: border-box; color: #fff;">
						<MkUserName :user="previewUser" :nowrap="true" style="display: block; font-weight: bold; font-size: 1.8em; line-height: 32px;"/>
						<div style="opacity: 0.85;">
							<span style="font-weight: bold; margin-right: 12px;"><MkAcct :user="previewUser" :detail="true"/></span>
							<span v-if="previewUser.isBot"><i class="ti ti-robot"></i></span>
						</div>
					</div>
				</div>
				<MkAvatar :user="previewUser" indicator style="display: block; position: absolute; top: 140px; left: 16px; width: 120px; height: 120px;"/>
				<div style="min-height: 52px;"></div>
			</div>
			<MkLoading/>
		</div>
	</div>
	<MkLoading v-else/>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { defineAsyncComponent, computed, watch, ref, shallowRef, toRaw, onActivated, onDeactivated, onBeforeUnmount } from 'vue';
import * as Misskey from 'misskey-js';
import { acct as getAcct } from '@@/js/user.js';
import { host as localHost } from '@@/js/config.js';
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
	getCachedUserLite,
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

const user = ref<null | Misskey.entities.UserDetailed>(CTX_USER);
const previewUser = ref<null | Misskey.entities.UserLite>(null);
const initialOverviewSeed = shallowRef<{
	userId: string;
	notes: Misskey.entities.Note[] | null;
	mediaNotes: Misskey.entities.Note[] | null;
} | null>(null);
const error = ref<any>(null);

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

const NO_SUCH_USER_ERROR_ID = '4362f8dc-731f-4ad8-a694-be5a88922a24';

function getApiErrorFields(err: unknown): { id: string | null; code: string | null; kind: string | null; status: number | null } {
	if (!err || typeof err !== 'object') return { id: null, code: null, kind: null, status: null };
	const candidate = err as {
		id?: unknown;
		code?: unknown;
		kind?: unknown;
		status?: unknown;
		statusCode?: unknown;
		httpStatusCode?: unknown;
		info?: { id?: unknown; code?: unknown; kind?: unknown; httpStatusCode?: unknown };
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
	const kind = typeof candidate.kind === 'string'
		? candidate.kind
		: typeof candidate.info?.kind === 'string'
			? candidate.info.kind
			: null;
	const rawStatus = candidate.httpStatusCode ?? candidate.statusCode ?? candidate.status ?? candidate.info?.httpStatusCode;
	const status = typeof rawStatus === 'number' ? rawStatus : null;
	return { id, code, kind, status };
}

function isNoSuchUserError(err: unknown): boolean {
	const { id, code, status } = getApiErrorFields(err);
	return code === 'NO_SUCH_USER' || id === NO_SUCH_USER_ERROR_ID || status === 404;
}

function isDefinitiveUserError(err: unknown): boolean {
	if (isNoSuchUserError(err)) return true;
	const { code, kind, status } = getApiErrorFields(err);
	if (kind === 'permission' || status === 401 || status === 403) return true;
	return code === 'ACCESS_DENIED'
		|| code === 'PERMISSION_DENIED'
		|| code === 'AUTHENTICATION_FAILED'
		|| code === 'CREDENTIAL_REQUIRED'
		|| code === 'USER_SUSPENDED'
		|| code === 'YOUR_ACCOUNT_SUSPENDED'
		|| code === 'YOUR_ACCOUNT_DELETED';
}

function stripAccountToken<T extends object>(value: T): Omit<T, 'token'> {
	const copy = { ...toRaw(value) } as Record<string, unknown>;
	delete copy.token;
	return copy as Omit<T, 'token'>;
}

function fetchUser(options?: { background?: boolean }): void {
	const background = Boolean(options?.background);
	const token = ++fetchUserToken;
	fetchUserPending = false;
	refetchUserOnActivate = false;
	const { username, host } = Misskey.acct.parse(props.acct);
	const isLocal = host == null || host.toLowerCase() === localHost.toLowerCase();
	const normalizedHost = isLocal ? null : host;

	if (!background && CTX_USER && CTX_USER.username === username && CTX_USER.host === normalizedHost) {
		user.value = CTX_USER;
		previewUser.value = null;
		initialOverviewSeed.value = null;
		return;
	}

	if (!background) {
		const selfMatch: Misskey.entities.UserDetailed | null = isLocal && $i && $i.username.toLowerCase() === username.toLowerCase()
			? stripAccountToken($i)
			: null;
		const cached = getCachedUserDetailed(username, normalizedHost) ?? selfMatch;
		user.value = cached;
		previewUser.value = cached ? null : (getCachedUserLite(username, normalizedHost) ?? null);
		initialOverviewSeed.value = null;
		error.value = null;
	}

	const wantHomeFeeds = tab.value === 'home';
	const needSeedFeeds = !background && user.value == null && wantHomeFeeds;
	const wantDesktopFiles = needSeedFeeds && typeof window !== 'undefined' && window.innerWidth >= 1000;
	if (wantHomeFeeds && !background) {
		void loadHome().catch(() => {});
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
	}).then(res => {
		if (token !== fetchUserToken) return;
		setCachedUserDetailed(res.user);
		if (res.notes.length > 0) ingestClassicUsersFromPayload(res.notes);
		if (res.mediaNotes && res.mediaNotes.length > 0) ingestClassicUsersFromPayload(res.mediaNotes);
		fetchUserPending = false;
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
		previewUser.value = null;
		user.value = res.user;
	}).catch(async err => {
		if (token !== fetchUserToken) return;
		if (isLocal && username.toLowerCase().startsWith('ch_') && isNoSuchUserError(err)) {
			const channel = await misskeyApi('channels/show', { handle: username }).catch(() => null);
			if (token !== fetchUserToken) return;
			if (channel != null) {
				fetchUserPending = false;
				router.replace('/channels/:channelId', { params: { channelId: channel.id } });
				return;
			}
		}
		fetchUserPending = false;
		if (isDefinitiveUserError(err)) {
			deleteCachedUserDetailed(username, normalizedHost);
			user.value = null;
			previewUser.value = null;
			initialOverviewSeed.value = null;
			error.value = err;
			return;
		}
		if (user.value == null) {
			previewUser.value = null;
			error.value = err;
		}
	});
}

onActivated(() => {
	const returningFromCache = wasDeactivated;
	wasDeactivated = false;
	if (refetchUserOnActivate) {
		refetchUserOnActivate = false;
		fetchUser({ background: user.value != null });
	} else if (returningFromCache) {
		fetchUser({ background: user.value != null });
	}
});

onDeactivated(() => {
	wasDeactivated = true;
	if (fetchUserPending) {
		fetchUserPending = false;
		refetchUserOnActivate = true;
	}
	fetchUserToken++;
});

onBeforeUnmount(() => {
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
	try {
		const refreshed = await misskeyApi('users/show', { username, host: normalizedHost });
		if (token !== fetchUserToken) return;
		fetchUserPending = false;
		setCachedUserDetailed(refreshed);
		error.value = null;
		user.value = refreshed;
	} catch (err) {
		if (token !== fetchUserToken) return;
		fetchUserPending = false;
		if (isDefinitiveUserError(err)) {
			deleteCachedUserDetailed(username, normalizedHost);
			user.value = null;
			error.value = err;
		} else if (user.value == null) {
			error.value = err;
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
}] : previewUser.value ? [{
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
