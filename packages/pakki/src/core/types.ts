/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';

export type UiMode = 'default' | 'deck' | 'pakki' | 'pakki-standalone';

export type BasicTimelineType = 'home' | 'local' | 'social' | 'global';

export type PakkiTimelineSrc = BasicTimelineType | `list:${string}` | `antenna:${string}`;

export type PakkiViewportMode = 'desktop' | 'compact' | 'mobile';

export type PakkiFontPreset = 'serif' | 'sans' | 'system';

export type PakkiContrastLevel = 'high' | 'medium' | 'low';

export type PakkiOverlayState =
	| { kind: 'none' }
	| { kind: 'timelineFilter' }
	| { kind: 'timelineCustomize' }
	| { kind: 'drawer' }
	| { kind: 'commandPalette' };

export type PakkiNoteVisibility = 'public' | 'home' | 'followers' | 'specified';

export type PakkiTimelineFilter = {
	withRenotes: boolean;
	withReplies: boolean;
	withSensitive: boolean;
	onlyFiles: boolean;
};

export type PakkiTimelineTab = {
	key: PakkiTimelineSrc;
	label: string;
	icon: string;
};

export type PakkiNavActionId = 'clearCache';

export type PakkiNavGroup = 'feeds' | 'personal' | 'more';

export type PakkiNavItem = {
	id: string;
	label: string;
	icon: string;
	to?: string;
	actionId?: PakkiNavActionId;
	indicated?: boolean;
	badge?: string;
	exact?: boolean;
	group?: PakkiNavGroup;
};

export type PakkiCommandItem = {
	id: string;
	label: string;
	subtitle?: string;
	icon: string;
	keywords: string[];
	group: 'navigation' | 'action' | 'ui';
	run: () => void;
};

export type PakkiSlotTargets = {
	page: HTMLDivElement | null;
	banners: HTMLDivElement | null;
};

export type PakkiGlobalEventMap = {
	reloadTimeline: undefined;
	notePosted: Misskey.entities.Note;
	noteUpdated: Misskey.entities.Note;
	noteDeleted: string;
	noteUnrenoted: { noteId: string; userId: string };
	noteRemovedFromAntenna: { antennaId: string; noteId: string };
};

export type PakkiPageMetadataInput = {
	title?: string;
	subtitle?: string;
	icon?: string | null;
	needWideArea?: boolean;
};

export type PakkiUserSummary = {
	id?: string;
	username: string;
	name: string | null;
	avatarUrl: string;
	followingCount: number;
	followersCount: number;
	isAdmin?: boolean;
	isModerator?: boolean;
	canManageCustomEmojis?: boolean;
	canManageAvatarDecorations?: boolean;
	chatAvailable: boolean;
	chatAvailability?: 'available' | 'readonly' | 'unavailable';
	hasUnreadNotification: boolean;
	unreadNotificationsCount: number;
	hasUnreadChatMessages: boolean;
	hasUnreadAnnouncement?: boolean;
	noteEachClipsLimit?: number;
};

export type PakkiSnapshot = {
	fullPath: string;
	isTimelineRoute: boolean;
	pageNeedWideArea: boolean;
	darkMode: boolean;
	animation: boolean;
	viewport: PakkiViewportMode;
	uiMode: UiMode;
	user: PakkiUserSummary | null;
	instanceName: string;
	instanceIconUrl: string;
	localHost?: string;
	federation?: 'all' | 'specified' | 'none';
	noteSearchableScope?: 'local' | 'global';
	notesSearchAvailable?: boolean;
	usersSearchAvailable?: boolean;
	infoImageUrl?: string | null;
	notFoundImageUrl?: string | null;
	serverErrorImageUrl?: string | null;
	ltlAvailable?: boolean;
	gtlAvailable?: boolean;
	maxNoteTextLength: number;
	timelineSrc: PakkiTimelineSrc;
	timelineTabs: PakkiTimelineTab[];
	pinnedListIds: string[];
	pinnedAntennaIds: string[];
	pinnedAntennas?: readonly PakkiTimelineSourceItem[];
	timelineFilter: PakkiTimelineFilter;
	canFilterReplies: boolean;
	defaultVisibility: PakkiNoteVisibility;
	defaultLocalOnly: boolean;
	realtimeMode?: boolean;
	pollingInterval?: number;
	enablePullToRefresh?: boolean;
	enableInfiniteScroll?: boolean;
	enableHorizontalSwipe?: boolean;
	useGroupedNotifications?: boolean;
	useStickyIcons?: boolean;
	chatSendOnEnter?: boolean;
	chatShowSenderName?: boolean;
	navPrimary: PakkiNavItem[];
	navSecondary: PakkiNavItem[];
	navMobileDrawer: PakkiNavItem[];
	hasSecondaryUnread: boolean;
	themePreviewMode: boolean;
	allowSignup: boolean;
	pakkiFont: PakkiFontPreset;
	pakkiContrast: PakkiContrastLevel;
	alwaysConfirmFollow?: boolean;
	defaultFollowWithReplies?: boolean;
	devMode?: boolean;
	instanceVersion?: string;
	requireSetup?: boolean;
	entrancePageStyle?: 'classic' | 'simple';
	showActivitiesForVisitor?: boolean;
	showTimelineForVisitor?: boolean;
	instanceDescription?: string | null;
	instanceBackgroundImageUrl?: string | null;
	instanceBannerUrl?: string | null;
	approvalRequiredForSignup?: boolean;
	emailRequiredForSignup?: boolean;
	enableEmail?: boolean;
	serverRules?: readonly string[];
	tosUrl?: string | null;
	privacyPolicyUrl?: string | null;
	providesTarball?: boolean;
	maintainerEmail?: string | null;
	customEmojisCount?: number;
	captcha?: PakkiCaptchaConfig;
};

