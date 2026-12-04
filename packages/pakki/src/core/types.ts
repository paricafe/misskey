/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';

export type UiMode = 'default' | 'deck' | 'pakki' | 'pakki-standalone' | 'universal' | 'zen' | 'visitor';

export type BasicTimelineType = 'home' | 'local' | 'social' | 'global';

export type PakkiTimelineSrc = BasicTimelineType | `list:${string}` | `antenna:${string}`;

export type PakkiViewportMode = 'desktop' | 'compact' | 'mobile';

export type PakkiFontPreset = 'serif' | 'sans' | 'system';

export type PakkiContrastLevel = 'high' | 'medium' | 'low';

export type PakkiNoteVisibility = 'public' | 'home' | 'followers' | 'specified';

export type PakkiOverlayState =
	| { kind: 'none' }
	| { kind: 'timelineFilter' }
	| { kind: 'timelineCustomize' }
	| { kind: 'drawer' }
	| { kind: 'commandPalette' };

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

export type PakkiUserSummary = {
	username: string;
	name: string | null;
	avatarUrl: string;
	followingCount: number;
	followersCount: number;
	chatAvailable: boolean;
	hasUnreadNotification: boolean;
	unreadNotificationsCount: number;
	hasUnreadChatMessages: boolean;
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
	maxNoteTextLength: number;
	timelineSrc: PakkiTimelineSrc;
	timelineTabs: PakkiTimelineTab[];
	pinnedListIds: string[];
	pinnedAntennaIds: string[];
	timelineFilter: PakkiTimelineFilter;
	canFilterReplies: boolean;
	defaultVisibility: PakkiNoteVisibility;
	defaultLocalOnly: boolean;
	navPrimary: PakkiNavItem[];
	navSecondary: PakkiNavItem[];
	navMobileDrawer: PakkiNavItem[];
	hasSecondaryUnread: boolean;
	themePreviewMode: boolean;
	allowSignup: boolean;
	pakkiFont: PakkiFontPreset;
	pakkiContrast: PakkiContrastLevel;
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

export type PakkiNavigationMode = 'peer' | 'push' | 'replace';

export type PakkiPostChannelRef = {
	id: string;
	name?: string;
	color?: string | null;
	isSensitive?: boolean;
	allowRenoteToExternal?: boolean;
	userId?: string | null;
};

export type PostFormProps = {
	reply?: Misskey.entities.Note;
	renote?: Misskey.entities.Note;
	channel?: Misskey.entities.Channel | PakkiPostChannelRef | null;
	mentionUsers?: Misskey.entities.User[];
	specified?: Misskey.entities.User;
	initialText?: string;
	initialCw?: string;
	initialVisibility?: PakkiNoteVisibility;
	initialLocalOnly?: boolean;
	initialFiles?: Misskey.entities.DriveFile[];
	initialVisibleUsers?: Misskey.entities.User[];
	instant?: boolean;
};

export type PakkiThemeData = {
	id: string;
	name: string;
	author: string;
	desc?: string;
	base?: 'dark' | 'light';
	kind?: 'dark' | 'light';
	props: Record<string, string>;
	codeHighlighter?: {
		base: string;
		overrides?: Record<string, unknown>;
	};
};

export type PakkiCompiledTheme = Record<string, string>;

export type PakkiBridgeActions = {
	navigate: (path: string, options?: { mode?: PakkiNavigationMode }) => void;
	goBack: () => void;
	openCompose: (opts?: PostFormProps) => Promise<void>;
	publishQuickNote: (payload: PakkiQuickNotePayload) => Promise<boolean>;
	uploadFiles: (files: File[]) => Promise<PakkiAttachedFile[]>;
	pickDriveFiles: () => Promise<PakkiAttachedFile[]>;
	toggleFileSensitive: (fileId: string, isSensitive: boolean) => Promise<boolean>;
	editFileCaption: (fileId: string, currentCaption: string | null) => Promise<string | null | undefined>;
	pickEmoji: (anchorEl: HTMLElement | null, onChosen: (emoji: string) => void) => void;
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
	removeNavPrimaryItem: (itemId: string) => void;
	reorderMobileDrawerNav: (sourceId: string, targetId: string, position: 'before' | 'after') => void;
};

export type PakkiBridge = {
	subscribe: (listener: () => void) => () => void;
	getSnapshot: () => PakkiSnapshot;
	actions: PakkiBridgeActions;
	dispose: () => void;
};
