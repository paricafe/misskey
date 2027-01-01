/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @vitest-environment happy-dom

import './setup-runtime-i18n.js';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	ANTENNA_HIGHLIGHT_REGISTRY_KEY,
	resolveNoteMatchedKeywords,
} from '@@/js/antenna-keyword-highlight.js';
import { resetPakkiApiRuntime, setPakkiApiRuntime } from '../src/core/api-client.js';
import { clearPakkiEntityStore } from '../src/core/entity-store.js';
import { PakkiHostProvider } from '../src/core/host-context.js';
import { setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import { armPakkiBootGate, disposePakkiWarmup, markPakkiBootSettled } from '../src/core/pakki-warmup.js';
import { pakkiI18n, setPakkiI18n } from '../src/core/runtime.js';
import { startPakkiNavSync } from '../src/host/nav-sync.js';
import { startPakkiPreferenceSync } from '../src/host/preference-sync.js';
import { resetPakkiRegistrySyncForTest } from '../src/host/registry-sync.js';
import { startPakkiTimelineSync } from '../src/host/timeline-sync.js';
import { PakkiMfm, PakkiMfmProvider, clearMfmParseCacheForTest, parseMfmCached } from '../src/mfm/index.js';
import { PakkiNoteBody } from '../src/note/PakkiNoteBody.js';
import { PakkiNoteProvider } from '../src/note/note-context.js';
import { PakkiThreadCard } from '../src/note/PakkiThreadCard.js';
import { PakkiOverlayHost, clearPakkiOverlaysForTest } from '../src/overlays/PakkiOverlayHost.js';
import { PakkiAntennaEditorPage, PakkiMyAntennasPage } from '../src/pages/my/index.js';
import { PakkiTimelinePage } from '../src/pages/timeline/index.js';
import {
	cachePakkiAntennaEntity,
	getPakkiAntennaHighlightRecord,
	isPakkiAntennaHighlightEnabled,
	resetPakkiAntennaHighlightForTest,
	setPakkiAntennaHighlightEnabled,
} from '../src/runtime/antenna-highlight.js';
import { emitGlobalEvent } from '../src/runtime/global-events.js';
import { setAccount } from '../src/runtime/session.js';
import { PakkiTopBar } from '../src/shell/PakkiTopBar.js';
import { buildTimelineThreadEntries } from '../src/timeline/timeline-thread.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiApiRuntime, PakkiChannelConnection } from '../src/core/api-client.js';
import type { PakkiBridge, PakkiBridgeActions, PakkiSnapshot } from '../src/core/types.js';
import type { AccountWithToken } from '../src/runtime/session.js';
import type * as Misskey from 'misskey-js';
import type { Root } from 'react-dom/client';
import type { ReactElement } from 'react';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TINY_IMG = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>';

const roots: Root[] = [];
const containers: HTMLElement[] = [];

function mount(element: ReactElement): HTMLDivElement {
	const el = window.document.createElement('div');
	window.document.body.appendChild(el);
	const root = createRoot(el);
	act(() => {
		root.render(element);
	});
	roots.push(root);
	containers.push(el);
	return el;
}

async function flushMicrotasks(rounds = 8): Promise<void> {
	for (let i = 0; i < rounds; i++) {
		await act(async () => {
			await Promise.resolve();
		});
	}
	await act(async () => {
		await new Promise((resolve) => window.setTimeout(resolve, 0));
	});
}

function makeUser(overrides: Partial<Misskey.entities.UserLite> = {}): Misskey.entities.UserLite {
	return {
		id: 'u1',
		username: 'alice',
		name: 'Alice',
		host: null,
		avatarUrl: TINY_IMG,
		avatarBlurhash: null,
		avatarDecorations: [],
		isBot: false,
		isCat: false,
		emojis: {},
		onlineStatus: 'online',
		badgeRoles: [],
		...overrides,
	};
}

function makeNote(overrides: Partial<Misskey.entities.Note> = {}): Misskey.entities.Note {
	return {
		id: 'n1',
		createdAt: '2026-03-15T10:00:00.000Z',
		text: null,
		cw: null,
		userId: 'u1',
		user: makeUser(),
		visibility: 'public',
		reactionAcceptance: null,
		reactionEmojis: {},
		reactions: {},
		reactionCount: 0,
		renoteCount: 0,
		repliesCount: 0,
		...overrides,
	};
}

function makeAntenna(overrides: Partial<Misskey.entities.Antenna> = {}): Misskey.entities.Antenna {
	return {
		id: 'ant-1',
		createdAt: '2026-03-15T10:00:00.000Z',
		name: 'Watch',
		src: 'all',
		userListId: null,
		users: [],
		keywords: [['alpha']],
		excludeKeywords: [],
		excludeBots: false,
		withReplies: false,
		withFile: false,
		excludeNotesInSensitiveChannel: false,
		caseSensitive: false,
		localOnly: false,
		isActive: true,
		hasUnreadNote: false,
		notify: false,
		...overrides,
	};
}

function makeSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/timeline/antenna/ant-1',
		isTimelineRoute: true,
		pageNeedWideArea: false,
		darkMode: false,
		animation: false,
		viewport: 'desktop',
		uiMode: 'pakki',
		user: {
			id: 'u1',
			username: 'alice',
			name: 'Alice',
			avatarUrl: TINY_IMG,
			followingCount: 1,
			followersCount: 1,
			chatAvailable: true,
			hasUnreadNotification: false,
			unreadNotificationsCount: 0,
			hasUnreadChatMessages: false,
		},
		instanceName: 'Local Test',
		instanceIconUrl: TINY_IMG,
		maxNoteTextLength: 3000,
		timelineSrc: 'antenna:ant-1',
		timelineTabs: [
			{ key: 'home', label: 'Home', icon: 'ti ti-home' },
			{ key: 'antenna:ant-1', label: 'Watch', icon: 'ti ti-antenna' },
		],
		pinnedListIds: [],
		pinnedAntennaIds: ['ant-1'],
		timelineFilter: {
			withRenotes: true,
			withReplies: true,
			withSensitive: true,
			onlyFiles: false,
		},
		canFilterReplies: false,
		defaultVisibility: 'public',
		defaultLocalOnly: false,
		navPrimary: [],
		navSecondary: [],
		navMobileDrawer: [],
		hasSecondaryUnread: false,
		themePreviewMode: false,
		allowSignup: false,
		pakkiFont: 'serif',
		pakkiContrast: 'high',
		...overrides,
	};
}

