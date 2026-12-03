/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { UiMode } from '@/ui/ui-modes.js';
import type { PostFormProps } from '@/types/post-form.js';
import type { BasicTimelineType } from '@/timelines.js';

export type PakkiTimelineSrc = BasicTimelineType | `list:${string}`;

export type PakkiViewportMode = 'desktop' | 'compact' | 'mobile';

export type PakkiOverlayState =
	| { kind: 'none' }
	| { kind: 'moreMenu' }
	| { kind: 'timelineFilter' }
	| { kind: 'mobileDrawer' }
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

export type PakkiNavActionId = 'lookup' | 'tools' | 'clearCache' | 'launchPad';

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
	widgets: HTMLDivElement | null;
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
	realtimeMode: boolean;
	animation: boolean;
	viewport: PakkiViewportMode;
	uiMode: UiMode;
	user: PakkiUserSummary | null;
	instanceName: string;
	instanceIconUrl: string;
	maxNoteTextLength: number;
	timelineSrc: PakkiTimelineSrc;
	timelineTabs: PakkiTimelineTab[];
	timelineFilter: PakkiTimelineFilter;
	canFilterReplies: boolean;
	defaultVisibility: PakkiNoteVisibility;
	defaultLocalOnly: boolean;
	navPrimary: PakkiNavItem[];
	navSecondary: PakkiNavItem[];
	hasSecondaryUnread: boolean;
	themePreviewMode: boolean;
	allowSignup: boolean;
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

export type PakkiChannelSummary = {
	id: string;
	name: string;
	color: string;
};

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
	channelId?: string;
	reactionAcceptance?: PakkiReactionAcceptance;
};

export type PakkiTrendItem = {
	tag: string;
	chart: number[];
	usersCount: number;
};

export type PakkiBridgeActions = {
	navigate: (path: string) => void;
	goBack: () => void;
	openCompose: (opts?: PostFormProps) => Promise<void>;
	publishQuickNote: (payload: PakkiQuickNotePayload) => Promise<boolean>;
	uploadFiles: (files: File[]) => Promise<PakkiAttachedFile[]>;
	pickDriveFiles: () => Promise<PakkiAttachedFile[]>;
	toggleFileSensitive: (fileId: string, isSensitive: boolean) => Promise<boolean>;
	editFileCaption: (fileId: string, currentCaption: string | null) => Promise<string | null | undefined>;
	pickEmoji: (anchorEl: HTMLElement | null, onChosen: (emoji: string) => void) => void;
	pickUser: () => Promise<PakkiUserLite | null>;
	loadMyChannels: () => Promise<PakkiChannelSummary[]>;
	switchUi: (target: UiMode) => void;
	toggleDarkMode: () => Promise<void>;
	toggleRealtimeMode: () => void;
	toggleTimelineFilter: (key: keyof PakkiTimelineFilter) => void;
	setTimelineSrc: (src: PakkiTimelineSrc) => void;
	reloadTimeline: () => void;
	openListsMenu: (anchorEl: HTMLElement | null) => Promise<void>;
	openAntennasMenu: (anchorEl: HTMLElement | null) => Promise<void>;
	openChannelsMenu: (anchorEl: HTMLElement | null) => Promise<void>;
	openAccountMenu: (anchorEl: HTMLElement | null) => Promise<void>;
	openInstanceMenu: (anchorEl: HTMLElement | null) => void;
	openLaunchPad: (anchorEl: HTMLElement | null) => Promise<void>;
	openLookup: (query?: string) => Promise<void>;
	openToolsMenu: (anchorEl: HTMLElement | null) => void;
	clearCache: () => Promise<void>;
	openWidgetsDrawer: () => void;
	openSignin: () => Promise<void>;
	openSignup: () => Promise<void>;
	loadTrends: () => Promise<PakkiTrendItem[]>;
};

export type PakkiBridge = {
	subscribe: (listener: () => void) => () => void;
	getSnapshot: () => PakkiSnapshot;
	actions: PakkiBridgeActions;
	dispose: () => void;
};
