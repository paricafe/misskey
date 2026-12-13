/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @vitest-environment happy-dom

import { StrictMode, act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetPakkiApiRuntime, setPakkiApiRuntime } from '../src/core/api-client.js';
import { PakkiHostProvider } from '../src/core/host-context.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import { PakkiOverlayHost, clearPakkiOverlaysForTest } from '../src/overlays/PakkiOverlayHost.js';
import {
	PakkiBubbleGamePage,
	PakkiClickerPage,
	PakkiGamesIndexPage,
	PakkiReversiGamePage,
	PakkiReversiIndexPage,
} from '../src/pages/games/index.js';
import { h } from '../src/shell/h.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type {
	PakkiBridge,
	PakkiBubbleGameController,
	PakkiBubbleGameFactory,
	PakkiBubbleGameState,
	PakkiGamesHostBridge,
	PakkiReversiEngineHandle,
	PakkiSnapshot,
} from '../src/core/types.js';
import type { PakkiApiRuntime, PakkiChannelConnection } from '../src/core/api-client.js';
import type * as Misskey from 'misskey-js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function flushMicrotasks(rounds = 5): Promise<void> {
	for (let i = 0; i < rounds; i++) {
		await act(async () => {
			await Promise.resolve();
		});
	}
}

function makeSnapshot(signedIn = true): PakkiSnapshot {
	return {
		fullPath: '/games',
		isTimelineRoute: false,
		pageNeedWideArea: false,
		darkMode: false,
		animation: false,
		viewport: 'desktop',
		uiMode: 'pakki',
		user: signedIn
			? {
				id: 'u1',
				username: 'alice',
				name: 'Alice',
				avatarUrl: 'https://example.com/a.png',
				followingCount: 1,
				followersCount: 2,
				chatAvailable: true,
				hasUnreadNotification: false,
				unreadNotificationsCount: 0,
				hasUnreadChatMessages: false,
			}
			: null,
		instanceName: 'Misskey',
		instanceIconUrl: '/favicon.ico',
		maxNoteTextLength: 3000,
		timelineSrc: 'local',
		timelineTabs: [],
		pinnedListIds: [],
		pinnedAntennaIds: [],
		timelineFilter: { withRenotes: true, withReplies: true, withSensitive: true, onlyFiles: false },
		canFilterReplies: false,
		defaultVisibility: 'public',
		defaultLocalOnly: false,
		navPrimary: [],
		navSecondary: [],
		navMobileDrawer: [],
		hasSecondaryUnread: false,
		themePreviewMode: false,
		allowSignup: true,
		pakkiFont: 'sans',
		pakkiContrast: 'medium',
	};
}

function createMockGamesBridge(overrides: Partial<PakkiGamesHostBridge> = {}): PakkiGamesHostBridge {
	const defaultBubbleState: PakkiBubbleGameState = {
		loaded: true,
		readyGo: null,
		score: 120,
		combo: 1,
		comboPrev: 0,
		maxCombo: 2,
		currentPick: null,
		stock: [],
		holdingStock: null,
		dropReady: true,
		isGameOver: false,
		replaying: false,
		replayPlaybackRate: 1,
		currentFrame: 0,
		endedAtFrame: 100,
		highScore: 300,
		yenTotal: null,
		bgmVolume: 0.5,
		sfxVolume: 0.5,
		recipe: [],
		gameWidth: 480,
		gameHeight: 640,
		playAreaMargin: 20,
	};
	const bubbleController: PakkiBubbleGameController = {
		mount: vi.fn(async () => {}),
		dispose: vi.fn(),
		subscribe: () => () => {},
		getState: () => defaultBubbleState,
		setDropperNormalizedX: vi.fn(),
		dropAtClientX: vi.fn(),
		hold: vi.fn(),
		surrender: vi.fn(),
		restart: vi.fn(),
		startReplay: vi.fn(),
		endReplay: vi.fn(),
		setReplayPlaybackRate: vi.fn(),
		setBgmVolume: vi.fn(),
		setSfxVolume: vi.fn(),
		setMute: vi.fn(),
		exportReplayJson: () => '[]',
		captureShareFile: async () => null,
	};
	const reversiEngine: PakkiReversiEngineHandle = {
		getState: () => ({
			board: [
				null, null, null, null,
				null, false, true, null,
				null, true, false, null,
				null, null, null, null,
			],
			map: Array.from({ length: 16 }, () => 'empty' as const),
			mapWidth: 4,
			mapHeight: 4,
			turn: true,
			isEnded: false,
			winner: null,
			blackCount: 2,
			whiteCount: 2,
			prevPos: null,
		}),
		posToXy: (pos) => [pos % 4, Math.floor(pos / 4)],
		canPut: (_color, pos) => pos === 4,
		putStone: vi.fn(),
		calcCrc32: () => 0,
		serializeLogs: (logs) => logs,
		deserializeLogs: (logs) => logs,
		restoreFromLogs: vi.fn(),
	};
	return {
		playAudioUrl: vi.fn(async () => {}),
		loadBubbleGameFactory: vi.fn(async () => () => bubbleController),
		getReversiPresets: vi.fn(async () => ({
			maps: { standard: { name: 'Standard', data: ['    ', '    ', '    ', '    '] } },
			maxWidth: 16,
			maxHeight: 16,
		})),
		isValidReversiMap: vi.fn(async () => true),
		createReversiEngine: vi.fn(async () => reversiEngine),
		generateId: () => 'op-1',
		...overrides,
	};
}