function makeBridge(snapshotOverrides: Partial<PakkiSnapshot> = {}): {
	bridge: PakkiBridge;
	actions: Record<string, ReturnType<typeof vi.fn>>;
	emitSnapshot: (next: Partial<PakkiSnapshot>) => void;
} {
	let current = makeSnapshot(snapshotOverrides);
	const listeners = new Set<() => void>();
	const actions = {
		navigate: vi.fn(),
		goBack: vi.fn(),
		openCompose: vi.fn(),
		publishQuickNote: vi.fn(),
		uploadFiles: vi.fn(),
		pickDriveFiles: vi.fn(),
		toggleFileSensitive: vi.fn(),
		editFileCaption: vi.fn(),
		pickEmoji: vi.fn(),
		pickUser: vi.fn(),
		switchUi: vi.fn(),
		toggleDarkMode: vi.fn(),
		setPakkiContrast: vi.fn(),
		toggleTimelineFilter: vi.fn(),
		setTimelineSrc: vi.fn(),
		reloadTimeline: vi.fn(),
		loadTimelineSources: vi.fn(async () => ({ lists: [], antennas: [] })),
		togglePinnedList: vi.fn(),
		togglePinnedAntenna: vi.fn(),
		openListsMenu: vi.fn(),
		openAntennasMenu: vi.fn(),
		loadStoredAccounts: vi.fn(async () => []),
		switchStoredAccount: vi.fn(),
		addExistingAccount: vi.fn(),
		createAdditionalAccount: vi.fn(),
		openInstanceMenu: vi.fn(),
		clearCache: vi.fn(),
		openSignin: vi.fn(),
		openSignup: vi.fn(),
		loadTrends: vi.fn(async () => []),
		reorderNavPrimary: vi.fn(),
		addNavPrimaryItem: vi.fn(),
		removeNavPrimaryItem: vi.fn(),
		reorderDrawerNav: vi.fn(),
		setPageMetadata: vi.fn(),
		subscribeGlobalEvent: vi.fn(() => () => {}),
		invalidateCache: vi.fn(),
	};
	const bridge: PakkiBridge = {
		subscribe: (listener) => {
			listeners.add(listener);
			return () => { listeners.delete(listener); };
		},
		getSnapshot: () => current,
		actions: actions as unknown as PakkiBridgeActions,
		dispose: () => {},
	};
	return {
		bridge,
		actions,
		emitSnapshot: (next) => {
			current = { ...current, ...next };
			for (const listener of [...listeners]) listener();
		},
	};
}