export type PakkiCaptchaConfig = {
	enableHcaptcha?: boolean;
	hcaptchaSiteKey?: string | null;
	enableMcaptcha?: boolean;
	mcaptchaSiteKey?: string | null;
	mcaptchaInstanceUrl?: string | null;
	enableRecaptcha?: boolean;
	recaptchaSiteKey?: string | null;
	enableTurnstile?: boolean;
	turnstileSiteKey?: string | null;
	enableTestcaptcha?: boolean;
};

export type PakkiAttachedFile = {
	id: string;
	name: string;
	type: string;
	url: string;
	thumbnailUrl: string | null;
	isSensitive: boolean;
	comment: string | null;
};

export type PakkiPollDraft = {
	choices: string[];
	multiple: boolean;
	expiredAfter: number | null;
};

export type PakkiReactionAcceptance =
	| null
	| 'likeOnly'
	| 'likeOnlyForRemote'
	| 'nonSensitiveOnly'
	| 'nonSensitiveOnlyForLocalLikeOnlyForRemote';

export type PakkiUserLite = {
	id: string;
	username: string;
	host: string | null;
	name: string | null;
	avatarUrl: string;
};

export type PakkiQuickNotePayload = {
	text: string;
	cw: string | null;
	visibility: PakkiNoteVisibility;
	localOnly: boolean;
	fileIds?: string[];
	poll?: {
		choices: string[];
		multiple: boolean;
		expiredAfter?: number;
	};
	visibleUserIds?: string[];
	reactionAcceptance?: PakkiReactionAcceptance;
};

export type PakkiTrendItem = {
	tag: string;
	chart: number[];
	usersCount: number;
};

export type PakkiTimelineSourceItem = {
	id: string;
	name: string;
};

export type PakkiTimelineSources = {
	lists: PakkiTimelineSourceItem[];
	antennas: PakkiTimelineSourceItem[];
};

export type PakkiStoredAccount = {
	id: string;
	host: string;
	username: string;
	name: string | null;
	avatarUrl: string | null;
	isCurrent: boolean;
	needsSignin: boolean;
};

export type PakkiPostFormOptions = {
	reply?: Misskey.entities.Note | null;
	renote?: Misskey.entities.Note | null;
	channel?: {
		id: string;
		name: string;
		color: string;
		isSensitive: boolean;
		allowRenoteToExternal: boolean;
		userId: string | null;
	} | null;
	mention?: Misskey.entities.User;
	specified?: Misskey.entities.UserLite;
	initialText?: string;
	initialCw?: string;
	initialVisibility?: PakkiNoteVisibility;
	initialFiles?: Misskey.entities.DriveFile[];
	initialLocalOnly?: boolean;
	initialVisibleUsers?: Misskey.entities.UserLite[];
	initialNote?: Misskey.entities.Note;
	instant?: boolean;
	updateMode?: boolean;
};

export type PakkiNavigationMode = 'peer' | 'push' | 'replace';