function createBridge(
	overrides: Partial<PakkiBridge['actions']> = {},
	signedIn = true,
): PakkiBridge {
	const snap = makeSnapshot(signedIn);
	return {
		subscribe: () => () => {},
		getSnapshot: () => snap,
		actions: {
			navigate: vi.fn(),
			goBack: vi.fn(),
			openCompose: vi.fn(async () => {}),
			publishQuickNote: vi.fn(async () => true),
			uploadFiles: vi.fn(async () => []),
			pickDriveFiles: vi.fn(async () => []),
			toggleFileSensitive: vi.fn(async () => true),
			editFileCaption: vi.fn(async () => null),
			pickEmoji: vi.fn(),
			pickUser: vi.fn(async () => null),
			switchUi: vi.fn(),
			toggleDarkMode: vi.fn(async () => {}),
			setPakkiContrast: vi.fn(),
			toggleTimelineFilter: vi.fn(),
			setTimelineSrc: vi.fn(),
			reloadTimeline: vi.fn(),
			loadTimelineSources: vi.fn(async () => ({ lists: [], antennas: [] })),
			togglePinnedList: vi.fn(async () => {}),
			togglePinnedAntenna: vi.fn(async () => {}),
			openListsMenu: vi.fn(async () => {}),
			openAntennasMenu: vi.fn(async () => {}),
			loadStoredAccounts: vi.fn(async () => []),
			switchStoredAccount: vi.fn(async () => {}),
			addExistingAccount: vi.fn(async () => {}),
			createAdditionalAccount: vi.fn(async () => {}),
			openInstanceMenu: vi.fn(),
			clearCache: vi.fn(async () => {}),
			openSignin: vi.fn(async () => {}),
			openSignup: vi.fn(async () => {}),
			loadTrends: vi.fn(async () => []),
			reorderNavPrimary: vi.fn(),
			addNavPrimaryItem: vi.fn(),
			removeNavPrimaryItem: vi.fn(),
			reorderDrawerNav: vi.fn(),
			games: createMockGamesBridge(),
			...overrides,
		},
		dispose: vi.fn(),
	};
}

function createChannelSpy() {
	const send = vi.fn();
	const dispose = vi.fn();
	const listeners = new Map<string, Set<(payload: unknown) => void>>();
	const conn: PakkiChannelConnection = {
		on: (ev, cb) => {
			let set = listeners.get(ev);
			if (!set) {
				set = new Set();
				listeners.set(ev, set);
			}
			set.add(cb);
		},
		off: (ev, cb) => {
			listeners.get(ev)?.delete(cb);
		},
		send,
		dispose,
	};
	return { conn, send, dispose, listeners };
}

function createTestApiRuntime(
	req: (ep: string, params: Record<string, unknown>) => Promise<unknown>,
	connectChannel: PakkiApiRuntime['connectChannel'] = () => createChannelSpy().conn,
): PakkiApiRuntime {
	return {
		request: (ep, params = {}) => req(ep, params) as Promise<never>,
		requestGet: (ep, params = {}) => req(ep, params) as Promise<never>,
		connectChannel,
		subscribeNote: () => () => {},
	};
}

