/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import type {
	PakkiContrastLevel,
	PakkiFontPreset,
	PakkiNoteVisibility,
	PakkiReactionAcceptance,
	PakkiThemeData,
	PakkiTimelineFilter,
	PakkiTimelineSrc,
} from '@/core/types.js';

export type PakkiStatusBarItem = {
	id: string;
	type: 'ticker' | 'rss' | 'noteCount';
	name: string;
	enabled: boolean;
	url?: string;
	refreshIntervalSec?: number;
	size?: 'small' | 'medium' | 'large';
};

export type PakkiSoundEventKey = 'note' | 'myNote' | 'reply' | 'renote' | 'reaction' | 'chat' | 'notification';
export type PakkiSoundPreset = 'none' | 'chime' | 'pop' | 'bell' | 'blip' | 'soft' | 'ping';

export type PakkiPluginConfigField = {
	type: string;
	label?: string;
	description?: string;
	default?: unknown;
};

export type PakkiPluginEntry = {
	installId: string;
	name: string;
	version: string;
	author: string;
	description?: string;
	permissions?: string[];
	config?: Record<string, PakkiPluginConfigField>;
	configData: Record<string, unknown>;
	active: boolean;
	src: string;
};

export type PakkiPrefMap = {
	accounts: [host: string, user: { id: string; username: string }][];
	pinnedUserLists: Misskey.entities.UserList[];
	pinnedAntennas: Misskey.entities.Antenna[];
	uploadFolder: string | null;
	emojiPalettes: { id: string; name: string; emojis: string[] }[];
	emojiPaletteForReaction: string | null;
	emojiPaletteForMain: string | null;
	syncDeviceDarkMode: boolean;
	defaultNoteVisibility: PakkiNoteVisibility;
	defaultNoteLocalOnly: boolean;
	keepCw: boolean;
	rememberNoteVisibility: boolean;
	pakkiNavPrimaryIds: string[] | null;
	pakkiMobileDrawerIds: string[] | null;
	pakkiFont: PakkiFontPreset;
	pakkiContrast: PakkiContrastLevel;
	nsfw: 'respect' | 'force' | 'ignore';
	animation: boolean;
	animatedMfm: boolean;
	showReactionsCount: boolean;
	imageNewTab: boolean;
	disableShowingAnimatedImages: boolean;
	emojiStyle: 'native' | 'fluentEmoji' | 'twemoji';
	useBlurEffect: boolean;
	useBlurEffectForModal: boolean;
	enableHighQualityImagePlaceholders: boolean;
	showClipButtonInNoteFooter: boolean;
	reactionsDisplaySize: 'small' | 'medium' | 'large';
	limitWidthOfReaction: boolean;
	mediaListWithOneImageAppearance: 'expand' | '16_9' | '1_1' | '2_3';
	showMediaListByGridInWideArea: boolean;
	useGroupedNotifications: boolean;
	enableHorizontalSwipe: boolean;
	enablePullToRefresh: boolean;
	useNativeUiForVideoAudioPlayer: boolean;
	keepOriginalFilename: boolean;
	contextMenu: 'app' | 'appWithShift' | 'native';
	skipNoteRender: boolean;
	showSoftWordMutedWord: boolean;
	makeEveryTextElementsSelectable: boolean;
	showNavbarSubButtons: boolean;
	mutingEmojis: string[];
	defaultLike: string;
	enableTranslateButton: boolean;
	alwaysCollapseRenotes: boolean;
	disableReactionsViewer: boolean;
	emojiAutoSpacing: boolean;
	renderEmojiInPostForm: boolean;
	autoSpacing: boolean;
	defaultFollowWithReplies: boolean;
	'chat.showSenderName': boolean;
	'chat.sendOnEnter': boolean;
	dataSaver: {
		media: boolean;
		avatar: boolean;
		urlPreviewThumbnail: boolean;
		disableUrlPreview: boolean;
		code?: boolean;
	};
	advancedMfm: boolean;
	useStickyIcons: boolean;
	noteClickToOpen: boolean;
	collapseNotesRepliedTo: boolean;
	collapseEverything: boolean;
	collapseRenotes: boolean;
	showDetailTimeWhenHover: boolean;
	loadRawImages: boolean;
	highlightSensitiveMedia: boolean;
	confirmOnReact: boolean;
	showAvailableReactionsFirstInNote: boolean;
	autoplayEmbededPlayerOfUrlPreview: boolean;
	expandUrlPreviewAutomatically: boolean;
	enableInfiniteScroll: boolean;
	pakkiThemes: PakkiThemeData[];
	pakkiLightThemeId: string | null;
	pakkiDarkThemeId: string | null;
	pakkiStatusBars: PakkiStatusBarItem[];
	pakkiSoundEnabled: boolean;
	pakkiSoundMasterVolume: number;
	pakkiSoundEvents: Record<PakkiSoundEventKey, PakkiSoundPreset>;
	pakkiPlugins: PakkiPluginEntry[];
	pakkiFontFamily: 'serif' | 'sans' | 'mono';
	pakkiSerifPreset: 'classic' | 'editorial' | 'system';
};

