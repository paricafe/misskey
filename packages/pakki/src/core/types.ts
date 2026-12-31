/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { PakkiHaptic } from './pakki-haptics.js';
import type { ActiveEventTabConfig } from '@@/js/events/event-tab.js';
import type * as Misskey from 'misskey-js';

export type UiMode = 'default' | 'deck' | 'pakki';

export type BasicTimelineType = 'home' | 'local' | 'social' | 'global';

export type PakkiTimelineSrc = BasicTimelineType | 'event' | `list:${string}` | `antenna:${string}` | `channel:${string}`;

export type PakkiViewportMode = 'desktop' | 'compact' | 'mobile';

export type PakkiFontPreset = 'serif' | 'sans' | 'system' | 'rcmd';

export type PakkiContrastLevel = 'high' | 'medium' | 'low';

export type PakkiOverlayState =
	| { kind: 'none' }
	| { kind: 'timelineFilter' }
	| { kind: 'timelineCustomize' }
	| { kind: 'drawer' }
	| { kind: 'commandPalette'; origin?: HTMLElement };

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
	svgPath?: string;
	hideLabel?: boolean;
	nonSortable?: boolean;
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
	children?: readonly PakkiNavItem[];
};

export type PakkiCommandItem = {
	id: string;
	label: string;
	subtitle?: string;
	icon: string;
	keywords: string[];
	group: 'navigation' | 'action' | 'ui';
	to?: string;
	run: () => void;
};

export type PakkiGlobalEventMap = {
	reloadTimeline: 'reconnect' | undefined;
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
	hasUnreadDirectMessages?: boolean;
	hasUnreadAnnouncement?: boolean;
	noteEachClipsLimit?: number;
	pinnedPageId?: string | null;
};