function makeDummyChannel(): PakkiChannelConnection {
	return {
		on: () => {},
		off: () => {},
		send: () => {},
		dispose: () => {},
	};
}

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
	const proto = el instanceof window.HTMLTextAreaElement
		? window.HTMLTextAreaElement.prototype
		: window.HTMLInputElement.prototype;
	const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
	act(() => {
		setter.call(el, value);
		el.dispatchEvent(new window.Event('input', { bubbles: true }));
		el.dispatchEvent(new window.Event('change', { bubbles: true }));
	});
}

describe('Pakki antenna keyword underline integration', () => {
	beforeEach(() => {
		window.localStorage.clear();
		clearPakkiEntityStore();
		clearMfmParseCacheForTest();
		clearPakkiOverlaysForTest();
		disposePakkiWarmup();
		resetPakkiRegistrySyncForTest();
		resetPakkiAntennaHighlightForTest();
		setPakkiMotionEnabledGetter(() => false);
		setPakkiI18n(createTestPakkiI18n({
			antennaHighlightKeywords: 'Underline matched keywords',
			caseSensitive: 'Case sensitive',
			antennaKeywords: 'Keywords',
			antennaExcludeKeywords: 'Exclude keywords',
			name: 'Name',
			save: 'Save',
			delete: 'Delete',
			options: 'Options',
		} as never));
		setAccount({ id: 'u1', username: 'alice', token: 'token-u1' } as AccountWithToken);
	});

	afterEach(() => {
		for (const root of roots.splice(0)) {
			act(() => {
				root.unmount();
			});
		}
		for (const el of containers.splice(0)) {
			el.remove();
		}
		resetPakkiApiRuntime();
		disposePakkiWarmup();
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it('slices PakkiMfm before nyaize, highlights hashtag/emoji/url/ruby/blur/plain, skips code/plain-mode, and preserves PakkiMentionGroup', () => {
		const text = '@bob @carol バナナ #alphaTopic 🎨 :blob: https://example.com/alpha `alpha`\n```js\nalpha\n```\n$[blur alpha] $[ruby バナナ|ばなな] <plain>@alpha</plain>';
		const ast = parseMfmCached(text, false);
		const astSnapshot = JSON.stringify(ast);
		const keywords = resolveNoteMatchedKeywords(
			{ keywords: [['バナナ', 'alpha', '🎨', ':blob:', 'ばなな']], caseSensitive: false },
			{ text },
		);

		const el = mount(createElement(
			PakkiMfmProvider,
			{ value: { localHost: 'local.test', advancedMfm: true, animatedMfm: false } },
			createElement(PakkiMfm, {
				text,
				parsedNodes: ast,
				author: makeUser({ isCat: true }),
				nyaize: 'respect',
				highlightKeywords: keywords,
				highlightCaseSensitive: false,
			}),
		));

		const marks = Array.from(el.querySelectorAll('mark._antennaHighlight')).map((node) => node.textContent);
		expect(marks).toContain('バニャニャ');
		expect(marks).toContain('alpha');
		expect(el.querySelector('mark._antennaHighlight._antennaHighlightMedia img[alt="🎨"], mark._antennaHighlight._antennaHighlightMedia [aria-label="🎨"]') ?? Array.from(el.querySelectorAll('mark._antennaHighlight._antennaHighlightMedia')).find((node) => node.innerHTML.includes('🎨'))).toBeTruthy();
		expect(marks).toContain('https://example.com/alpha');
		expect(marks).toContain('ばにゃにゃ');
		expect(el.querySelector('a[href="/tags/alphaTopic"] mark._antennaHighlight')?.textContent).toBe('alpha');
		expect(el.querySelector('._mfm_blur_ mark._antennaHighlight')?.textContent).toBe('alpha');
		expect(el.querySelector('code mark')).toBeNull();
		expect(el.querySelector('pre mark')).toBeNull();
		expect(el.querySelector('[data-mention-group="true"]')).not.toBeNull();
		expect(el.querySelector('[data-mention-group="true"] mark')).toBeNull();
		expect(JSON.stringify(ast)).toBe(astSnapshot);

		const plainEl = mount(createElement(
			PakkiMfmProvider,
			{ value: { localHost: 'local.test', advancedMfm: true, animatedMfm: false } },
			createElement(PakkiMfm, {
				text: 'alpha plain',
				plain: true,
				highlightKeywords: [{ raw: 'alpha', needle: 'alpha' }],
				highlightCaseSensitive: false,
			}),
		));
		expect(plainEl.querySelectorAll('mark._antennaHighlight')).toHaveLength(0);
	});

	it('isolates PakkiNoteBody highlights from CW leaks, renotes, quotes, and non-hit PakkiThreadBranch ancestors', () => {
		const antenna = makeAntenna({ id: 'ant-thread', keywords: [['secret', 'title']] });
		setPakkiAntennaHighlightEnabled('ant-thread', true);
		const { bridge } = makeBridge();

		const cwNote = makeNote({
			id: 'cw-1',
			cw: 'title warning',
			text: 'secret body',
			renoteId: 'quote-1',
			renote: makeNote({ id: 'quote-1', text: 'secret title quoted' }),
		});

		const cwEl = mount(createElement(
			PakkiHostProvider,
			{ bridge },
			createElement(
				PakkiMfmProvider,
				{ value: { localHost: 'local.test' } },
				createElement(
					PakkiNoteProvider,
					{ value: { currentUser: makeUser(), currentAntenna: antenna } },
					createElement(PakkiNoteBody, { note: cwNote }),
				),
			),
		));

		expect(Array.from(cwEl.querySelectorAll('mark._antennaHighlight')).map((n) => n.textContent)).toEqual(['title']);
		const cwButton = cwEl.querySelector('button')!;
		act(() => {
			cwButton.click();
		});
		expect(Array.from(cwEl.querySelectorAll('mark._antennaHighlight')).map((n) => n.textContent)).toEqual(['title', 'secret']);
		expect(cwEl.querySelector('[data-pakki-note-simple] mark')).toBeNull();

		const pureRenote = makeNote({
			id: 'rn-1',
			text: null,
			cw: null,
			renoteId: 'orig-1',
			renote: makeNote({ id: 'orig-1', text: 'secret title orig' }),
		});
		const rnEl = mount(createElement(
			PakkiHostProvider,
			{ bridge },
			createElement(
				PakkiMfmProvider,
				{ value: { localHost: 'local.test' } },
				createElement(
					PakkiNoteProvider,
					{ value: { currentUser: makeUser(), currentAntenna: antenna } },
					createElement(PakkiNoteBody, { note: pureRenote }),
				),
			),
		));
		expect(rnEl.querySelectorAll('mark._antennaHighlight')).toHaveLength(0);

		const parentNote = makeNote({ id: 'parent-1', text: 'secret title ancestor not in page' });
		const childReply1 = makeNote({ id: 'child-1', replyId: 'parent-1', reply: parentNote, text: 'secret title matched reply' });
		const childReply2 = makeNote({ id: 'child-2', replyId: 'parent-1', reply: parentNote, text: 'secret title second reply' });
		const entries = buildTimelineThreadEntries([childReply1, childReply2]);
		const threadEntry = entries.find((entry) => entry.threadTree != null)!;
		expect(threadEntry.threadTree).not.toBeNull();
		const threadEl = mount(createElement(
			PakkiHostProvider,
			{ bridge },
			createElement(
				PakkiMfmProvider,
				{ value: { localHost: 'local.test' } },
				createElement(
					PakkiNoteProvider,
					{ value: { currentUser: makeUser(), currentAntenna: antenna } },
					createElement(PakkiThreadCard, { tree: threadEntry.threadTree! }),
				),
			),
		));
		const parentDom = threadEl.querySelector('[data-pakki-thread-node="parent-1"]')!;
		const childDom = threadEl.querySelector('[data-pakki-thread-node="child-1"]')!;
		expect(parentDom.querySelectorAll('[data-pakki-note-sub] mark._antennaHighlight')).toHaveLength(0);
		const childMarks = Array.from(childDom.querySelectorAll('mark._antennaHighlight')).map((n) => n.textContent);
		expect(childMarks).toEqual(['secret', 'title']);
	});

	it('wires PakkiTimelinePage options toggle, antennas/show lazy load, and PakkiTopBar menuitemcheckbox live', async () => {
		const antenna = makeAntenna({ id: 'ant-page', keywords: [['alpha']] });
		const requestMock = vi.fn(async (endpoint: string) => {
			if (endpoint === 'antennas/notes') {
				return [makeNote({ id: 'n-page', text: 'hello alpha world' })];
			}
			if (endpoint === 'antennas/show') {
				return antenna;
			}
			return [];
		});
		const runtime: PakkiApiRuntime = {
			request: requestMock as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => null) as PakkiApiRuntime['requestGet'],
			connectChannel: () => makeDummyChannel(),
			subscribeNote: () => () => {},
		};
		setPakkiApiRuntime(runtime);

		const { bridge } = makeBridge({
			fullPath: '/timeline/antenna/ant-page',
			isTimelineRoute: false,
			timelineSrc: 'antenna:ant-page',
			timelineTabs: [{ key: 'home', label: 'Home', icon: 'ti ti-home' }],
			pinnedAntennaIds: [],
		});

		const el = mount(createElement(
			PakkiHostProvider,
			{ bridge },
			createElement(
				PakkiMfmProvider,
				{ value: { localHost: 'local.test' } },
				createElement(
					PakkiNoteProvider,
					{ value: { currentUser: makeUser() } },
					createElement(PakkiTimelinePage, { src: 'antenna:ant-page', antennaId: 'ant-page' }),
					createElement(PakkiOverlayHost),
				),
			),
		));
		await flushMicrotasks();

		expect(requestMock.mock.calls.some(([ep]) => ep === 'antennas/show')).toBe(false);
		expect(el.querySelectorAll('mark._antennaHighlight')).toHaveLength(0);

		const optionsBtn = Array.from(el.querySelectorAll('button')).find((b) => b.getAttribute('title') === 'Options' || b.getAttribute('aria-label') === 'Options')!;
		act(() => {
			optionsBtn.click();
		});
		await flushMicrotasks();

		const menuItem = Array.from(window.document.body.querySelectorAll('button, [role="menuitemcheckbox"]'))
			.find((node) => node.textContent?.includes('Underline matched keywords')) as HTMLElement;
		expect(menuItem).toBeDefined();
		act(() => {
			menuItem.click();
		});
		await flushMicrotasks();

		expect(requestMock.mock.calls.some(([ep]) => ep === 'antennas/show')).toBe(true);
		expect(isPakkiAntennaHighlightEnabled('ant-page')).toBe(true);
		expect(Array.from(el.querySelectorAll('mark._antennaHighlight')).map((n) => n.textContent)).toEqual(['alpha']);

		const topBarEl = mount(createElement(PakkiTopBar, {
			snapshot: makeSnapshot({ timelineSrc: 'antenna:ant-page' }),
			visible: true,
			showSearch: false,
			actions: bridge.actions,
			overlay: { kind: 'timelineFilter' },
			onSetOverlay: () => {},
			onScrollToTop: () => {},
		}));
		const topBarToggle = Array.from(topBarEl.querySelectorAll('[role="menuitemcheckbox"]'))
			.find((node) => node.textContent?.includes('Underline matched keywords')) as HTMLButtonElement;
		expect(topBarToggle.getAttribute('aria-checked')).toBe('true');
		act(() => {
			topBarToggle.click();
		});
		await flushMicrotasks();
		expect(isPakkiAntennaHighlightEnabled('ant-page')).toBe(false);
		expect(el.querySelectorAll('mark._antennaHighlight')).toHaveLength(0);
	});

	it('keeps Pakki boot registry sync strictly at 3 scopes in one get-all-bulk call, syncs LWW and registryUpdated, and cleans up on editor/list mutations', async () => {
		vi.useFakeTimers();
		const { bridge } = makeBridge();
		const fetchCalls: Array<{ endpoint: string; body: Record<string, unknown> }> = [];
		const remoteTime = Date.now() + 50_000;
		const remoteHighlight = { byId: { 'ant-remote': true }, updatedAt: remoteTime };

		vi.spyOn(window, 'fetch').mockImplementation(async (url, init) => {
			const endpoint = String(url).split('/api/').at(-1) ?? '';
			const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
			fetchCalls.push({ endpoint, body });
			if (endpoint === 'i/registry/get-all-bulk') {
				return Response.json([{}, {}, { [ANTENNA_HIGHLIGHT_REGISTRY_KEY]: remoteHighlight }]);
			}
			if (endpoint === 'i/registry/get-all') {
				return Response.json({ [ANTENNA_HIGHLIGHT_REGISTRY_KEY]: { byId: { 'ant-remote': true, 'ant-push': true }, updatedAt: remoteTime + 10 } });
			}
			if (endpoint === 'antennas/list' || endpoint === 'users/lists/list' || endpoint === 'channels/followed') {
				return Response.json([]);
			}
			return Response.json({});
		});

		armPakkiBootGate(3000);
		const stops = [
			startPakkiTimelineSync(bridge),
			startPakkiNavSync(),
			startPakkiPreferenceSync(),
		];
		try {
			markPakkiBootSettled();
			await vi.advanceTimersByTimeAsync(500);

			const bulkCalls = fetchCalls.filter((call) => call.endpoint === 'i/registry/get-all-bulk');
			expect(bulkCalls).toHaveLength(1);
			expect((bulkCalls[0]!.body.scopes as unknown[]).length).toBe(3);
			expect(isPakkiAntennaHighlightEnabled('ant-remote')).toBe(true);

			emitGlobalEvent('registryUpdated', {
				scope: ['client', 'preferences', 'sync'],
				key: ANTENNA_HIGHLIGHT_REGISTRY_KEY,
				value: { byId: { 'ant-remote': true, 'ant-push': true }, updatedAt: remoteTime + 10 },
			});
			await vi.advanceTimersByTimeAsync(100);
			expect(isPakkiAntennaHighlightEnabled('ant-push')).toBe(true);

			setPakkiAntennaHighlightEnabled('ant-local', true);
			await vi.advanceTimersByTimeAsync(200);
			const setCall = fetchCalls.find((call) => call.endpoint === 'i/registry/set' && call.body.key === ANTENNA_HIGHLIGHT_REGISTRY_KEY);
			expect(setCall).toBeDefined();
			expect((setCall!.body.value as { byId: Record<string, boolean> }).byId['ant-local']).toBe(true);
		} finally {
			for (const stop of stops) stop();
		}

		vi.useRealTimers();
		vi.restoreAllMocks();

		const createdAntenna = makeAntenna({ id: 'ant-new', name: 'Created' });
		const requestMock = vi.fn(async (endpoint: string) => {
			if (endpoint === 'antennas/create') return createdAntenna;
			if (endpoint === 'antennas/list') return [createdAntenna];
			return {};
		});
		setPakkiApiRuntime({
			request: requestMock as PakkiApiRuntime['request'],
			requestGet: vi.fn(async () => null) as PakkiApiRuntime['requestGet'],
			connectChannel: () => makeDummyChannel(),
			subscribeNote: () => () => {},
		});

		cachePakkiAntennaEntity(createdAntenna);
		const editorEl = mount(createElement(
			PakkiHostProvider,
			{ bridge },
			createElement(PakkiAntennaEditorPage),
			createElement(PakkiOverlayHost),
		));
		await flushMicrotasks();

		setInputValue(editorEl.querySelector('input[aria-label="Name"]') as HTMLInputElement, 'Created');
		setInputValue(editorEl.querySelector('textarea[aria-label="Keywords"]') as HTMLTextAreaElement, 'alpha');
		const highlightSwitch = Array.from(editorEl.querySelectorAll('button, input')).find((node) => (
			node.getAttribute('aria-label') === 'Underline matched keywords'
		)) as HTMLElement;
		act(() => {
			highlightSwitch.click();
		});
		const saveBtn = Array.from(editorEl.querySelectorAll('button')).find((b) => b.textContent?.includes('Save'))!;
		act(() => {
			saveBtn.click();
		});
		await flushMicrotasks();
		expect(isPakkiAntennaHighlightEnabled('ant-new')).toBe(true);

		const listEl = mount(createElement(
			PakkiHostProvider,
			{ bridge },
			createElement(PakkiMyAntennasPage),
			createElement(PakkiOverlayHost),
		));
		await flushMicrotasks();
		expect(getPakkiAntennaHighlightRecord().record.byId).toEqual({ 'ant-new': true });

		const deleteBtn = listEl.querySelector('[data-pakki-my-antenna-card="ant-new"] button[aria-label="Delete"]') as HTMLButtonElement;
		act(() => {
			deleteBtn.click();
		});
		await flushMicrotasks();
		act(() => {
			(window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(isPakkiAntennaHighlightEnabled('ant-new')).toBe(false);
	});
});