export type PakkiTimelineState = {
	src: PakkiTimelineSrc;
	userList: Misskey.entities.UserList | null;
	filter: PakkiTimelineFilter;
};

export type PakkiDeviceStoreState = {
	darkMode: boolean;
	tl: PakkiTimelineState;
	visibility: PakkiNoteVisibility;
	localOnly: boolean;
	reactionAcceptance: PakkiReactionAcceptance;
	recentlyUsedEmojis: string[];
	recentlyUsedUsers: string[];
	postFormWithHashtags: boolean;
	postFormHashtags: string;
	keepScreenOn: boolean;
	realtimeMode: boolean;
	showStoragePersistenceSuggestion: boolean;
	enablePreferencesAutoCloudBackup: boolean;
	showPreferencesAutoCloudBackupSuggestion: boolean;
};

export const DEFAULT_PREFS: PakkiPrefMap = {
	accounts: [],
	pinnedUserLists: [],
	pinnedAntennas: [],
	uploadFolder: null,
	emojiPalettes: [],
	emojiPaletteForReaction: null,
	emojiPaletteForMain: null,
	syncDeviceDarkMode: true,
	defaultNoteVisibility: 'public',
	defaultNoteLocalOnly: false,
	keepCw: true,
	rememberNoteVisibility: false,
	pakkiNavPrimaryIds: null,
	pakkiMobileDrawerIds: null,
	pakkiFont: 'serif',
	pakkiContrast: 'medium',
	nsfw: 'respect',
	animation: true,
	animatedMfm: true,
	showReactionsCount: true,
	imageNewTab: false,
	disableShowingAnimatedImages: false,
	emojiStyle: 'twemoji',
	useBlurEffect: true,
	useBlurEffectForModal: true,
	enableHighQualityImagePlaceholders: true,
	showClipButtonInNoteFooter: false,
	reactionsDisplaySize: 'medium',
	limitWidthOfReaction: true,
	mediaListWithOneImageAppearance: 'expand',
	showMediaListByGridInWideArea: false,
	useGroupedNotifications: true,
	enableHorizontalSwipe: true,
	enablePullToRefresh: true,
	useNativeUiForVideoAudioPlayer: false,
	keepOriginalFilename: true,
	contextMenu: 'app',
	skipNoteRender: false,
	showSoftWordMutedWord: false,
	makeEveryTextElementsSelectable: true,
	showNavbarSubButtons: true,
	mutingEmojis: [],
	defaultLike: '❤️',
	enableTranslateButton: false,
	alwaysCollapseRenotes: false,
	disableReactionsViewer: false,
	emojiAutoSpacing: true,
	renderEmojiInPostForm: true,
	autoSpacing: true,
	defaultFollowWithReplies: true,
	'chat.showSenderName': false,
	'chat.sendOnEnter': false,
	dataSaver: {
		media: false,
		avatar: false,
		urlPreviewThumbnail: false,
		disableUrlPreview: false,
		code: false,
	},
	advancedMfm: true,
	useStickyIcons: true,
	noteClickToOpen: true,
	collapseNotesRepliedTo: false,
	collapseEverything: false,
	collapseRenotes: true,
	showDetailTimeWhenHover: true,
	loadRawImages: false,
	highlightSensitiveMedia: false,
	confirmOnReact: false,
	showAvailableReactionsFirstInNote: false,
	autoplayEmbededPlayerOfUrlPreview: false,
	expandUrlPreviewAutomatically: false,
	enableInfiniteScroll: true,
	pakkiThemes: [],
	pakkiLightThemeId: null,
	pakkiDarkThemeId: null,
	pakkiStatusBars: [],
	pakkiSoundEnabled: false,
	pakkiSoundMasterVolume: 0,
	pakkiSoundEvents: {
		note: 'blip',
		myNote: 'pop',
		reply: 'chime',
		renote: 'soft',
		reaction: 'ping',
		chat: 'bell',
		notification: 'chime',
	},
	pakkiPlugins: [],
	pakkiFontFamily: 'serif',
	pakkiSerifPreset: 'classic',
};