let activeRoot: ReturnType<typeof createRoot> | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
	setPakkiI18n(createTestPakkiI18n());
	container = window.document.createElement('div');
	window.document.body.appendChild(container);
});

afterEach(() => {
	if (activeRoot) {
		act(() => {
			activeRoot?.unmount();
		});
		activeRoot = null;
	}
	clearPakkiOverlaysForTest();
	resetPakkiApiRuntime();
	container?.remove();
	container = null;
	setPakkiI18n(null);
	vi.restoreAllMocks();
});

const USER1: Misskey.entities.UserLite = {
	id: 'u1',
	username: 'alice',
	host: null,
	name: 'Alice',
	avatarUrl: 'https://example.com/a.png',
	avatarBlurhash: null,
	avatarDecorations: [],
	emojis: {},
	onlineStatus: 'online',
	badgeRoles: [],
};

const USER2: Misskey.entities.UserLite = {
	...USER1,
	id: 'u2',
	username: 'bob',
	name: 'Bob',
};

const SAMPLE_REVERSI_GAME: Misskey.entities.ReversiGameDetailed = {
	id: 'g1',
	createdAt: '2026-01-01T00:00:00.000Z',
	startedAt: null,
	endedAt: null,
	isStarted: false,
	isEnded: false,
	form1: null,
	form2: null,
	user1Ready: false,
	user2Ready: false,
	user1Id: 'u1',
	user2Id: 'u2',
	user1: USER1,
	user2: USER2,
	winnerId: null,
	winner: null,
	surrenderedUserId: null,
	timeoutUserId: null,
	black: 1,
	bw: '1',
	noIrregularRules: false,
	isLlotheo: false,
	canPutEverywhere: false,
	loopedBoard: false,
	timeLimitForEachTurn: 30,
	logs: [],
	map: ['    ', '    ', '    ', '    '],
};