export type PakkiBridgeActions = {
	navigate: (path: string, options?: { mode?: PakkiNavigationMode }) => void;
	goBack: () => void;
	openCompose: (opts?: PakkiPostFormOptions) => Promise<void>;
	publishQuickNote: (payload: PakkiQuickNotePayload) => Promise<boolean>;
	uploadFiles: (files: File[]) => Promise<PakkiAttachedFile[]>;
	pickDriveFiles: () => Promise<PakkiAttachedFile[]>;
	toggleFileSensitive: (fileId: string, isSensitive: boolean) => Promise<boolean>;
	editFileCaption: (fileId: string, currentCaption: string | null) => Promise<string | null | undefined>;
	pickEmoji: (anchorEl: HTMLElement | null, onChosen: (emoji: string) => void) => void;
	pickVisibility?: (
		anchorEl: HTMLElement | null,
		current: { visibility: Misskey.entities.Note['visibility']; localOnly: boolean },
		onChange: (next: { visibility: Misskey.entities.Note['visibility']; localOnly: boolean }) => void,
	) => void;
	pickUser: () => Promise<PakkiUserLite | null>;
	switchUi: (target: UiMode) => void;
	toggleDarkMode: () => Promise<void>;
	setPakkiContrast: (level: PakkiContrastLevel) => void;
	toggleTimelineFilter: (key: keyof PakkiTimelineFilter) => void;
	setTimelineSrc: (src: PakkiTimelineSrc) => void;
	reloadTimeline: () => void;
	loadTimelineSources: () => Promise<PakkiTimelineSources>;
	togglePinnedList: (listId: string) => Promise<void>;
	togglePinnedAntenna: (antennaId: string) => Promise<void>;
	openListsMenu: (anchorEl: HTMLElement | null) => Promise<void>;
	openAntennasMenu: (anchorEl: HTMLElement | null) => Promise<void>;
	loadStoredAccounts: () => Promise<PakkiStoredAccount[]>;
	switchStoredAccount: (accountHost: string, id: string, needsSignin?: boolean, username?: string) => Promise<void>;
	addExistingAccount: () => Promise<void>;
	createAdditionalAccount: () => Promise<void>;
	openInstanceMenu: (anchorEl: HTMLElement | null) => void;
	clearCache: () => Promise<void>;
	openSignin: () => Promise<void>;
	openSignup: () => Promise<void>;
	loadTrends: () => Promise<PakkiTrendItem[]>;
	reorderNavPrimary: (sourceId: string, targetId: string, position: 'before' | 'after') => void;
	addNavPrimaryItem: (itemId: string, targetId?: string | null, position?: 'before' | 'after') => void;
	removeNavPrimaryItem: (itemId: string, targetId?: string | null, position?: 'before' | 'after') => void;
	reorderDrawerNav: (sourceId: string, targetId: string, position: 'before' | 'after') => void;
	setPageMetadata?: (metadata: PakkiPageMetadataInput | null) => void;
	subscribeGlobalEvent?: <K extends keyof PakkiGlobalEventMap>(
		event: K,
		listener: (payload: PakkiGlobalEventMap[K]) => void,
	) => () => void;
	emitGlobalEvent?: <K extends keyof PakkiGlobalEventMap>(
		event: K,
		payload?: PakkiGlobalEventMap[K],
	) => void;
	playSfx?: (sfx: 'note' | 'noteMy' | 'chatMessage' | 'reaction') => void;
	refreshCurrentAccount?: () => Promise<void>;
	markAnnouncementReadLocally?: (announcementId: string) => void;
	markChatMessagesReadLocally?: () => void;
	openAbuseReport?: (user: Misskey.entities.UserLite, initialComment?: string) => Promise<void>;
	openEmbedCode?: (entity: 'notes' | 'tags' | 'user-timeline' | 'clips', id: string) => Promise<void>;
	openPleaseLogin?: (opts?: {
		path?: string;
		message?: string;
		openOnRemote?: { type: 'lookup'; url: string } | { type: 'web'; path: string };
	}) => Promise<boolean>;
	openPostWithHashtag?: (tag: string) => Promise<void>;
	pickUserWithOptions?: (opts?: { includeSelf?: boolean; localOnly?: boolean }) => Promise<PakkiUserLite | null>;
	getServerContextNote?: (noteId: string) => Misskey.entities.Note | null;
	getServerContextUser?: (username: string, host: string | null) => Misskey.entities.UserDetailed | null;
	openUserMenu?: (
		anchorEl: HTMLElement | null,
		user: Misskey.entities.UserDetailed,
		onMutated?: (patch: Partial<Misskey.entities.UserDetailed>) => void,
	) => Promise<void>;
	triggerConfetti?: (options?: { duration?: number }) => void;
	claimAchievement?: (name: string) => void;
	triggerHaptic?: () => void;
	invalidateCache?: (name: 'userLists' | 'clips' | 'antennas' | 'favoritedClips' | 'favoritedChannels' | 'roles') => void;
	getServerContextClip?: (clipId: string) => Misskey.entities.Clip | null;
	loginWithToken?: (token: string, redirect?: string) => Promise<void>;
	refreshInstanceMeta?: (force?: boolean) => Promise<Misskey.entities.MetaDetailed>;
	loadAuthAccounts?: () => Promise<Array<{
		id: string;
		host: string;
		username: string;
		user?: Misskey.entities.MeDetailed | null;
		token: string | null;
	}>>;
	addAccountWithSignin?: () => Promise<{ id: string; token: string } | null>;
	addAccountWithSignup?: () => Promise<{ id: string; token: string } | null>;
	openSigninWithDone?: (
		onDone: (res: Misskey.entities.SigninFlowResponse & { finished: true }) => void | Promise<void>,
	) => Promise<void>;
	createMcaptchaReceiver?: (opts: {
		siteKey: string;
		instanceUrl: string;
		onToken: (token: string) => void;
	}) => Promise<{ destroy: () => void }>;
	showSuspendedDialog?: () => Promise<void>;
	displayUnicodeHost?: (asciiHost: string) => string;
};

export type PakkiBridge = {
	subscribe: (listener: () => void) => () => void;
	getSnapshot: () => PakkiSnapshot;
	actions: PakkiBridgeActions;
	dispose: () => void;
};
