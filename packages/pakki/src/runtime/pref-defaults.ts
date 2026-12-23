/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { DEFAULT_PAKKI_EMOJI_STYLE } from '@/emoji/emoji-styles.js';
import type * as Misskey from 'misskey-js';
import type { PakkiImageFramePresetLike, PakkiWatermarkPresetLike } from '@/drive/drive-types.js';
import type { PakkiEmojiStyle } from '@/emoji/emoji-styles.js';
import type {
	PakkiContrastLevel,
	PakkiFontPreset,
	PakkiNoteVisibility,
	PakkiReactionAcceptance,
	PakkiThemeData,
	PakkiTimelineFilter,
	PakkiTimelineSrc,
} from '@/runtime/types.js';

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
	pinnedChannels: Misskey.entities.Channel[];
	uploadFolder: string | null;
	emojiPalettes: { id: string; name: string; emojis: string[] }[];
	emojiPalette: string[];
	emojiPaletteForReaction: string | null;
	emojiPaletteForMain: string | null;
	emojiPickerWidth: number;
	emojiPickerHeight: number;
	emojiPickerScale: number;
	emojiPickerStyle: 'auto' | 'popup' | 'drawer';
	emojiPickerShowRandom: boolean;
	syncDeviceDarkMode: boolean;
	defaultNoteVisibility: PakkiNoteVisibility;
	defaultNoteLocalOnly: boolean;
	keepCw: boolean;
	rememberNoteVisibility: boolean;
	pakkiNavPrimaryIds: string[] | null;
	pakkiMobileDrawerIds: string[] | null;
	pakkiNavMoreIds: string[] | null;
	pakkiFont: PakkiFontPreset;
	pakkiContrast: PakkiContrastLevel;
	nsfw: 'respect' | 'force' | 'ignore';
	animation: boolean;
	animatedMfm: boolean;
	showReactionsCount: boolean;
	imageNewTab: boolean;
	disableShowingAnimatedImages: boolean;
	emojiStyle: PakkiEmojiStyle;
	useBlurEffectForModal: boolean;
	useBlurEffect: boolean;
	enableHighQualityImagePlaceholders: boolean;
	showClipButtonInNoteFooter: boolean;
	reactionsDisplaySize: 'small' | 'medium' | 'large';
	limitWidthOfReaction: boolean;
	mediaListWithOneImageAppearance: 'expand' | '16_9' | '1_1' | '2_3';
	showMediaListByGridInWideArea: boolean;
	useGroupedNotifications: boolean;
	enablePullToRefresh: boolean;
	enableHorizontalSwipe: boolean;
	pollingInterval: number;
	useNativeUiForVideoAudioPlayer: boolean;
	keepOriginalFilename: boolean;
	defaultImageCompressionLevel: 0 | 1 | 2 | 3;
	defaultVideoCompressionLevel: 0 | 1 | 2 | 3;
	watermarkPresets: PakkiWatermarkPresetLike[];
	defaultWatermarkPresetId: string | null;
	imageFramePresets: PakkiImageFramePresetLike[];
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
	alwaysConfirmFollow: boolean;
	confirmWhenRevealingSensitiveMedia: boolean;
	autoplayEmbededPlayerOfUrlPreview: boolean;
	enableFallbackReactButton: boolean;
	enableUndoClearPostForm: boolean;
	enableQuickAddMfmFunction: boolean;
	useReactionPickerForContextMenu: boolean;
	showNoteActionsOnlyHover: boolean;
	showFixedPostForm: boolean;
	showFixedPostFormInChannel: boolean;
	showTitlebar: boolean;
	showAvatarDecorations: boolean;
	squareAvatars: boolean;
	useSystemFont: boolean;
	fontSize: number;
	instanceTicker: 'none' | 'remote' | 'always';
	numberOfPageCache: number;
	overridedDeviceKind: 'smartphone' | 'tablet' | 'desktop' | null;
	devMode: boolean;
	customCss: string;
	themes: PakkiThemeData[];
	lightTheme: PakkiThemeData | null;
	darkTheme: PakkiThemeData | null;
	menu: string[];
	menuDisplay: string;
	notificationPosition: 'leftTop' | 'leftBottom' | 'rightTop' | 'rightBottom' | 'close';
	serverDisconnectedBehavior: 'ignore' | 'quiet' | 'reload' | 'dialog';
	enableSeasonalScreenEffect: boolean;
	hemisphere: 'N' | 'S';
	plugins: PakkiPluginEntry[];
	'chat.showSenderName': boolean;
	'chat.sendOnEnter': boolean;
	'game.dropAndFusion': { bgmVolume: number; sfxVolume: number };
	'experimental.enableFolderPageView': boolean;
	'experimental.enableHapticFeedback': boolean;
	'experimental.enableWebTranslatorApi': boolean;
	'experimental.stackingRouterView': boolean;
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
	syncDeviceDarkMode: boolean;
	lang: string;
	menuDisplay: string;
	customCss: string;
	safeMode: boolean;
	like: string | null;
	mutedAds: string[];
	additionalUnicodeEmojiIndexes: Record<string, Record<string, string[]>>;
	accountTokens: Record<string, string>;
	accountInfos: Record<string, Misskey.entities.MeDetailed>;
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
	pinnedChannels: [],
	uploadFolder: null,
	emojiPalettes: [],
	emojiPalette: [],
	emojiPaletteForReaction: null,
	emojiPaletteForMain: null,
	emojiPickerWidth: 2,
	emojiPickerHeight: 4,
	emojiPickerScale: 2,
	emojiPickerStyle: 'auto',
	emojiPickerShowRandom: true,
	syncDeviceDarkMode: true,
	defaultNoteVisibility: 'public',
	defaultNoteLocalOnly: false,
	keepCw: true,
	rememberNoteVisibility: false,
	pakkiNavPrimaryIds: null,
	pakkiMobileDrawerIds: null,
	pakkiNavMoreIds: null,
	pakkiFont: 'rcmd',
	pakkiContrast: 'high',
	nsfw: 'respect',
	animation: true,
	animatedMfm: true,
	showReactionsCount: true,
	imageNewTab: false,
	disableShowingAnimatedImages: false,
	emojiStyle: DEFAULT_PAKKI_EMOJI_STYLE,
	useBlurEffectForModal: true,
	useBlurEffect: true,
	enableHighQualityImagePlaceholders: true,
	showClipButtonInNoteFooter: false,
	reactionsDisplaySize: 'medium',
	limitWidthOfReaction: true,
	mediaListWithOneImageAppearance: 'expand',
	showMediaListByGridInWideArea: false,
	useGroupedNotifications: true,
	enablePullToRefresh: true,
	enableHorizontalSwipe: true,
	pollingInterval: 30_000,
	useNativeUiForVideoAudioPlayer: false,
	keepOriginalFilename: true,
	defaultImageCompressionLevel: 0,
	defaultVideoCompressionLevel: 0,
	watermarkPresets: [],
	defaultWatermarkPresetId: null,
	imageFramePresets: [],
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
	alwaysConfirmFollow: true,
	confirmWhenRevealingSensitiveMedia: false,
	autoplayEmbededPlayerOfUrlPreview: true,
	enableFallbackReactButton: true,
	enableUndoClearPostForm: true,
	enableQuickAddMfmFunction: true,
	useReactionPickerForContextMenu: true,
	showNoteActionsOnlyHover: false,
	showFixedPostForm: false,
	showFixedPostFormInChannel: false,
	showTitlebar: false,
	showAvatarDecorations: true,
	squareAvatars: false,
	useSystemFont: false,
	fontSize: 1,
	instanceTicker: 'remote',
	numberOfPageCache: 3,
	overridedDeviceKind: null,
	devMode: false,
	customCss: '',
	themes: [],
	lightTheme: null,
	darkTheme: null,
	menu: ['notifications', 'chat', 'followRequests', 'explore', 'announcements', 'lists', 'antennas', 'clips', 'favorites', 'drive'],
	menuDisplay: 'sideFull',
	notificationPosition: 'rightBottom',
	serverDisconnectedBehavior: 'quiet',
	enableSeasonalScreenEffect: false,
	hemisphere: 'N',
	plugins: [],
	'chat.showSenderName': false,
	'chat.sendOnEnter': false,
	'game.dropAndFusion': { bgmVolume: 0.5, sfxVolume: 0.5 },
	'experimental.enableFolderPageView': false,
	'experimental.enableHapticFeedback': true,
	'experimental.enableWebTranslatorApi': false,
	'experimental.stackingRouterView': false,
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