export type PakkiSnapshot = {
	fullPath: string;
	isTimelineRoute: boolean;
	pageNeedWideArea: boolean;
	darkMode: boolean;
	animation: boolean;
	useStaticAvatars?: boolean;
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
	activeEventTab?: ActiveEventTabConfig | null;
	pinnedListIds: string[];
	pinnedAntennaIds: string[];
	pinnedAntennas?: readonly PakkiTimelineSourceItem[];
	pinnedChannelIds?: string[];
	pinnedChannels?: readonly PakkiTimelineSourceItem[];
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
	aiscriptVersion?: string;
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
	expiresAt: number | null;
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
		expiresAt?: number;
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
	channels?: PakkiTimelineSourceItem[];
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

export type PakkiPostFormChannel = {
	id: string;
	name: string;
	color: string;
	isSensitive: boolean;
	allowRenoteToExternal: boolean;
	broadcastToPublicTimeline?: boolean;
	federationEnabled?: boolean;
	isMuting?: boolean;
	userId: string | null;
};

export type PakkiPostFormAccount = Misskey.entities.UserDetailed & {
	token?: string;
};

export type PakkiComposeDraft = {
	text: string;
	cw: string | null;
	useCw: boolean;
	visibility: PakkiNoteVisibility;
	localOnly: boolean;
	files: Misskey.entities.DriveFile[];
	poll: PakkiPollDraft | null;
	visibleUsers: Misskey.entities.UserLite[];
	quoteId: string | null;
	reactionAcceptance: PakkiReactionAcceptance;
	scheduledAt: number | null;
	hashtags: string;
	withHashtags: boolean;
	replyTargetNote: Misskey.entities.Note | null;
	renoteTargetNote: Misskey.entities.Note | null;
	targetChannel: PakkiPostFormChannel | null;
	serverDraftId: string | null;
	postAccount: PakkiPostFormAccount | null;
};

export type PakkiTextSelection = { start: number; end: number };

export type PakkiPostFormOptions = {
	composeButton?: HTMLButtonElement;
	quickCompose?: {
		anchor: HTMLElement;
		draft: PakkiComposeDraft;
		selection: PakkiTextSelection;
		onReturn: (draft: PakkiComposeDraft, selection: PakkiTextSelection) => void;
		onPosted: () => void;
	};
	reply?: Misskey.entities.Note | null;
	renote?: Misskey.entities.Note | null;
	channel?: PakkiPostFormChannel | null;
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

export type PakkiNavigationOptions = {
	mode?: PakkiNavigationMode;
	restoreTimeline?: boolean;
};

export type PakkiAsUiPostFormProps = {
	text: string;
	cw?: string;
	visibility?: PakkiNoteVisibility;
	localOnly?: boolean;
};

export type PakkiAsUiComponentBase = {
	id: string;
	hidden?: boolean;
};

export type PakkiAsUiRoot = PakkiAsUiComponentBase & {
	type: 'root';
	children?: PakkiAsUiComponent[];
};

export type PakkiAsUiContainer = PakkiAsUiComponentBase & {
	type: 'container';
	children?: PakkiAsUiComponent[];
	align?: 'left' | 'center' | 'right';
	bgColor?: string;
	fgColor?: string;
	font?: 'serif' | 'sans-serif' | 'monospace';
	borderWidth?: number;
	borderColor?: string;
	borderStyle?: 'solid' | 'dashed' | 'dotted' | 'double' | 'groove' | 'ridge' | 'inset' | 'outset' | 'none' | 'hidden';
	borderRadius?: number;
	padding?: number;
	rounded?: boolean;
	hidden?: boolean;
};

export type PakkiAsUiText = PakkiAsUiComponentBase & {
	type: 'text';
	text?: string;
	size?: number;
	bold?: boolean;
	color?: string;
	font?: 'serif' | 'sans-serif' | 'monospace';
};

export type PakkiAsUiMfm = PakkiAsUiComponentBase & {
	type: 'mfm';
	text?: string;
	size?: number;
	bold?: boolean;
	color?: string;
	font?: 'serif' | 'sans-serif' | 'monospace';
	onClickEv?: (id: string) => void;
};

export type PakkiAsUiButton = PakkiAsUiComponentBase & {
	type: 'button';
	text?: string;
	primary?: boolean;
	rounded?: boolean;
	disabled?: boolean;
	onClick?: () => Promise<void>;
};

export type PakkiAsUiButtons = PakkiAsUiComponentBase & {
	type: 'buttons';
	buttons?: Omit<PakkiAsUiButton, 'id' | 'type'>[];
};

export type PakkiAsUiSwitch = PakkiAsUiComponentBase & {
	type: 'switch';
	onChange?: (v: boolean) => Promise<void>;
	default?: boolean;
	label?: string;
	caption?: string;
};

export type PakkiAsUiTextarea = PakkiAsUiComponentBase & {
	type: 'textarea';
	onInput?: (v: string) => Promise<void>;
	default?: string;
	label?: string;
	caption?: string;
};

export type PakkiAsUiTextInput = PakkiAsUiComponentBase & {
	type: 'textInput';
	onInput?: (v: string) => Promise<void>;
	default?: string;
	label?: string;
	caption?: string;
};

export type PakkiAsUiNumberInput = PakkiAsUiComponentBase & {
	type: 'numberInput';
	onInput?: (v: number) => Promise<void>;
	default?: number;
	label?: string;
	caption?: string;
};

export type PakkiAsUiSelect = PakkiAsUiComponentBase & {
	type: 'select';
	items?: {
		text: string;
		value: string;
	}[];
	onChange?: (v: string) => Promise<void>;
	default?: string;
	label?: string;
	caption?: string;
};

export type PakkiAsUiFolder = PakkiAsUiComponentBase & {
	type: 'folder';
	title?: string;
	opened?: boolean;
	children?: PakkiAsUiComponent[];
};

export type PakkiAsUiPostFormButton = PakkiAsUiComponentBase & {
	type: 'postFormButton';
	text?: string;
	primary?: boolean;
	rounded?: boolean;
	form?: PakkiAsUiPostFormProps;
};

export type PakkiAsUiPostForm = PakkiAsUiComponentBase & {
	type: 'postForm';
	form?: PakkiAsUiPostFormProps;
};

export type PakkiAsUiComponent =
	| PakkiAsUiRoot
	| PakkiAsUiContainer
	| PakkiAsUiText
	| PakkiAsUiMfm
	| PakkiAsUiButton
	| PakkiAsUiButtons
	| PakkiAsUiSwitch
	| PakkiAsUiTextarea
	| PakkiAsUiTextInput
	| PakkiAsUiNumberInput
	| PakkiAsUiSelect
	| PakkiAsUiFolder
	| PakkiAsUiPostFormButton
	| PakkiAsUiPostForm;

export type PakkiAiScriptPlaySession = {
	start: (script: string, opts: { flashId: string; flashUrl: string }) => Promise<void>;
	abort: () => void;
	getSnapshot: () => { root: PakkiAsUiRoot | null; version: number };
	subscribe: (listener: () => void) => () => void;
};

export type PakkiScratchpadLog = {
	id: string;
	text: string;
	type: 'print' | 'end' | 'error';
};

export type PakkiScratchpadInspectorItem = {
	id: string;
	type: string;
	shown: boolean;
	propsJson: string;
};

export type PakkiScratchpadSession = {
	abort: () => void;
	getSnapshot: () => {
		root: PakkiAsUiRoot | null;
		version: number;
		logs: readonly PakkiScratchpadLog[];
		inspectorItems: readonly PakkiScratchpadInspectorItem[];
	};
	subscribe: (listener: () => void) => () => void;
};

export type PakkiThemeJson = {
	id: string;
	name: string;
	author: string;
	desc?: string;
	base?: 'light' | 'dark';
	kind?: 'light' | 'dark';
	props: Record<string, string>;
	[k: string]: unknown;
};

export type PakkiThemeHostBridge = {
	createInitialTheme: (author: string) => PakkiThemeJson;
	getBaseThemeProps: (base: 'light' | 'dark') => Record<string, string>;
	colorsEqual: (a: string, b: string) => boolean;
	stringifyThemeCode: (theme: PakkiThemeJson) => string;
	parseThemeCodeLoose: (code: string) => PakkiThemeJson;
	previewTheme: (theme: PakkiThemeJson) => void;
	clearPreview: () => void;
	parsePluginMeta: (code: string) => Promise<{
		name: string;
		version: string;
		author: string;
		description?: string;
		permissions?: string[];
	}>;
	installPluginCode: (code: string, meta?: unknown) => Promise<void>;
	unisonReload: () => void;
};

export type PakkiBubbleGameMode = 'normal' | 'square' | 'yen' | 'sweets' | 'space';

export type PakkiBubbleGameMonoMeta = {
	id: string;
	level: number;
	sizeX: number;
	sizeY: number;
	imgUrl: string;
};

export type PakkiBubbleGameStockItem = {
	id: string;
	mono: PakkiBubbleGameMonoMeta;
};

export type PakkiBubbleGameState = {
	loaded: boolean;
	readyGo: 'ready' | 'go' | null;
	score: number;
	combo: number;
	comboPrev: number;
	maxCombo: number;
	currentPick: PakkiBubbleGameStockItem | null;
	stock: readonly PakkiBubbleGameStockItem[];
	holdingStock: PakkiBubbleGameStockItem | null;
	dropReady: boolean;
	isGameOver: boolean;
	replaying: boolean;
	replayPlaybackRate: 1 | 4 | 16;
	currentFrame: number;
	endedAtFrame: number;
	highScore: number | null;
	yenTotal: number | null;
	bgmVolume: number;
	sfxVolume: number;
	recipe: readonly PakkiBubbleGameMonoMeta[];
	gameWidth: number;
	gameHeight: number;
	playAreaMargin: number;
};

export type PakkiBubbleGameFactory = (opts: {
	gameMode: PakkiBubbleGameMode;
	mute: boolean;
	onFusionEffect?: (fx: { domX: number; domY: number; value: string }) => void;
}) => PakkiBubbleGameController;

export type PakkiBubbleGameController = {
	mount: (canvas: HTMLCanvasElement, container: HTMLElement) => Promise<void>;
	dispose: () => void;
	subscribe: (listener: () => void) => () => void;
	getState: () => PakkiBubbleGameState;
	setDropperNormalizedX: (normX: number) => void;
	dropAtClientX: (clientX: number) => void;
	hold: () => void;
	surrender: () => void;
	restart: () => void;
	startReplay: () => void;
	endReplay: () => void;
	setReplayPlaybackRate: (rate: 1 | 4 | 16) => void;
	setBgmVolume: (v: number, persist?: boolean) => void;
	setSfxVolume: (v: number, persist?: boolean) => void;
	setMute: (muted: boolean) => void;
	exportReplayJson: () => string;
	captureShareFile: () => Promise<Misskey.entities.DriveFile | null>;
};

export type PakkiReversiMapPreset = {
	name: string;
	data: string[];
};

export type PakkiReversiEngineState = {
	board: readonly (boolean | null)[];
	map: readonly ('empty' | 'null')[];
	mapWidth: number;
	mapHeight: number;
	turn: boolean | null;
	isEnded: boolean;
	winner: boolean | null;
	blackCount: number;
	whiteCount: number;
	prevPos: number | null;
};

export type PakkiReversiEngineHandle = {
	getState: () => PakkiReversiEngineState;
	posToXy: (pos: number) => [number, number];
	canPut: (color: boolean, pos: number) => boolean;
	putStone: (pos: number) => void;
	calcCrc32: () => number;
	serializeLogs: (logs: unknown[]) => unknown[];
	deserializeLogs: (logs: unknown[]) => unknown[];
	restoreFromLogs: (logs: unknown[]) => void;
};

export type PakkiGamesHostBridge = {
	playAudioUrl: (url: string, opts?: { volume?: number; pan?: number; playbackRate?: number }) => Promise<void>;
	loadBubbleGameFactory: () => Promise<PakkiBubbleGameFactory>;
	getReversiPresets: () => Promise<{
		maps: Record<string, PakkiReversiMapPreset>;
		maxWidth: number;
		maxHeight: number;
	}>;
	isValidReversiMap: (map: string[]) => Promise<boolean>;
	createReversiEngine: (opts: {
		map: string[];
		isLlotheo: boolean;
		canPutEverywhere: boolean;
		loopedBoard: boolean;
		logs: unknown[];
	}) => Promise<PakkiReversiEngineHandle>;
	generateId: () => string;
};

export type PakkiBridgeActions = {
	navigate: (path: string, options?: PakkiNavigationOptions) => void;
	goBack: () => void;
	openCompose: (opts?: PakkiPostFormOptions) => Promise<void>;
	publishQuickNote: (payload: PakkiQuickNotePayload) => Promise<boolean>;
	uploadFiles: (files: File[]) => Promise<Misskey.entities.DriveFile[]>;
	pickDriveFiles: () => Promise<Misskey.entities.DriveFile[]>;
	toggleFileSensitive: (fileId: string, isSensitive: boolean) => Promise<boolean>;
	editFileCaption: (fileId: string, currentCaption: string | null) => Promise<string | null | undefined>;
	pickEmoji: (anchorEl: HTMLElement | null, onChosen: (emoji: string) => void) => void;
	pickVisibility?: (
		anchorEl: HTMLElement | null,
		current: { visibility: Misskey.entities.Note['visibility']; localOnly: boolean },
		onChange: (next: { visibility: Misskey.entities.Note['visibility']; localOnly: boolean }) => void,
	) => void;
	pickUser: () => Promise<Misskey.entities.UserLite | null>;
	switchUi: (target: UiMode) => void;
	toggleDarkMode: (origin?: HTMLElement) => Promise<void>;
	setPakkiContrast: (level: PakkiContrastLevel) => void;
	toggleTimelineFilter: (key: keyof PakkiTimelineFilter) => void;
	setTimelineSrc: (src: PakkiTimelineSrc) => void;
	setTimelineTabOrder?: (keys: PakkiTimelineSrc[]) => void;
	reloadTimeline: () => void;
	loadTimelineSources: () => Promise<PakkiTimelineSources>;
	togglePinnedList: (listId: string) => Promise<void>;
	togglePinnedAntenna: (antennaId: string) => Promise<void>;
	togglePinnedChannel?: (channelId: string) => Promise<void>;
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
	loadTrends: (options?: { background?: boolean; signal?: AbortSignal }) => Promise<PakkiTrendItem[]>;
	reorderNavPrimary: (sourceId: string, targetId: string, position: 'before' | 'after') => void;
	addNavPrimaryItem: (itemId: string, targetId?: string | null, position?: 'before' | 'after') => void;
	removeNavPrimaryItem: (itemId: string, targetId?: string | null, position?: 'before' | 'after') => void;
	reorderDrawerNav: (sourceId: string, targetId: string, position: 'before' | 'after') => void;
	moveNavToMore?: (itemId: string, targetId?: string | null, position?: 'before' | 'after', fromPrimary?: boolean) => void;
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
	markChatMessagesReadLocally?: (scope?: 'chat' | 'direct' | 'all') => void;
	openAbuseReport?: (user: Misskey.entities.UserLite, initialComment?: string) => Promise<void>;
	openEmbedCode?: (entity: 'notes' | 'tags' | 'user-timeline' | 'clips', id: string) => Promise<void>;
	openPleaseLogin?: (opts?: {
		path?: string;
		message?: string;
		signal?: AbortSignal;
		openOnRemote?:
			| { type: 'lookup'; url: string }
			| { type: 'web'; path: string }
			| { type: 'share'; params: Record<string, string> };
	}) => Promise<boolean>;
	openPostWithHashtag?: (tag: string) => Promise<void>;
	pickUserWithOptions?: (opts?: { includeSelf?: boolean; localOnly?: boolean }) => Promise<PakkiUserLite | null>;
	getServerContextNote?: (noteId: string) => Misskey.entities.Note | null;
	getServerContextUser?: (username: string, host: string | null) => Misskey.entities.UserDetailed | null;
	openUserMenu?: (
		anchorEl: HTMLElement | null,
		user: Misskey.entities.UserDetailed,
		onMutated?: (patch: Partial<Misskey.entities.UserDetailed>) => void,
		headerAction?: 'editProfile' | 'chat',
	) => Promise<void>;
	triggerConfetti?: (options?: { duration?: number }) => void;
	claimAchievement?: (name: string) => void | Promise<void>;
	runPageViewInterruptors?: (page: Misskey.entities.Page) => Promise<Misskey.entities.Page>;
	openPageWindow?: (path: string) => void;
	createAiScriptPlaySession?: (opts?: { onError?: (title: string, text: string) => void }) => PakkiAiScriptPlaySession;
	runScratchpadSession?: (code: string, opts?: { onHelloWorld?: () => void }) => PakkiScratchpadSession;
	theme?: PakkiThemeHostBridge;
	games?: PakkiGamesHostBridge;
	triggerHaptic?: (kind: PakkiHaptic) => void;
	invalidateCache?: (name: 'userLists' | 'clips' | 'antennas' | 'favoritedClips' | 'followedChannels' | 'roles') => void;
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
	getStaticImageUrl?: (url: string) => string;
};

export type PakkiBridge = {
	subscribe: (listener: () => void) => () => void;
	getSnapshot: () => PakkiSnapshot;
	actions: PakkiBridgeActions;
	dispose: () => void;
};