describe('Batch 6.4: Games & Reversi', () => {
	it('renders PakkiGamesIndexPage with links to all games', async () => {
		const bridge = createBridge();
		activeRoot = createRoot(container!);
		await act(async () => {
			activeRoot!.render(h(PakkiHostProvider, { bridge }, h(PakkiGamesIndexPage)));
		});
		await flushMicrotasks();

		expect(container!.querySelector('a[href="/bubble-game"]')).not.toBeNull();
		expect(container!.querySelector('a[href="/reversi"]')).not.toBeNull();
		expect(container!.querySelector('a[href="/clicker"]')).not.toBeNull();
	});

	it('initializes v2 save on NO_SUCH_KEY and increments click count in PakkiClickerPage', async () => {
		const claimAchievement = vi.fn();
		const request = vi.fn(async (endpoint: string) => {
			if (endpoint === 'i/registry/get') {
				throw Object.assign(new Error('NO_SUCH_KEY'), { code: 'NO_SUCH_KEY' });
			}
			return {};
		});
		setPakkiApiRuntime(createTestApiRuntime(request));
		const bridge = createBridge({ claimAchievement });

		activeRoot = createRoot(container!);
		await act(async () => {
			activeRoot!.render(h(PakkiHostProvider, { bridge }, h(PakkiClickerPage)));
		});
		await flushMicrotasks();

		expect(request).toHaveBeenCalledWith('i/registry/set', expect.objectContaining({
			scope: ['clickerGame'],
			key: 'saveData',
			value: expect.objectContaining({ gameVersion: 2, cookies: 0 }),
		}));

		const cookieBtn = container!.querySelector('button[aria-label="Click cookie"]') as HTMLButtonElement;
		await act(async () => {
			cookieBtn.click();
		});
		await flushMicrotasks();

		expect(container!.querySelector('[data-testid="count"]')?.textContent).toContain('1');
		expect(claimAchievement).toHaveBeenCalledWith('cookieClicked');
	});

	async function openBubbleGame(games: PakkiGamesHostBridge) {
		setPakkiApiRuntime(createTestApiRuntime(async () => []));
		activeRoot = createRoot(container!);
		await act(async () => {
			activeRoot!.render(h(PakkiHostProvider, { bridge: createBridge({ games }) }, h(PakkiBubbleGamePage)));
		});
		expect(games.loadBubbleGameFactory).not.toHaveBeenCalled();
		await clickGameButton(createTestPakkiI18n().ts.start);
	}

	async function clickGameButton(text: string) {
		const button = Array.from(container!.querySelectorAll('button')).find(b => b.textContent === text);
		expect(button).toBeDefined();
		await act(async () => button!.click());
	}

	it('loads the bubble engine on start and disposes the mounted controller on exit', async () => {
		const games = createMockGamesBridge();
		const create = await games.loadBubbleGameFactory();
		const controller = create({ gameMode: 'normal', mute: false });
		await openBubbleGame(createMockGamesBridge({ loadBubbleGameFactory: vi.fn(async () => create) }));
		expect(controller.mount).toHaveBeenCalledTimes(1);
		await clickGameButton(createTestPakkiI18n().ts._bubbleGame.hold);
		expect(controller.hold).toHaveBeenCalledTimes(1);
		act(() => {
			activeRoot!.unmount();
			activeRoot = null;
		});
		expect(controller.dispose).toHaveBeenCalledTimes(1);
	});

	it('does not create an engine if the user left while its module was loading', async () => {
		const pending = Promise.withResolvers<PakkiBubbleGameFactory>();
		const create = vi.fn<PakkiBubbleGameFactory>();
		const load = vi.fn(() => pending.promise);
		await openBubbleGame(createMockGamesBridge({ loadBubbleGameFactory: load }));
		expect(load).toHaveBeenCalledTimes(1);
		act(() => {
			activeRoot!.unmount();
			activeRoot = null;
		});
		await act(async () => pending.resolve(create));
		expect(create).not.toHaveBeenCalled();
	});

	it('retries a failed download or mount without keeping the previous controller', async () => {
		const factory = await createMockGamesBridge().loadBubbleGameFactory();
		const controller = factory({ gameMode: 'normal', mute: false });
		const failed = { ...controller, dispose: vi.fn(), mount: vi.fn().mockRejectedValue(new Error('mount failed')) };
		const create = vi.fn<PakkiBubbleGameFactory>().mockReturnValueOnce(failed).mockReturnValue(controller);
		const load = vi.fn(async () => create).mockRejectedValueOnce(new Error('offline'));
		await openBubbleGame(createMockGamesBridge({ loadBubbleGameFactory: load }));
		expect(create).not.toHaveBeenCalled();
		await clickGameButton(createTestPakkiI18n().ts.retry);
		expect(failed.dispose).toHaveBeenCalledTimes(1);
		await clickGameButton(createTestPakkiI18n().ts.retry);
		expect(load).toHaveBeenCalledTimes(3);
		expect(controller.mount).toHaveBeenCalledTimes(1);
		expect(controller.dispose).not.toHaveBeenCalled();
		expect(container!.querySelector('canvas')).not.toBeNull();
	});

	it('gates reversi/invitations and reversi channel strictly on signed-in user in PakkiReversiIndexPage', async () => {
		const guestRequest = vi.fn(async () => []);
		const guestChannel = vi.fn(() => createChannelSpy().conn);
		setPakkiApiRuntime(createTestApiRuntime(guestRequest, guestChannel));
		const guestBridge = createBridge({}, false);

		activeRoot = createRoot(container!);
		await act(async () => {
			activeRoot!.render(h(PakkiHostProvider, { bridge: guestBridge }, h(PakkiReversiIndexPage)));
		});
		await flushMicrotasks();

		expect(guestRequest).not.toHaveBeenCalledWith('reversi/invitations', expect.anything());
		expect(guestChannel).not.toHaveBeenCalled();

		// Signed-in check
		const signedRequest = vi.fn(async (ep: string) => {
			if (ep === 'reversi/invitations') return [USER2];
			if (ep === 'reversi/match') return SAMPLE_REVERSI_GAME;
			return [];
		});
		const channelSpy = createChannelSpy();
		const signedChannel = vi.fn(() => channelSpy.conn);
		setPakkiApiRuntime(createTestApiRuntime(signedRequest, signedChannel));
		const navigate = vi.fn();
		const signedBridge = createBridge({ navigate }, true);

		await act(async () => {
			activeRoot!.render(h(PakkiHostProvider, { bridge: signedBridge }, h(PakkiReversiIndexPage)));
		});
		await flushMicrotasks();

		expect(signedRequest).toHaveBeenCalledWith('reversi/invitations', expect.anything());
		expect(signedChannel).toHaveBeenCalledWith('reversi', undefined);
		expect(container!.textContent).toContain('Bob');
	});

	it('sends boolean ready in settings and putStone move in board in PakkiReversiGamePage', async () => {
		const channelSpy = createChannelSpy();
		let currentGame = SAMPLE_REVERSI_GAME;
		const request = vi.fn(async (ep: string) => {
			if (ep === 'reversi/show-game') return currentGame;
			return {};
		});
		setPakkiApiRuntime(createTestApiRuntime(request, () => channelSpy.conn));
		const bridge = createBridge();

		activeRoot = createRoot(container!);
		await act(async () => {
			activeRoot!.render(
				h(PakkiHostProvider, { bridge },
					h(PakkiOverlayHost),
					h(PakkiReversiGamePage, { gameId: 'g1' }),
				),
			);
		});
		await flushMicrotasks();

		const i18n = createTestPakkiI18n();
		const readyBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
			b.textContent === i18n.ts._reversi.ready,
		)!;
		await act(async () => {
			readyBtn.click();
		});
		expect(channelSpy.send).toHaveBeenCalledWith('ready', true);

		// Transition via 'started' stream event to Board view
		currentGame = { ...SAMPLE_REVERSI_GAME, isStarted: true };
		await act(async () => {
			for (const fn of channelSpy.listeners.get('started') ?? []) {
				fn({ game: currentGame });
			}
		});
		await flushMicrotasks();

		const square4 = container!.querySelector('button[aria-label="Square 4"]') as HTMLButtonElement;
		expect(square4).toBeTruthy();
		await act(async () => {
			square4.click();
		});
		expect(channelSpy.send).toHaveBeenCalledWith('putStone', { pos: 4, id: 'op-1' });
	});

	it('reconnects reversiGame channel on Reload after error and creates share note only once under StrictMode', async () => {
		const channelSpy = createChannelSpy();
		let failFirst = true;
		let connectCalls = 0;
		const request = vi.fn(async (ep: string) => {
			if (ep === 'reversi/show-game') {
				if (failFirst) {
					failFirst = false;
					throw new Error('Temporary reversi error');
				}
				return { ...SAMPLE_REVERSI_GAME };
			}
			return {};
		});
		setPakkiApiRuntime(createTestApiRuntime(request, () => {
			connectCalls += 1;
			return channelSpy.conn;
		}));
		const bridge = createBridge();

		activeRoot = createRoot(container!);
		await act(async () => {
			activeRoot!.render(
				h(PakkiHostProvider, { bridge },
					h(PakkiOverlayHost),
					h(PakkiReversiGamePage, { gameId: 'g1' }),
				),
			);
		});
		await flushMicrotasks();

		const i18n = createTestPakkiI18n();
		const reloadBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
			b.textContent === i18n.ts.reload,
		) as HTMLButtonElement;
		expect(reloadBtn).toBeTruthy();

		await act(async () => {
			reloadBtn.click();
		});
		await flushMicrotasks();

		expect(connectCalls).toBeGreaterThanOrEqual(1);
		expect(container!.querySelector('[role="status"]')).toBeNull();
		expect(container!.textContent).toContain(i18n.ts._reversi.ready);

		// StrictMode double-invokes setState updaters: shareWhenStart must emit notes/create once
		const strictSpy = createChannelSpy();
		const strictRequest = vi.fn(async (ep: string) => {
			if (ep === 'reversi/show-game') return { ...SAMPLE_REVERSI_GAME, id: 'g-strict' };
			return {};
		});
		setPakkiApiRuntime(createTestApiRuntime(strictRequest, () => strictSpy.conn));

		await act(async () => {
			activeRoot!.render(
				h(StrictMode, null,
					h(PakkiHostProvider, { bridge },
						h(PakkiOverlayHost),
						h(PakkiReversiGamePage, { gameId: 'g-strict' }),
					),
				),
			);
		});
		await flushMicrotasks();

		const checkboxes = container!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
		const shareSwitch = checkboxes[checkboxes.length - 1]!;
		expect(shareSwitch).toBeTruthy();
		await act(async () => {
			shareSwitch.click();
		});

		await act(async () => {
			for (const fn of strictSpy.listeners.get('started') ?? []) {
				fn({ game: { ...SAMPLE_REVERSI_GAME, id: 'g-strict', isStarted: true } });
			}
		});
		await flushMicrotasks();

		const noteCreateCalls = strictRequest.mock.calls.filter(([ep]) => ep === 'notes/create');
		expect(noteCreateCalls).toHaveLength(1);
	});
});
