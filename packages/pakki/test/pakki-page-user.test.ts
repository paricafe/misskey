/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { resetPakkiApiRuntime, setPakkiApiRuntime } from '../src/core/api-client.js';
import { clearPakkiEntityStore, getPakkiNote, invalidatePakkiTimelineCache } from '../src/core/entity-store.js';
import { PakkiHostProvider } from '../src/core/host-context.js';
import { setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import { pakkiI18n, setPakkiI18n } from '../src/core/runtime.js';
import { PakkiMfmProvider } from '../src/mfm/index.js';
import { PakkiNoteProvider } from '../src/note/index.js';
import { clearPakkiOverlaysForTest, PakkiOverlayHost } from '../src/overlays/PakkiOverlayHost.js';
import {
	PAKKI_EXCLUDED_USER_TABS,
	PakkiUserFollowPage,
	PakkiUserHomeTab,
	PakkiUserPage,
	PakkiUserTabs,
	REMOVED_USER_TABS,
	calcPakkiUserAge,
	isPakkiUserBirthday,
	parsePakkiUserAcct,
	resolvePakkiUserTab,
} from '../src/pages/user/index.js';
import { initRouter, subscribeRoute } from '../src/runtime/router.js';
import { capturePakkiProfile } from '../src/ui/pakki-profile-motion.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiUserProfileReturn } from '../src/pages/user/index.js';
import type { PakkiNoteContextValue } from '../src/note/index.js';
import type { PakkiMfmContextValue } from '../src/mfm/index.js';
import type {
	PakkiBridge,
	PakkiBridgeActions,
	PakkiGlobalEventMap,
	PakkiPageMetadataInput,
	PakkiSnapshot,
} from '../src/core/types.js';
import type { PakkiApiRuntime } from '../src/core/api-client.js';
import type * as Misskey from 'misskey-js';
import type { Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TINY_IMG = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>';

const roots: Root[] = [];
const containers: HTMLElement[] = [];

function mount(element: React.ReactElement): HTMLDivElement {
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

function clickEl(el: Element | null | undefined): void {
	el?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
}

function setInputVal(el: HTMLTextAreaElement, value: string): void {
	Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set?.call(el, value);
	el.dispatchEvent(new window.Event('input', { bubbles: true }));
}

async function flushAsync(turns = 5): Promise<void> {
	for (let i = 0; i < turns; i += 1) {
		await act(async () => { await Promise.resolve(); });
	}
}

const DEFAULT_SNAPSHOT_USER: NonNullable<PakkiSnapshot['user']> = {
	id: 'me-1',
	username: 'viewer',
	name: 'Viewer',
	avatarUrl: TINY_IMG,
	followingCount: 5,
	followersCount: 10,
	isAdmin: false,
	isModerator: false,
	chatAvailable: true,
	chatAvailability: 'available',
	hasUnreadNotification: false,
	unreadNotificationsCount: 0,
	hasUnreadChatMessages: false,
};

function makeSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/@alice', isTimelineRoute: false, pageNeedWideArea: false,
		darkMode: false, animation: false, viewport: 'desktop', uiMode: 'pakki',
		user: DEFAULT_SNAPSHOT_USER, instanceName: 'PakkiNet', instanceIconUrl: '/favicon.ico',
		localHost: 'example.com', federation: 'all', maxNoteTextLength: 3000,
		timelineSrc: 'home', timelineTabs: [], pinnedListIds: [], pinnedAntennaIds: [],
		timelineFilter: { withRenotes: true, withReplies: true, withSensitive: true, onlyFiles: false },
		canFilterReplies: true, defaultVisibility: 'public', defaultLocalOnly: false,
		enablePullToRefresh: true, enableInfiniteScroll: true, alwaysConfirmFollow: false,
		navPrimary: [], navSecondary: [], navMobileDrawer: [], hasSecondaryUnread: false,
		themePreviewMode: false, allowSignup: true, pakkiFont: 'serif', pakkiContrast: 'medium', devMode: false,
		...overrides,
	};
}

function makeTestBridge(
	snapshotOverrides: Partial<PakkiSnapshot> = {},
	actionOverrides: Partial<PakkiBridgeActions> = {},
) {
	let snapshot = makeSnapshot(snapshotOverrides);
	const snapshotListeners = new Set<() => void>();
	const globalEventListeners = new Map<keyof PakkiGlobalEventMap, Set<(payload: never) => void>>();
	const navigate = vi.fn((path: string) => {
		snapshot = { ...snapshot, fullPath: path };
		for (const listener of [...snapshotListeners]) listener();
	});
	const setPageMetadata = vi.fn((_meta: PakkiPageMetadataInput | null) => {});
	const triggerConfetti = vi.fn();
	const subscribeGlobalEvent = vi.fn(<K extends keyof PakkiGlobalEventMap>(
		event: K,
		listener: (payload: PakkiGlobalEventMap[K]) => void,
	) => {
		let set = globalEventListeners.get(event);
		if (!set) {
			set = new Set();
			globalEventListeners.set(event, set);
		}
		set.add(listener as (payload: never) => void);
		return () => { set?.delete(listener as (payload: never) => void); };
	});
	const actions = {
		navigate, goBack: vi.fn(), openSignin: vi.fn(async () => {}),
		setPageMetadata, triggerConfetti, subscribeGlobalEvent, ...actionOverrides,
	} as unknown as PakkiBridgeActions;
	const bridge: PakkiBridge = {
		subscribe: (listener) => {
			snapshotListeners.add(listener);
			return () => snapshotListeners.delete(listener);
		},
		getSnapshot: () => snapshot,
		actions,
		dispose: vi.fn(),
	};
	return {
		bridge, actions, navigate, setPageMetadata, triggerConfetti,
		emitSnapshot: (next: Partial<PakkiSnapshot>) => {
			snapshot = { ...snapshot, ...next };
			for (const listener of [...snapshotListeners]) listener();
		},
	};
}

function withProviders(
	node: React.ReactElement,
	opts: { bridge?: PakkiBridge; mfmCtx?: PakkiMfmContextValue; noteCtx?: PakkiNoteContextValue } = {},
): React.ReactElement {
	return createElement(
		PakkiHostProvider,
		{ bridge: opts.bridge ?? makeTestBridge().bridge },
		createElement(
			PakkiMfmProvider,
			{ value: { localHost: 'example.com', localUrl: 'https://example.com', ...opts.mfmCtx } },
			createElement(
				PakkiNoteProvider,
				{ value: { localHost: 'example.com', enableUrlPreview: false, ...opts.noteCtx } },
				node,
				createElement(PakkiOverlayHost),
			),
		),
	);
}

function makeUserLite(overrides: Partial<Misskey.entities.UserLite> = {}): Misskey.entities.UserLite {
	return {
		id: 'u-alice', username: 'alice', name: 'Alice', host: null,
		avatarUrl: TINY_IMG, avatarBlurhash: null, avatarDecorations: [], emojis: {},
		onlineStatus: 'online', badgeRoles: [], isBot: false,
		...overrides,
	};
}

function makeUserDetailed(overrides: Partial<Misskey.entities.UserDetailed> = {}): Misskey.entities.UserDetailed {
	return {
		...makeUserLite(),
		url: null, uri: null, movedTo: null, alsoKnownAs: null,
		createdAt: '2024-02-01T12:00:00.000Z', updatedAt: null, lastFetchedAt: null,
		bannerUrl: TINY_IMG, bannerBlurhash: null,
		isLocked: false, isSilenced: false, isSuspended: false,
		description: 'Profile bio for Alice', location: null, birthday: null, lang: null,
		fields: [], verifiedLinks: [], followersCount: 42, followingCount: 15, notesCount: 123,
		pinnedNoteIds: [], pinnedNotes: [], pinnedPageId: null, pinnedPage: null,
		publicReactions: true, followingVisibility: 'public', followersVisibility: 'public',
		chatScope: 'everyone', canChat: true, roles: [], memo: null,
		isFollowing: false, isFollowed: false,
		hasPendingFollowRequestFromYou: false, hasPendingFollowRequestToYou: false,
		...overrides,
	};
}

function makeNote(overrides: Partial<Misskey.entities.Note> = {}): Misskey.entities.Note {
	const user = overrides.user ?? makeUserLite();
	return {
		id: 'note-1', createdAt: '2026-04-01T12:00:00.000Z', userId: user.id, user,
		text: 'Sample note', cw: null, visibility: 'public', localOnly: false,
		reactionAcceptance: null, renoteCount: 0, repliesCount: 0, reactionCount: 0,
		reactions: {}, reactionEmojis: {}, emojis: {}, fileIds: [], files: [],
		replyId: null, renoteId: null,
		...overrides,
	};
}

function installRuntimeMock(
	handler: (endpoint: string, params: Record<string, unknown>) => Promise<unknown> | unknown,
) {
	const apiCalls: Array<{ endpoint: string; params: Record<string, unknown> }> = [];
	const runtime: PakkiApiRuntime = {
		request: vi.fn(async (endpoint: string, params: Record<string, unknown> = {}) => {
			apiCalls.push({ endpoint, params });
			return await handler(endpoint, params);
		}) as PakkiApiRuntime['request'],
		requestGet: vi.fn(async () => ({})) as PakkiApiRuntime['requestGet'],
		connectChannel: vi.fn(() => ({
			id: 'ch-mock', dispose: vi.fn(), on: vi.fn(), off: vi.fn(), send: vi.fn(),
		})),
		subscribeNote: vi.fn(() => () => {}),
	};
	setPakkiApiRuntime(runtime);
	return { apiCalls };
}

beforeEach(() => {
	setPakkiI18n(createTestPakkiI18n());
	setPakkiMotionEnabledGetter(() => false);
	clearPakkiEntityStore();
	clearPakkiOverlaysForTest();
});

afterEach(() => {
	vi.useRealTimers();
	resetPakkiApiRuntime();
	for (const root of roots.splice(0)) act(() => { root.unmount(); });
	for (const container of containers.splice(0)) container.remove();
	clearPakkiEntityStore();
	clearPakkiOverlaysForTest();
	vi.restoreAllMocks();
});

describe('PakkiUserPage profile transition', () => {
	const sourceLeft: Record<string, number> = { avatar: 20, name: 72, acct: 75 };

	function openProfile({ motion = true, ctrlKey = false, acct = 'alice', drawer = false, navigate = () => {} } = {}) {
		setPakkiMotionEnabledGetter(() => motion);
		const show = Promise.withResolvers<Misskey.entities.UserDetailed>();
		installRuntimeMock(async endpoint => {
			if (endpoint === 'users/detail') {
				return { user: await show.promise, notes: [], mediaNotes: null, featuredNotes: null };
			}
			return [];
		});
		const { bridge } = makeTestBridge({ fullPath: `/@${acct}`, animation: true });
		const moves: { el: HTMLElement; part: string; frames: Keyframe[]; animation: Animation }[] = [];
		const rect = window.HTMLElement.prototype.getBoundingClientRect;
		vi.spyOn(window.HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
			if (this.hasAttribute('data-pakki-stage')) return new DOMRect(296, 0, 390, 844);
			if (!this.dataset.pakkiProfilePart) return rect.call(this);
			const source = this.closest<HTMLElement>('article, aside');
			return source ? new DOMRect(sourceLeft[this.dataset.pakkiProfilePart], parseFloat(source.style.top) || 360, 40, 40) : new DOMRect(100, 80, 96, 96);
		});
		vi.spyOn(window.HTMLElement.prototype, 'animate').mockImplementation(function (this: HTMLElement, frames) {
			const animation = Object.assign(new EventTarget(), { cancel: vi.fn() }) as unknown as Animation;
			const part = this.dataset.pakkiProfilePart;
			if (part) moves.push({ el: this, part, frames: frames as Keyframe[], animation });
			return animation;
		});
		const identity = [
			createElement('img', { key: 'avatar', 'data-pakki-profile-part': 'avatar', src: TINY_IMG }),
			createElement('span', { key: 'name', 'data-pakki-profile-part': 'name' }, 'Alice'),
			createElement('span', { key: 'acct', 'data-pakki-profile-part': 'acct' }, '@alice'),
		];
		const post = (id: string, top: number) => createElement('article', { key: id, 'data-pakki-profile-note': id, style: { top } },
			createElement('a', { href: '/@alice', onClick: ev => ev.preventDefault() }, identity),
		);
		const el = mount(createElement('div', { onClickCapture: capturePakkiProfile },
			drawer
				? createElement('aside', { 'data-pakki-drawer': '' },
					createElement('div', { 'data-pakki-profile-self': 'alice' }, identity),
					createElement('button', { 'data-pakki-drawer-nav-id': 'profile' }),
				)
				: post('source', 360),
		));
		el.style.fontSize = '16px';
		const root = roots.at(-1)!;
		act(() => {
			el.querySelector(drawer ? 'button' : 'img')!.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey }));
			navigate();
			root.render(createElement('div', { 'data-pakki-stage': '' },
				withProviders(createElement(PakkiUserPage, { acct }), { bridge }),
			));
		});
		return { el, root, moves, show, post };
	}

	it('moves avatar, name and account together across the preview and delayed user response', async () => {
		const { el, moves, show } = openProfile();
		const preview = el.querySelector('[data-pakki-user-profile-card="preview"]');
		expect(preview?.textContent).toContain('Alice');
		expect(moves.map(move => move.part).sort()).toEqual(['acct', 'avatar', 'name']);
		const initial = moves.splice(0);
		await act(async () => { show.resolve(makeUserDetailed()); });
		const profile = el.querySelector('[data-pakki-user-profile-card="u-alice"]');
		expect(profile?.hasAttribute('data-pakki-profile-entering')).toBe(true);
		expect(moves.map(move => move.part).sort()).toEqual(['acct', 'avatar', 'name']);
		expect(initial[0]!.animation.startTime).toEqual(expect.any(Number));
		for (const { animation, frames, part } of [...initial, ...moves]) {
			expect(animation.startTime).toBe(initial[0]!.animation.startTime);
			const from = new DOMMatrix(String(frames[0]?.transform));
			expect(from.m41).toBe(sourceLeft[part] - 100);
			expect(from.m42).toBeGreaterThan(0);
			expect(new DOMMatrix(String(frames.at(-1)?.transform)).isIdentity).toBe(true);
		}
		for (const { animation } of initial) expect(animation.cancel).toHaveBeenCalledOnce();
		for (const { animation } of moves) animation.dispatchEvent(new Event('finish'));
		expect(profile?.hasAttribute('data-pakki-profile-entering')).toBe(false);
	});

	it('moves outside the translating drawer stage and removes its copies on exit', () => {
		const { root, moves } = openProfile({ drawer: true });
		const copies = () => window.document.querySelectorAll('body > [data-pakki-profile-part][aria-hidden="true"]');
		expect(copies()).toHaveLength(3);
		const avatar = moves.find(move => move.part === 'avatar')!;
		const first = new DOMMatrix(String(avatar.frames[0].transform));
		expect(first.m41).toBe(sourceLeft.avatar - (100 - 296));
		act(() => root.render(null));
		expect(copies()).toHaveLength(0);
	});

	it.each(['finish', 'pointerdown', 'different history entry'])('returns only to the original post and cleans up on %s', async end => {
		const previous = window.history.state;
		const copies = () => window.document.querySelectorAll('body > [data-pakki-profile-return]');
		try {
			initRouter();
			window.history.replaceState({ pakkiKey: 'feed' }, '');
			const { root, moves, show, post } = openProfile({
				navigate: () => window.history.replaceState({ pakkiKey: 'profile' }, ''),
			});
			await act(async () => { show.resolve(makeUserDetailed()); });
			for (const { animation } of moves.splice(0)) animation.dispatchEvent(new Event('finish'));

			const frames: FrameRequestCallback[] = [];
			vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => frames.push(cb));
			const mismatch = end === 'different history entry';
			window.history.replaceState({ pakkiKey: mismatch ? 'other-feed' : 'feed' }, '');
			let copiedBeforeRender = 0;
			const unsubscribe = subscribeRoute(() => {
				copiedBeforeRender = copies().length;
				root.render(createElement('div', null, post('another', 60), post('source', 220)));
			});
			try {
				act(() => { window.dispatchEvent(new window.PopStateEvent('popstate')); });
			} finally {
				unsubscribe();
			}
			expect(copiedBeforeRender).toBe(mismatch ? 0 : 3);
			expect(copies()).toHaveLength(mismatch ? 0 : 3);
			act(() => { for (const frame of frames.splice(0)) frame(performance.now()); });
			if (mismatch) {
				expect(moves).toHaveLength(0);
				return;
			}
			const targets = moves.filter(move => move.el.closest('article'));
			expect(targets.map(move => move.part).sort()).toEqual(['acct', 'avatar', 'name']);
			for (const { el, frames: keyframes } of targets) {
				expect(el.closest('article')?.dataset.pakkiProfileNote).toBe('source');
				expect(keyframes[0].opacity).toBe(0);
			}
			const avatar = moves.find(move => move.el.dataset.pakkiProfileReturn === 'avatar' && move.frames[0].transform)!;
			const final = new DOMMatrix(String(avatar.frames.at(-1)?.transform));
			expect(parseFloat(avatar.el.style.top) + parseFloat(avatar.el.style.height) / 2 + final.m42).toBeCloseTo(220 + 40 / 2);
			if (end === 'pointerdown') window.dispatchEvent(new window.Event('pointerdown'));
			else for (const { animation } of moves) animation.dispatchEvent(new Event('finish'));
			expect(copies()).toHaveLength(0);
			for (const { animation } of targets) expect(animation.cancel).toHaveBeenCalledOnce();
		} finally {
			window.dispatchEvent(new window.Event('pointerdown'));
			window.history.replaceState(previous, '');
		}
	});

	it('cancels the preview on a quick exit and ignores a late response', async () => {
		const { el, root, moves, show } = openProfile();
		const preview = el.querySelector('[data-pakki-user-profile-card="preview"]');
		act(() => root.render(null));
		expect(preview?.hasAttribute('data-pakki-profile-entering')).toBe(false);
		await act(async () => { show.resolve(makeUserDetailed()); });
		expect(moves).toHaveLength(3);
		for (const { animation } of moves) expect(animation.cancel).toHaveBeenCalledOnce();
	});

	it.each([{ motion: false }, { ctrlKey: true }, { acct: 'bob' }])('ignores an ineligible source %o', async opts => {
		const { el, moves, show } = openProfile(opts);
		expect(el.querySelector('[data-pakki-user-profile-card="preview"]')).toBeNull();
		await act(async () => { show.resolve(makeUserDetailed({ username: opts.acct ?? 'alice' })); });
		expect(el.querySelector('[data-pakki-user-profile-card]')).not.toBeNull();
		expect(moves).toHaveLength(0);
	});

	it('animates color on cat-ear avatars when source and destination colors differ and omits identical colors', async () => {
		const probe = window.document.createElement('span');
		window.document.body.appendChild(probe);
		const defaultColor = window.getComputedStyle(probe).color;
		probe.remove();

		setPakkiMotionEnabledGetter(() => true);
		const show = Promise.withResolvers<Misskey.entities.UserDetailed>();
		installRuntimeMock(async endpoint => {
			if (endpoint === 'users/detail') {
				return { user: await show.promise, notes: [], mediaNotes: null, featuredNotes: null };
			}
			return [];
		});
		const { bridge } = makeTestBridge({ fullPath: '/@alice', animation: true });
		const moves: { el: HTMLElement; part: string; frames: Keyframe[]; animation: Animation }[] = [];
		const rect = window.HTMLElement.prototype.getBoundingClientRect;
		vi.spyOn(window.HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
			if (!this.dataset.pakkiProfilePart) return rect.call(this);
			const source = this.closest<HTMLElement>('article');
			return source ? new DOMRect(sourceLeft[this.dataset.pakkiProfilePart], 360, 40, 40) : new DOMRect(100, 80, 96, 96);
		});
		vi.spyOn(window.HTMLElement.prototype, 'animate').mockImplementation(function (this: HTMLElement, frames) {
			const animation = Object.assign(new EventTarget(), { cancel: vi.fn() }) as unknown as Animation;
			const part = this.dataset.pakkiProfilePart;
			if (part) moves.push({ el: this, part, frames: frames as Keyframe[], animation });
			return animation;
		});

		const sourceColor = 'rgb(10, 20, 30)';
		const sameColor = defaultColor || 'rgb(0, 0, 0)';
		const el = mount(createElement('div', { onClickCapture: capturePakkiProfile },
			createElement('article', { 'data-pakki-profile-note': 'source' },
				createElement('a', { href: '/@alice', onClick: ev => ev.preventDefault() },
					createElement('img', { 'data-pakki-profile-part': 'avatar', src: TINY_IMG, style: { color: sourceColor } }),
					createElement('span', { 'data-pakki-profile-part': 'name', style: { color: sameColor } }, 'Alice'),
					createElement('span', { 'data-pakki-profile-part': 'acct', style: { color: sameColor } }, '@alice'),
				),
			),
		));
		const root = roots.at(-1)!;
		act(() => {
			el.querySelector('img')!.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
			root.render(withProviders(createElement(PakkiUserPage, { acct: 'alice' }), { bridge }));
		});

		moves.splice(0);
		await act(async () => {
			show.resolve(makeUserDetailed({ isCat: true, avatarBlurhash: 'L6PZfSi_.AyE_3t7t7R**0o#DgR4' }));
		});

		const avatarMove = moves.find(move => move.part === 'avatar');
		const nameMove = moves.find(move => move.part === 'name');
		const acctMove = moves.find(move => move.part === 'acct');
		expect(avatarMove).toBeDefined();
		expect(nameMove).toBeDefined();
		expect(acctMove).toBeDefined();

		const destAvatarColor = window.getComputedStyle(avatarMove!.el).color;
		expect(destAvatarColor).not.toBe('');
		expect(destAvatarColor).not.toBe(sourceColor);
		expect(avatarMove!.frames[0]?.color).toBe(sourceColor);
		expect(avatarMove!.frames.at(-1)?.color).toBe(destAvatarColor);

		for (const move of [nameMove!, acctMove!]) {
			for (const frame of move.frames) {
				expect('color' in frame).toBe(false);
			}
		}
	});
});

describe('PakkiUserPage core loading, errors, and notices', () => {
	it('parses local and remote acct strings accurately', () => {
		expect(parsePakkiUserAcct('alice')).toEqual({ username: 'alice', host: null });
		expect(parsePakkiUserAcct('@alice')).toEqual({ username: 'alice', host: null });
		expect(parsePakkiUserAcct('bob@remote.example')).toEqual({ username: 'bob', host: 'remote.example' });
		expect(parsePakkiUserAcct('@bob%40remote.example')).toEqual({ username: 'bob', host: 'remote.example' });
	});

	it('hydrates from getServerContextUser synchronously, refreshes via users/show, and sets metadata', async () => {
		const ctxUser = makeUserDetailed({
			id: 'u-bob',
			username: 'bob',
			name: 'Bob Initial',
			host: 'remote.example',
			url: 'https://remote.example/@bob',
			avatarDecorations: [{ id: 'deco-1', url: TINY_IMG, angle: 0, flipH: false, offsetX: 0, offsetY: 0 }],
		});
		const freshUser = makeUserDetailed({
			...ctxUser,
			name: 'Bob Refreshed',
			description: 'Updated remote bio',
		});

		let resolveShow!: (value: Misskey.entities.UserDetailed) => void;
		const showPromise = new Promise<Misskey.entities.UserDetailed>((resolve) => {
			resolveShow = resolve;
		});

		const { apiCalls } = installRuntimeMock(async (endpoint) => {
			if (endpoint === 'users/detail') {
				return { user: await showPromise, notes: [], mediaNotes: null, featuredNotes: null };
			}
			if (endpoint === 'users/show') return await showPromise;
			return [];
		});

		const getServerContextUser = vi.fn((username: string, host: string | null) => (
			username === 'bob' && host === 'remote.example' ? ctxUser : null
		));
		const tb = makeTestBridge({ fullPath: '/@bob@remote.example' }, { getServerContextUser });

		const el = mount(withProviders(
			createElement(PakkiUserPage, { acct: '@bob@remote.example' }),
			{ bridge: tb.bridge },
		));

		expect(getServerContextUser).toHaveBeenCalledWith('bob', 'remote.example');
		expect(el.textContent).toContain('Bob Initial');
		expect(el.querySelector('[data-pakki-avatar-decoration="true"]')).not.toBeNull();
		const remoteHostLink = el.querySelector('[data-pakki-user-remote-host="true"]') as HTMLAnchorElement | null;
		expect(remoteHostLink?.getAttribute('href')).toBe('https://remote.example/@bob');
		act(() => { remoteHostLink!.click(); });
		expect(window.document.querySelector('[data-pakki-external="menu"] a')?.getAttribute('href')).toBe('https://remote.example/@bob');
		act(() => { window.document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
		expect(window.document.querySelector('[data-pakki-external]')).toBeNull();

		await act(async () => {
			resolveShow(freshUser);
		});
		await flushAsync();

		expect(el.textContent).toContain('Bob Refreshed');
		expect(el.textContent).toContain('Updated remote bio');
		expect(apiCalls.filter((c) => c.endpoint === 'users/show')[0]?.params).toEqual({
			username: 'bob',
			host: 'remote.example',
		});
		const lastMeta = tb.setPageMetadata.mock.calls.at(-1)?.[0];
		expect(lastMeta?.title).toBe('Bob Refreshed (@bob)');
		expect(lastMeta?.subtitle).toBe('@bob@remote.example');
	});

	it('handles loading, 404 notFound, retryable error, and deleted/suspended/moved notices', async () => {
		installRuntimeMock(() => {
			throw Object.assign(new Error('No such user'), {
				id: '4362f8dc-731f-4ad8-a694-be5a88922a24',
				code: 'NO_SUCH_USER',
				status: 404,
			});
		});

		const elNotFound = mount(withProviders(createElement(PakkiUserPage, { acct: 'missing' })));
		await flushAsync();
		expect(elNotFound.querySelector('[data-pakki-result="notFound"]')).not.toBeNull();

		let failNext = true;
		installRuntimeMock((endpoint) => {
			if (endpoint === 'users/detail') {
				if (failNext) throw new Error('Network failure');
				return {
					user: makeUserDetailed({
						id: 'u-del',
						username: 'sys.bot',
						name: 'Recovered User',
						isSuspended: true,
						movedTo: 'u-new',
						isDeleted: true,
					} as Partial<Misskey.entities.UserDetailed>),
					notes: [],
					mediaNotes: null,
					featuredNotes: null,
				};
			}
			return [];
		});

		const elErr = mount(withProviders(createElement(PakkiUserPage, { acct: 'sys.bot' })));
		await flushAsync();
		const errBox = elErr.querySelector('[data-pakki-result="error"]');
		expect(errBox).not.toBeNull();

		failNext = false;
		const retryBtn = errBox?.querySelector('button');
		expect(retryBtn).not.toBeNull();
		await act(async () => { clickEl(retryBtn); });
		await flushAsync();

		expect(elErr.textContent).toContain('Recovered User');
		expect(elErr.querySelector('[data-pakki-user-suspended-notice="true"]')).not.toBeNull();
		expect(elErr.querySelector('[data-pakki-user-deleted-notice="true"]')).not.toBeNull();
	});
});

describe('PakkiUserHomeTab profile header, memo, moderation, bio, birthday, stats, pinned notes', () => {
	it('computes timezone-safe age and leap-day birthdays without DST off-by-one', () => {
		expect(calcPakkiUserAge('1995-05-01', new Date(2026, 4, 1, 0, 5))).toBe(31);
		expect(calcPakkiUserAge('1995-05-01', new Date(2026, 3, 30, 23, 55))).toBe(30);
		expect(isPakkiUserBirthday('1995-05-01', new Date(2026, 4, 1, 1, 0))).toBe(true);
		expect(isPakkiUserBirthday('1995-05-01', new Date(2026, 3, 30, 23, 59))).toBe(false);
		expect(isPakkiUserBirthday('2000-02-29', new Date(2026, 2, 1, 12, 0))).toBe(true);
		expect(isPakkiUserBirthday('2000-02-29', new Date(2024, 2, 1, 12, 0))).toBe(false);
	});

	it('triggers birthday confetti only once per user mount, renders PakkiOmit bio, fields, verifiedLinks, roles, DM & menu actions', async () => {
		const today = new Date();
		const yyyy = today.getFullYear() - 25;
		const mm = String(today.getMonth() + 1).padStart(2, '0');
		const dd = String(today.getDate()).padStart(2, '0');
		const birthdayStr = `${yyyy}-${mm}-${dd}`;

		const pinnedNote = makeNote({ id: 'pinned-1', text: 'Pinned hello world' });
		const targetUser = makeUserDetailed({
			id: 'u-target',
			username: 'carol',
			name: 'Carol',
			location: 'Tokyo',
			birthday: birthdayStr,
			description: 'Long bio line\n'.repeat(20),
			fields: [
				{ name: 'Site', value: 'https://carol.example' },
				{ name: 'Bio', value: 'Maker' },
			],
			verifiedLinks: ['https://carol.example'],
			roles: [{
				id: 'role-1',
				name: 'Contributor',
				color: '#31748f',
				iconUrl: null,
				description: 'Core contributor',
				isModerator: false,
				isAdministrator: false,
				displayOrder: 1,
			}],
			pinnedNoteIds: [pinnedNote.id],
			pinnedNotes: [pinnedNote],
			isFollowed: false,
			followingVisibility: 'public',
			followersVisibility: 'private',
		});

		installRuntimeMock(() => []);

		const openUserMenu = vi.fn(async (
			_anchor: HTMLElement | null,
			_u: Misskey.entities.UserDetailed,
			onMutated?: (patch: Partial<Misskey.entities.UserDetailed>) => void,
		) => {
			onMutated?.({ isFollowed: true });
		});

		const tb = makeTestBridge({}, { openUserMenu });
		const el = mount(withProviders(
			createElement(PakkiUserHomeTab, { user: targetUser, disableNotes: true }),
			{ bridge: tb.bridge },
		));
		await flushAsync();

		// Birthday confetti fires once on mount
		expect(tb.triggerConfetti).toHaveBeenCalledTimes(1);
		expect(el.querySelector('[data-pakki-user-birthday="true"]')?.textContent).toContain(`${yyyy}/${mm}/${dd}`);

		// Bio wrapped in PakkiOmit + verified link + role + location + pinned note ingested
		expect(el.querySelector('[data-pakki-user-description="true"]')).not.toBeNull();
		expect(el.querySelector('[data-pakki-verified-link="true"]')).not.toBeNull();
		expect(el.querySelector('[data-pakki-user-roles="true"]')?.textContent).toContain('Contributor');
		expect(el.textContent).toContain('Tokyo');
		expect(el.textContent).toContain('Pinned hello world');
		expect(getPakkiNote('pinned-1')?.text).toBe('Pinned hello world');

		// Visibility-gated stats: notes + following visible, followers hidden (private)
		const notesStat = el.querySelector('[data-pakki-user-stat="notes"]') as HTMLAnchorElement | null;
		const followingStat = el.querySelector('[data-pakki-user-stat="following"]') as HTMLAnchorElement | null;
		const followersStat = el.querySelector('[data-pakki-user-stat="followers"]');
		expect(notesStat?.getAttribute('href')).toBe('/@carol/notes');
		expect(followingStat?.getAttribute('href')).toBe('/@carol/following');
		expect(followersStat).toBeNull();

		// DM button present and navigates to /chat/user/u-target
		const dmBtn = el.querySelector('[data-pakki-user-dm-button="true"]') as HTMLAnchorElement | null;
		expect(dmBtn?.getAttribute('href')).toBe('/chat/user/u-target');
		act(() => { clickEl(dmBtn); });
		expect(tb.navigate).toHaveBeenCalledWith('/chat/user/u-target');

		expect(el.querySelector('[data-pakki-user-edit-profile="true"]')).toBeNull();

		expect(el.querySelector('[data-pakki-user-follows-you="true"]')).toBeNull();
		const menuBtn = el.querySelector('[data-pakki-user-menu-button="true"]') as HTMLButtonElement | null;
		await act(async () => { clickEl(menuBtn); });
		expect(openUserMenu).toHaveBeenCalledTimes(1);
		expect(openUserMenu.mock.calls[0]?.[0]).toBe(menuBtn);
		expect(openUserMenu.mock.calls[0]?.[1]?.id).toBe('u-target');
		expect(openUserMenu).toHaveBeenCalledWith(menuBtn, targetUser, expect.any(Function), 'chat');
		expect(el.querySelector('[data-pakki-user-follows-you="true"]')).not.toBeNull();
		expect(tb.triggerConfetti).toHaveBeenCalledTimes(1);
	});

	it('keeps the menu chat fallback when the local chat shortcut is unavailable', async () => {
		installRuntimeMock(() => []);
		const openUserMenu = vi.fn(async () => {});
		const tb = makeTestBridge({
			user: { ...DEFAULT_SNAPSHOT_USER, chatAvailable: false, chatAvailability: 'unavailable' },
		}, { openUserMenu });
		const user = makeUserDetailed();
		const el = mount(withProviders(createElement(PakkiUserHomeTab, { user, disableNotes: true }), { bridge: tb.bridge }));
		expect(el.querySelector('[data-pakki-user-dm-button]')).toBeNull();
		const menu = el.querySelector('[data-pakki-user-menu-button]');
		await act(async () => { clickEl(menu); });
		expect(openUserMenu).toHaveBeenCalledWith(menu, user, expect.any(Function), undefined);
	});

	it('renders edit profile link for self and guards memo save/revert & moderator note saving', async () => {
		let shouldFailMemo = true;
		const selfUser = makeUserDetailed({
			id: 'me-1',
			username: 'viewer',
			name: 'Viewer',
			memo: 'Initial memo',
			moderationNote: 'Mod info',
		});

		const { apiCalls } = installRuntimeMock((endpoint) => {
			if (endpoint === 'users/update-memo') {
				if (shouldFailMemo) throw new Error('Memo save failed');
				return undefined;
			}
			if (endpoint === 'admin/update-user-note') return undefined;
			return [];
		});

		const openUserMenu = vi.fn(async () => {});
		const tb = makeTestBridge({ user: { ...DEFAULT_SNAPSHOT_USER, isModerator: true } }, { openUserMenu });
		const el = mount(withProviders(
			createElement(PakkiUserHomeTab, { user: selfUser, disableNotes: true }),
			{ bridge: tb.bridge },
		));
		await flushAsync();

		const editLink = el.querySelector('[data-pakki-user-edit-profile="true"]') as HTMLAnchorElement | null;
		expect(editLink?.getAttribute('href')).toBe('/settings/profile');
		act(() => { clickEl(editLink); });
		expect(tb.navigate).toHaveBeenCalledWith('/settings/profile');
		const menu = el.querySelector('[data-pakki-user-menu-button="true"]');
		await act(async () => { clickEl(menu); });
		expect(openUserMenu).toHaveBeenCalledWith(menu, selfUser, expect.any(Function), 'editProfile');
		expect(el.querySelector('[data-pakki-user-dm-button="true"]')).toBeNull();
		expect(el.querySelector('[data-pakki-follow-btn="true"]')).toBeNull();

		const modBanner = el.querySelector('[data-pakki-user-moderation-banner="true"]');
		const modTextarea = modBanner?.querySelector('textarea') as HTMLTextAreaElement | null;
		expect(modTextarea?.value).toBe('Mod info');
		act(() => { if (modTextarea) setInputVal(modTextarea, 'Mod updated'); });
		const modSaveBtn = Array.from(modBanner?.querySelectorAll('button') ?? []).find((b) => b.textContent?.includes('Save'));
		await act(async () => { clickEl(modSaveBtn); });
		await flushAsync();
		expect(apiCalls.filter((c) => c.endpoint === 'admin/update-user-note').at(-1)?.params).toEqual({
			userId: 'me-1',
			text: 'Mod updated',
		});

		const memoBox = el.querySelector('[data-pakki-user-memo="true"]');
		expect(memoBox?.getAttribute('data-dirty')).toBe('false');
		const memoTextarea = memoBox?.querySelector('textarea') as HTMLTextAreaElement;

		act(() => { setInputVal(memoTextarea, 'Edited memo'); });
		expect(memoBox?.getAttribute('data-dirty')).toBe('true');

		const saveBtn = el.querySelector('[data-testid="pakki-memo-save"]') as HTMLButtonElement | null;
		const revertBtn = el.querySelector('[data-testid="pakki-memo-revert"]') as HTMLButtonElement | null;
		expect(saveBtn).not.toBeNull();
		expect(revertBtn).not.toBeNull();

		await act(async () => { clickEl(saveBtn); });
		await flushAsync();
		expect(memoTextarea.value).toBe('Edited memo');
		expect(memoBox?.getAttribute('data-dirty')).toBe('true');

		const okDialogBtn = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('OK'));
		act(() => { clickEl(okDialogBtn); });
		act(() => { clickEl(revertBtn); });
		expect(memoTextarea.value).toBe('Initial memo');
		expect(memoBox?.getAttribute('data-dirty')).toBe('false');

		shouldFailMemo = false;
		act(() => { setInputVal(memoTextarea, 'Saved memo'); });
		const saveBtn2 = el.querySelector('[data-testid="pakki-memo-save"]') as HTMLButtonElement | null;
		await act(async () => { clickEl(saveBtn2); });
		await flushAsync();
		expect(apiCalls.filter((c) => c.endpoint === 'users/update-memo').at(-1)?.params).toEqual({
			userId: 'me-1',
			memo: 'Saved memo',
		});
		expect(memoBox?.getAttribute('data-dirty')).toBe('false');
	});
});

describe('PakkiUserPage tab gestures', () => {
	function touchForDeck(deck: HTMLElement) {
		const swiper = deck.parentElement!;
		Object.defineProperty(swiper, 'clientWidth', { value: 390 });
		return (type: string, x: number, target: Element = swiper) => {
			const ev = new window.Event(type, { bubbles: true });
			const touches = [{ screenX: x, screenY: 200, clientX: x }];
			Object.assign(ev, { touches: type === 'touchend' ? [] : touches, changedTouches: touches });
			act(() => { target.dispatchEvent(ev); });
		};
	}

	async function openTabs(motion: boolean, enableHorizontalSwipe = true) {
		vi.useFakeTimers();
		setPakkiMotionEnabledGetter(() => motion);
		const { bridge, navigate } = makeTestBridge({ viewport: 'mobile', animation: true, enableHorizontalSwipe });
		const { apiCalls } = installRuntimeMock(endpoint => {
			if (endpoint === 'users/detail') {
				return { user: makeUserDetailed(), notes: [makeNote()], mediaNotes: null, featuredNotes: null };
			}
			if (endpoint === 'users/notes') return [makeNote()];
			return [];
		});
		const host = mount(withProviders(createElement(PakkiUserPage, { acct: 'alice' }), { bridge }));
		host.style.overflowY = 'auto';
		await flushAsync();
		const deck = host.querySelector<HTMLElement>('[data-pakki-user-deck="overview"]');
		expect(deck).not.toBeNull();
		const touch = touchForDeck(deck!);
		const visible = () => Array.from(host.querySelectorAll<HTMLElement>('[data-pakki-user-pane][data-visible="true"]'), pane => pane.dataset.pakkiUserPane);
		const scrollTo = (top: number) => act(() => {
			host.scrollTop = top;
			host.dispatchEvent(new window.Event('scroll'));
		});
		return { host, deck: deck!, touch, visible, navigate, scrollTo, apiCalls };
	}

	it('prepares the adjacent feed from the same first page and tracks the header until cancellation', async () => {
		const { host, deck, touch, navigate, apiCalls } = await openTabs(true);
		expect(deck.querySelector('[data-pakki-user-pane="notes"]')).not.toBeNull();
		expect(apiCalls.filter(call => call.endpoint === 'users/detail')).toHaveLength(1);
		expect(apiCalls.filter(call => call.endpoint === 'users/notes' && call.params.withRenotes === true)).toHaveLength(0);
		expect(apiCalls.filter(call => call.endpoint === 'users/notes' && call.params.withRenotes === false)).toHaveLength(0);
		expect(apiCalls.filter(call => call.endpoint === 'users/notes' && call.params.withFiles === true)).toHaveLength(0);
		expect(apiCalls.some(call => call.endpoint === 'users/clips' || call.endpoint === 'users/lists/list')).toBe(false);
		const indicator = host.querySelector<HTMLElement>('[data-pakki-tab-indicator]')!;
		const buttons = indicator.parentElement!.querySelectorAll('button');
		Object.defineProperties(buttons[0], { offsetLeft: { value: 4 }, offsetWidth: { value: 70 } });
		Object.defineProperties(buttons[1], { offsetLeft: { value: 78 }, offsetWidth: { value: 80 } });
		touch('touchstart', 302);
		touch('touchmove', 99);
		expect(indicator.style.getPropertyValue('--pan-left')).toBe('41px');
		expect(indicator.style.getPropertyValue('--pan-width')).toBe('75px');
		touch('touchmove', 300);
		expect(deck.style.getPropertyValue('--pan-x')).toBe('0px');
		expect(deck.hasAttribute('data-dragging')).toBe(true);
		expect(indicator.style.getPropertyValue('--pan-left')).toBe('4px');
		expect(indicator.style.getPropertyValue('--pan-width')).toBe('70px');
		touch('touchmove', 296);
		expect(parseFloat(deck.style.getPropertyValue('--pan-x'))).toBeCloseTo(-2 / 3);
		touch('touchcancel', 296);
		expect(deck.hasAttribute('data-dragging')).toBe(false);
		expect(indicator.hasAttribute('data-panning')).toBe(false);
		expect(navigate).not.toHaveBeenCalled();
		act(() => clickEl(host.querySelector('button .ti-paperclip')));
		await flushAsync();
		act(() => vi.advanceTimersByTime(450));
		expect(host.querySelector('[data-pakki-user-pane="clips"][data-visible="true"]')).not.toBeNull();
		expect(apiCalls.filter(call => call.endpoint === 'users/show')).toHaveLength(0);
		expect(apiCalls.filter(call => call.endpoint === 'users/detail')).toHaveLength(1);
	});

	it('slides only the nested filter under the finger and leaves profile navigation on the profile card', async () => {
		const { deck, touch, visible, navigate } = await openTabs(true);
		const overview = deck.querySelector<HTMLElement>('[data-pakki-user-pane="overview"] [data-pakki-user-notes-feed]')!;
		const notes = deck.querySelector<HTMLElement>('[data-pakki-user-pane="notes"] [data-pakki-user-notes-feed]')!;
		const inner = overview.querySelector<HTMLElement>('[data-pakki-user-notes-deck="all"]')!;
		const slide = touchForDeck(inner);
		const origin = inner.querySelector('[data-pakki-user-notes-pane="all"]')!;
		slide('touchstart', 280, origin);
		slide('touchmove', 105, origin);
		expect(inner.style.getPropertyValue('--pan-x')).toBe('-167px');
		expect(inner.querySelector('[data-pakki-user-notes-pane="files"][data-visible="true"]')).not.toBeNull();
		expect(overview.querySelector('[data-pakki-tab-indicator][data-panning]')).not.toBeNull();
		expect(notes.querySelector('[data-pakki-tab-indicator][data-panning]')).toBeNull();
		expect(visible()).toEqual(['overview']);
		expect(deck.style.getPropertyValue('--pan-x')).toBe('');
		slide('touchend', 105, origin);
		await flushAsync();
		act(() => vi.advanceTimersByTime(450));
		expect(overview.dataset.pakkiUserNotesFeed).toBe('files');
		expect(inner.dataset.pakkiUserNotesDeck).toBe('files');
		expect(navigate).not.toHaveBeenCalled();

		const card = deck.querySelector('[data-pakki-user-profile-card]')!;
		touch('touchstart', 280, card);
		touch('touchmove', 105, card);
		touch('touchend', 105, card);
		await flushAsync();
		act(() => vi.advanceTimersByTime(450));
		expect(visible()).toEqual(['notes']);
		expect(notes.dataset.pakkiUserNotesFeed).toBe('all');
		const filters = notes.querySelector<HTMLElement>('[data-pakki-user-notes-deck]')!;
		const swipe = touchForDeck(filters);
		for (const next of ['notes', 'featured']) {
			const current = filters.querySelector('[data-current="true"]')!;
			swipe('touchstart', 105, current);
			swipe('touchmove', 280, current);
			expect(filters.style.getPropertyValue('--pan-x')).toBe('167px');
			expect(visible()).toEqual(['notes']);
			swipe('touchend', 280, current);
			await flushAsync();
			act(() => vi.advanceTimersByTime(450));
			expect(filters.dataset.pakkiUserNotesDeck).toBe(next);
		}
		expect(navigate).toHaveBeenCalledExactlyOnceWith('/@alice/notes', { mode: 'replace' });
	});

	it.each([
		{ filter: 'featured', button: 0, from: 105, to: 280, next: 'overview', path: '/@alice' },
		{ filter: 'files', button: 3, from: 280, to: 105, next: 'reactions', path: '/@alice/reactions' },
	])('hands an outward swipe from $filter to $next and preserves the filter on cancellation', async ({ filter, button, from, to, next, path }) => {
		const { host, deck, visible, navigate, scrollTo } = await openTabs(true);
		const settle = async () => {
			await flushAsync();
			act(() => vi.advanceTimersByTime(450));
		};
		act(() => clickEl(host.querySelector('button .ti-pencil')));
		await settle();
		const feed = deck.querySelector<HTMLElement>('[data-pakki-user-pane="notes"] [data-pakki-user-notes-feed]')!;
		const tabs = feed.querySelector('[data-pakki-tab-indicator]')!.parentElement!;
		act(() => clickEl(tabs.querySelectorAll('button')[button]));
		await settle();
		const inner = feed.querySelector<HTMLElement>('[data-pakki-user-notes-deck]')!;
		expect(inner.dataset.pakkiUserNotesDeck).toBe(filter);
		const swipe = touchForDeck(inner);
		const origin = inner.querySelector('[data-current="true"]')!;
		navigate.mockClear();
		scrollTo(135);
		const drag = async (finish: string) => {
			swipe('touchstart', from, origin);
			swipe('touchmove', to, origin);
			expect(deck.style.getPropertyValue('--pan-x')).toBe(to > from ? '167px' : '-167px');
			expect(inner.style.getPropertyValue('--pan-x')).toBe('');
			expect(visible()).toContain(next);
			expect(navigate).not.toHaveBeenCalled();
			swipe(finish, to, origin);
			await settle();
		};
		await drag('touchcancel');
		expect(visible()).toEqual(['notes']);
		expect(inner.dataset.pakkiUserNotesDeck).toBe(filter);
		expect(host.scrollTop).toBe(135);
		await drag('touchend');
		expect(visible()).toEqual([next]);
		expect(navigate).toHaveBeenCalledExactlyOnceWith(path, { mode: 'replace' });
	});

	it('keeps the profile still before the filters stick and restores each feed below that point', async () => {
		const { host, deck, scrollTo } = await openTabs(false);
		const inner = deck.querySelector<HTMLElement>('[data-pakki-user-pane="overview"] [data-pakki-user-notes-deck]')!;
		const swiper = inner.parentElement!;
		const stickyBody = swiper.closest<HTMLElement>('[data-sticky-container-header-height]')!;
		stickyBody.dataset.stickyContainerHeaderHeight = '100';
		swiper.getBoundingClientRect = () => new window.DOMRect(0, 600 - host.scrollTop, 390, 900);
		const slide = touchForDeck(inner);
		const change = (from: number, to: number) => {
			slide('touchstart', from);
			slide('touchmove', to);
			slide('touchend', to);
		};

		scrollTo(240);
		change(280, 105);
		expect(inner.dataset.pakkiUserNotesDeck).toBe('files');
		expect(host.scrollTop).toBe(240);
		scrollTo(810);
		change(105, 280);
		expect(inner.dataset.pakkiUserNotesDeck).toBe('all');
		expect(host.scrollTop).toBe(500);
		scrollTo(630);
		change(280, 105);
		expect(host.scrollTop).toBe(810);
		change(105, 280);
		expect(host.scrollTop).toBe(630);
	});

	it('honors disabled swipe gestures without blocking a direct tab selection', async () => {
		const { host, deck, touch, navigate } = await openTabs(true, false);
		touch('touchstart', 280);
		touch('touchmove', 105);
		touch('touchend', 105);
		expect(navigate).not.toHaveBeenCalled();
		const feed = deck.querySelector<HTMLElement>('[data-pakki-user-pane="overview"] [data-pakki-user-notes-feed]')!;
		const inner = feed.querySelector<HTMLElement>('[data-pakki-user-notes-deck]')!;
		const slide = touchForDeck(inner);
		slide('touchstart', 280);
		slide('touchmove', 105);
		expect(inner.style.getPropertyValue('--pan-x')).toBe('');
		slide('touchend', 105);
		expect(feed.dataset.pakkiUserNotesFeed).toBe('all');
		await act(async () => clickEl(feed.querySelector('button[title="Featured"]')));
		expect(feed.dataset.pakkiUserNotesFeed).toBe('featured');
		act(() => clickEl(host.querySelector('button .ti-pencil')));
		expect(deck.dataset.pakkiUserDeck).toBe('notes');
	});

	it('tracks both profile panes during a drag, springs back on a short pull and restores scroll on tab clicks', async () => {
		const { host, deck, touch, visible, navigate, scrollTo } = await openTabs(true);
		scrollTo(360);
		touch('touchstart', 280);
		touch('touchmove', 230);
		expect(visible()).toEqual(['overview', 'notes']);
		expect(deck.style.getPropertyValue('--pan-x')).toBe('-42px');
		expect(deck.querySelector('[data-pakki-user-pane="notes"]')?.hasAttribute('inert')).toBe(true);
		act(() => vi.advanceTimersByTime(160));
		touch('touchend', 230);
		expect(navigate).not.toHaveBeenCalled();
		expect(deck.style.getPropertyValue('--pan-x')).toBe('');
		act(() => vi.advanceTimersByTime(450));
		expect(visible()).toEqual(['overview']);
		expect(host.scrollTop).toBe(360);

		touch('touchstart', 280);
		touch('touchmove', 105);
		touch('touchend', 105);
		await flushAsync();
		expect(navigate).toHaveBeenCalledExactlyOnceWith('/@alice/notes', { mode: 'replace' });
		expect(deck.dataset.pakkiUserDeck).toBe('notes');
		expect(host.scrollTop).toBe(0);
		act(() => vi.advanceTimersByTime(450));
		expect(visible()).toEqual(['notes']);
		scrollTo(120);
		act(() => clickEl(host.querySelector('button .ti-home')));
		expect(navigate).toHaveBeenLastCalledWith('/@alice', { mode: 'replace' });
		expect(visible()).toEqual(['overview', 'notes']);
		expect(host.scrollTop).toBe(360);
		act(() => vi.advanceTimersByTime(450));
		act(() => clickEl(host.querySelector('button .ti-pencil')));
		expect(host.scrollTop).toBe(120);
	});

	it('switches the profile immediately on release without sliding when motion is reduced', async () => {
		const { deck, touch, visible, navigate } = await openTabs(false);
		touch('touchstart', 280);
		touch('touchmove', 105);
		expect(deck.style.getPropertyValue('--pan-x')).toBe('');
		expect(visible()).toEqual(['overview']);
		touch('touchend', 105);
		await flushAsync();
		expect(navigate).toHaveBeenCalledExactlyOnceWith('/@alice/notes', { mode: 'replace' });
		expect(visible()).toEqual(['notes']);
		expect(deck.querySelector('[data-pakki-user-pane="notes"]')?.hasAttribute('inert')).toBe(false);
	});
});

describe('PakkiUserTabs & excluded tab resolution', () => {
	it('resolves excluded, removed, and unknown tabs cleanly to overview and exposes raw when devMode or explicit', () => {
		expect(resolvePakkiUserTab(undefined)).toBe('overview');
		expect(resolvePakkiUserTab('home')).toBe('overview');
		expect(resolvePakkiUserTab('overview')).toBe('overview');
		for (const excluded of [...REMOVED_USER_TABS, ...PAKKI_EXCLUDED_USER_TABS]) {
			expect(resolvePakkiUserTab(excluded)).toBe('overview');
		}
		expect(resolvePakkiUserTab('unknown-tab')).toBe('overview');
		expect(resolvePakkiUserTab('notes')).toBe('notes');
		expect(resolvePakkiUserTab('reactions')).toBe('reactions');
		expect(resolvePakkiUserTab('clips')).toBe('clips');
		expect(resolvePakkiUserTab('lists')).toBe('lists');
		expect(resolvePakkiUserTab('raw')).toBe('raw');
	});

	it('redirects excluded tabs to overview and renders notes, reactions, clips, lists, and raw tabs cleanly', async () => {
		const targetUser = makeUserDetailed({ id: 'u-tabs', username: 'alice', name: 'Alice' });
		const memberUser = makeUserLite({ id: 'u-mem', username: 'member', name: 'Member' });
		const reactedNote = makeNote({ id: 'note-react', text: 'Reacted target note' });

		const { apiCalls } = installRuntimeMock((endpoint, params) => {
			if (endpoint === 'users/detail') {
				return {
					user: targetUser,
					notes: [makeNote({ id: 'n-user-1', text: 'User tab note' })],
					mediaNotes: null,
					featuredNotes: null,
				};
			}
			if (endpoint === 'users/show') return targetUser;
			if (endpoint === 'users/notes' && params.withFiles) return [makeNote({ id: 'n-files-1', text: 'File note' })];
			if (endpoint === 'users/notes') return [makeNote({ id: 'n-user-1', text: 'User tab note' })];
			if (endpoint === 'users/featured-notes') return [makeNote({ id: 'n-feat-1', text: 'Featured user note' })];
			if (endpoint === 'users/reactions') {
				return [{
					id: 'rx-1',
					createdAt: '2026-04-01T12:00:00.000Z',
					user: targetUser,
					type: '❤️',
					note: reactedNote,
				}];
			}
			if (endpoint === 'users/clips') {
				return [{
					id: 'clip-1',
					createdAt: '2026-03-01T00:00:00.000Z',
					lastClippedAt: '2026-04-01T00:00:00.000Z',
					userId: targetUser.id,
					user: targetUser,
					name: 'Alice Bookmarks',
					description: 'Useful posts',
					isPublic: true,
					favoritedCount: 1,
					isFavorited: false,
					notesCount: 7,
				}];
			}
			if (endpoint === 'users/lists/list') {
				return [{
					id: 'list-1',
					createdAt: '2026-03-01T00:00:00.000Z',
					name: 'Friends',
					userIds: [memberUser.id],
					isPublic: true,
				}];
			}
			return [];
		});

		// Excluded tab falls back to overview and replaces URL
		const tbExcluded = makeTestBridge({ fullPath: '/@alice/achievements', devMode: false });
		const elExcluded = mount(withProviders(
			createElement(PakkiUserPage, { acct: 'alice', page: 'achievements' }),
			{ bridge: tbExcluded.bridge },
		));
		await flushAsync();
		expect(elExcluded.querySelector('[data-pakki-user-home-tab="u-tabs"]')).not.toBeNull();
		expect(tbExcluded.navigate).toHaveBeenCalledWith('/@alice', { mode: 'replace' });
		expect(elExcluded.textContent).not.toContain('Raw');

		const elDev = mount(withProviders(
			createElement(PakkiUserPage, { acct: 'alice' }),
			{ bridge: makeTestBridge({ fullPath: '/@alice', devMode: true }).bridge },
		));
		await flushAsync();
		expect(elDev.textContent).toContain('Raw');

		const elRaw = mount(withProviders(
			createElement(PakkiUserPage, { acct: 'alice', page: 'raw' }),
			{ bridge: makeTestBridge({ fullPath: '/@alice/raw', devMode: false }).bridge },
		));
		await flushAsync();
		expect(elRaw.querySelector('[data-pakki-user-tab-panel="raw"]')).not.toBeNull();
		expect(elRaw.textContent).toContain('"u-tabs"');

		const elNotes = mount(withProviders(createElement(PakkiUserTabs, { user: targetUser, tab: 'notes' })));
		await flushAsync();
		const currentNotes = () => elNotes.querySelector('[data-pakki-user-notes-pane][data-current="true"]')?.textContent;
		expect(currentNotes()).toContain('User tab note');
		const featuredSubTab = elNotes.querySelector('button[title="Featured"]');
		await act(async () => { clickEl(featuredSubTab); });
		await flushAsync();
		expect(currentNotes()).toContain('Featured user note');

		const filesSubTab = Array.from(elNotes.querySelectorAll('button')).find((b) => b.textContent?.includes('Files') || b.textContent?.includes('withFiles'));
		await act(async () => { clickEl(filesSubTab); });
		await flushAsync();
		expect(currentNotes()).toContain('File note');
		expect(apiCalls.find((c) => c.endpoint === 'users/notes' && c.params.withFiles)?.params).toMatchObject({
			userId: 'u-tabs',
			withFiles: true,
		});

		const elReactions = mount(withProviders(createElement(PakkiUserTabs, { user: targetUser, tab: 'reactions' })));
		await flushAsync();
		expect(elReactions.querySelector('[data-pakki-user-reaction="rx-1"]')).not.toBeNull();
		expect(elReactions.textContent).toContain('Reacted target note');

		const elClips = mount(withProviders(createElement(PakkiUserTabs, { user: targetUser, tab: 'clips' })));
		await flushAsync();
		expect(elClips.querySelector('[data-pakki-user-clip="clip-1"]')?.textContent).toContain('Alice Bookmarks');

		// Own profile lists calls users/lists/list without userId; other user passes userId
		const elListsOther = mount(withProviders(createElement(PakkiUserTabs, { user: targetUser, tab: 'lists' })));
		await flushAsync();
		expect(elListsOther.querySelector('[data-pakki-user-list-item="list-1"]')?.textContent).toContain('Friends');
		expect(apiCalls.filter((c) => c.endpoint === 'users/lists/list').at(-1)?.params).toEqual({ userId: 'u-tabs' });

		const selfUser = makeUserDetailed({ id: 'me-1', username: 'viewer', name: 'Viewer' });
		mount(withProviders(createElement(PakkiUserTabs, { user: selfUser, tab: 'lists' })));
		await flushAsync();
		expect(apiCalls.filter((c) => c.endpoint === 'users/lists/list').at(-1)?.params).toEqual({});
	});
});

describe('PakkiUserFollowPage pagination, visibility, and states', () => {
	it('paginates following/followers via untilId with IntersectionObserver and Load more fallback, rendering PakkiUserCard', async () => {
		const hostUser = makeUserDetailed({ id: 'u-host', username: 'alice', name: 'Alice' });
		const page1Users = [
			{ id: '0020', createdAt: '2026-04-02T00:00:00.000Z', followeeId: 'u-2', followerId: 'u-host', followee: makeUserDetailed({ id: 'u-2', username: 'bob', name: 'Bob' }) },
			{ id: '0010', createdAt: '2026-04-01T00:00:00.000Z', followeeId: 'u-3', followerId: 'u-host', followee: makeUserDetailed({ id: 'u-3', username: 'carol', name: 'Carol' }) },
		];
		const page2Users = [
			{ id: '0005', createdAt: '2026-03-31T00:00:00.000Z', followeeId: 'u-4', followerId: 'u-host', followee: makeUserDetailed({ id: 'u-4', username: 'dave', name: 'Dave' }) },
		];

		let observerCallback: ((entries: Array<{ isIntersecting: boolean }>) => void) | null = null;
		const OriginalIO = window.IntersectionObserver;
		class MockIntersectionObserver {
			root = null;
			rootMargin = '0px';
			thresholds = [0];
			constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
				observerCallback = cb;
			}
			observe = vi.fn();
			disconnect = vi.fn();
			unobserve = vi.fn();
			takeRecords = vi.fn(() => []);
		}
		window.IntersectionObserver = MockIntersectionObserver as unknown as typeof IntersectionObserver;

		try {
			const { apiCalls } = installRuntimeMock((endpoint, params) => {
				if (endpoint === 'users/show') return hostUser;
				if (endpoint === 'users/following') {
					if (params.untilId === '0010') return page2Users;
					if (params.untilId === '0005') return [];
					return page1Users;
				}
				return [];
			});

			const el = mount(withProviders(createElement(PakkiUserFollowPage, { acct: 'alice', mode: 'following' })));
			await flushAsync();

			expect(el.textContent).toContain('Bob');
			expect(el.textContent).toContain('Carol');
			expect(el.querySelectorAll('[data-pakki-follow-btn="true"]')).toHaveLength(2);

			// Trigger IntersectionObserver pagination -> loads untilId='0010'
			expect(observerCallback).not.toBeNull();
			await act(async () => {
				observerCallback?.([{ isIntersecting: true }]);
			});
			await flushAsync();

			const followingCalls = apiCalls.filter((c) => c.endpoint === 'users/following');
			expect(followingCalls[1]?.params).toMatchObject({ userId: 'u-host', untilId: '0010' });
			expect(el.textContent).toContain('Dave');

			const loadMoreBtn = el.querySelector('[data-pakki-infinite-sentinel="true"] button');
			expect(loadMoreBtn).not.toBeNull();
			await act(async () => { clickEl(loadMoreBtn); });
			await flushAsync();
			expect(apiCalls.filter((c) => c.endpoint === 'users/following')[2]?.params).toMatchObject({ untilId: '0005' });
			expect(el.querySelector('[data-pakki-infinite-sentinel="true"]')).toBeNull();
		} finally {
			window.IntersectionObserver = OriginalIO;
		}
	});

	it('handles private visibility, empty list, and retryable error states on followers mode', async () => {
		const privateFollowersUser = makeUserDetailed({ id: 'u-priv', username: 'priv', followersVisibility: 'private' });
		installRuntimeMock((endpoint) => (endpoint === 'users/show' ? privateFollowersUser : []));
		const elPrivate = mount(withProviders(createElement(PakkiUserFollowPage, { acct: 'priv', mode: 'followers' })));
		await flushAsync();
		expect(elPrivate.querySelector('[data-pakki-follow-private="true"]')).not.toBeNull();

		const publicUser = makeUserDetailed({ id: 'u-pub', username: 'pub', followersVisibility: 'public' });
		let failFollowers = true;
		installRuntimeMock((endpoint) => {
			if (endpoint === 'users/show') return publicUser;
			if (endpoint === 'users/followers') {
				if (failFollowers) throw new Error('Server error');
				return [];
			}
			return [];
		});

		const elErr = mount(withProviders(createElement(PakkiUserFollowPage, { acct: 'pub', mode: 'followers' })));
		await flushAsync();
		const errBox = elErr.querySelector('[data-pakki-result="error"]');
		expect(errBox).not.toBeNull();

		failFollowers = false;
		await act(async () => { clickEl(errBox?.querySelector('button')); });
		await flushAsync();
		expect(elErr.querySelector('[data-pakki-result="empty"]')).not.toBeNull();
	});

	it('restores second-page profile notes synchronously on history back via savedProfiles without collapsing to loader', async () => {
		const prevState = window.history.state;
		try {
			window.history.replaceState({ pakkiKey: '/@alice#1' }, '');
			const alice = makeUserDetailed({ id: 'u-alice', username: 'alice', name: 'Alice' });
			const page1Notes = Array.from({ length: 6 }, (_, i) => ({
				id: `n-${String(30 - i).padStart(3, '0')}`,
				createdAt: '2026-01-01T00:00:00.000Z',
				userId: alice.id,
				user: alice,
				text: `Page1 post ${i}`,
				visibility: 'public' as const,
				reactionAcceptance: null,
				reactionEmojis: {},
				reactions: {},
				renoteCount: 0,
				reactionCount: 0,
				repliesCount: 0,
				files: [],
				fileIds: [],
			}));
			const page2Note = {
				...page1Notes[0]!,
				id: 'n-005',
				text: 'Second-page deep profile post',
			};
			let holdReturnRequests = false;
			const pendingUserShow = Promise.withResolvers<Misskey.entities.UserDetailed>();
			const pendingNotesFetch = Promise.withResolvers<Misskey.entities.Note[]>();

			installRuntimeMock((endpoint, params) => {
				if (endpoint === 'users/detail') {
					return {
						user: alice,
						notes: Array.from({ length: 10 }, (_, i) => ({
							...page1Notes[0]!,
							id: `n-${String(30 - i).padStart(3, '0')}`,
							text: `Page1 post ${i}`,
						})),
						mediaNotes: null,
						featuredNotes: null,
					};
				}
				if (endpoint === 'users/show') {
					return holdReturnRequests ? pendingUserShow.promise : alice;
				}
				if (endpoint === 'users/notes') {
					if (holdReturnRequests) return pendingNotesFetch.promise;
					if ((params as { untilId?: string }).untilId) return [page2Note];
					const lim = (params as { limit?: number }).limit ?? 10;
					return Array.from({ length: lim }, (_, i) => ({
						...page1Notes[0]!,
						id: `n-${String(30 - i).padStart(3, '0')}`,
						text: `Page1 post ${i}`,
					}));
				}
				return [];
			});

			const savedProfiles = new Map<string, PakkiUserProfileReturn>();
			const { bridge } = makeTestBridge({ fullPath: '/@alice', enableInfiniteScroll: false });
			const host = mount(withProviders(createElement(PakkiUserPage, { acct: 'alice', savedProfiles }), { bridge }));
			const root = roots.at(-1)!;
			await flushAsync();
			expect(host.textContent).toContain('Page1 post 0');

			const loadMoreBtn = host.querySelector<HTMLButtonElement>('[data-pakki-infinite-sentinel="true"] button');
			expect(loadMoreBtn).not.toBeNull();
			await act(async () => { clickEl(loadMoreBtn); });
			await flushAsync();
			expect(host.querySelector('[data-virtual-list]')?.getAttribute('data-total-items')).toBe('11');

			// Navigate away to note detail: unmounts PakkiUserPage and snapshots into savedProfiles.
			act(() => {
				window.history.replaceState({ pakkiKey: '/notes/n-005#2' }, '');
				root.render(createElement('div', null, 'detail'));
			});
			expect(savedProfiles.size).toBe(1);

			// Return via history back while network requests are still pending: must restore all 11 items synchronously on Frame 0!
			holdReturnRequests = true;
			act(() => {
				window.history.replaceState({ pakkiKey: '/@alice#1' }, '');
				root.render(withProviders(createElement(PakkiUserPage, { acct: 'alice', savedProfiles }), { bridge }));
			});
			expect(host.querySelector('[data-pakki-user-profile-card="u-alice"]')).not.toBeNull();
			expect(host.querySelector('[data-virtual-list]')?.getAttribute('data-total-items')).toBe('11');

			await act(async () => {
				pendingUserShow.resolve(alice);
				pendingNotesFetch.resolve([]);
			});
		} finally {
			window.history.replaceState(prevState, '');
		}
	});

	it('restores other-user profiles synchronously on back after tab replaceState, reactions tab browse, IDN/mixed-case/localHost acct, and follow cache bump without showing PakkiLoading', async () => {
		const prevState = window.history.state;
		try {
			// 1. Remote IDN / mixed-case user entered via Unicode @mention + tab replaceState + follow cache bump
			const remoteBob = makeUserDetailed({
				id: 'u-remote-bob',
				username: 'bob',
				host: 'xn--wgv71a119e.jp',
				name: 'Remote Bob',
				isFollowing: false,
				isLocked: false,
				publicReactions: true,
			});
			const bobNote = makeNote({
				id: 'n-bob-1',
				userId: remoteBob.id,
				user: remoteBob,
				text: 'Remote Bob note 1',
			});
			const bobReactedNote = makeNote({
				id: 'n-bob-rx-1',
				userId: remoteBob.id,
				user: remoteBob,
				text: 'Remote Bob reacted post',
			});

			let holdReturnRequests = false;
			const heldUserShow = Promise.withResolvers<Misskey.entities.UserDetailed>();
			const heldNotes = Promise.withResolvers<Misskey.entities.Note[]>();
			const heldReactions = Promise.withResolvers<unknown[]>();

			installRuntimeMock((endpoint) => {
				if (endpoint === 'users/detail') {
					return {
						user: remoteBob,
						notes: [bobNote],
						mediaNotes: null,
						featuredNotes: null,
					};
				}
				if (endpoint === 'users/show') {
					return holdReturnRequests ? heldUserShow.promise : remoteBob;
				}
				if (endpoint === 'users/notes') {
					return holdReturnRequests ? heldNotes.promise : [bobNote];
				}
				if (endpoint === 'users/reactions') {
					return holdReturnRequests ? heldReactions.promise : [{
						id: 'rx-bob-1',
						createdAt: '2026-04-01T12:00:00.000Z',
						user: remoteBob,
						type: '❤️',
						note: bobReactedNote,
					}];
				}
				if (endpoint === 'following/create') {
					invalidatePakkiTimelineCache();
					return { ...remoteBob, isFollowing: true };
				}
				return [];
			});

			const savedProfiles = new Map<string, PakkiUserProfileReturn>();
			let currentPath = '/@Bob@日本語.jp';
			const tb = makeTestBridge({ fullPath: currentPath, alwaysConfirmFollow: false, enableInfiniteScroll: false }, {
				navigate: (nextPath, opts) => {
					currentPath = nextPath;
					const curIdx = (window.history.state as { pakkiNavIdx?: number } | null)?.pakkiNavIdx ?? 1;
					if (opts?.mode === 'replace') {
						window.history.replaceState({ pakkiKey: `${nextPath}#replaced`, pakkiNavIdx: curIdx }, '');
						window.dispatchEvent(new window.Event('pakki:history-key-change'));
					} else {
						window.history.pushState({ pakkiKey: `${nextPath}#pushed`, pakkiNavIdx: curIdx + 1 }, '');
					}
					tb.emitSnapshot({ fullPath: nextPath });
				},
			});

			window.history.replaceState({ pakkiKey: '/@Bob@日本語.jp#initial', pakkiNavIdx: 1 }, '');
			const host = mount(withProviders(
				createElement(PakkiUserPage, { acct: 'Bob@日本語.jp', savedProfiles }),
				{ bridge: tb.bridge },
			));
			const root = roots.at(-1)!;
			await flushAsync();
			expect(host.textContent).toContain('Remote Bob note 1');

			// Follow Bob on his profile (bumps timelineCacheVersion via following/create)
			const followBtn = host.querySelector<HTMLButtonElement>('[data-pakki-follow-btn="true"]');
			expect(followBtn).not.toBeNull();
			await act(async () => { clickEl(followBtn); });
			await flushAsync();

			// Switch to Reactions tab (triggers navigate with mode: 'replace' -> mutates pakkiKey!)
			const reactionsTabBtn = Array.from(host.querySelectorAll('button')).find((b) => b.querySelector('.ti-mood-happy'));
			expect(reactionsTabBtn).not.toBeUndefined();
			await act(async () => { clickEl(reactionsTabBtn); });
			await flushAsync();
			expect(host.querySelector('[data-pakki-user-reaction="rx-bob-1"]')).not.toBeNull();
			const replacedHistoryKey = (window.history.state as { pakkiKey?: string }).pakkiKey!;
			expect(replacedHistoryKey).toContain('#replaced');

			// Click into a note detail page -> unmounts PakkiUserPage
			act(() => {
				window.history.replaceState({ pakkiKey: '/notes/n-bob-rx-1#detail', pakkiNavIdx: 2 }, '');
				tb.emitSnapshot({ fullPath: '/notes/n-bob-rx-1' });
				root.render(createElement('div', null, 'note-detail'));
			});
			expect(savedProfiles.has(replacedHistoryKey)).toBe(true);

			// Press Back while all network endpoints are stalled: Frame 0 must render zero PakkiLoading spinners!
			holdReturnRequests = true;
			act(() => {
				window.history.replaceState({ pakkiKey: replacedHistoryKey, pakkiNavIdx: 1 }, '');
				tb.emitSnapshot({ fullPath: currentPath });
				root.render(withProviders(
					createElement(PakkiUserPage, { acct: 'Bob@日本語.jp', page: 'reactions', savedProfiles }),
					{ bridge: tb.bridge },
				));
			});
			expect(host.querySelector('[role="status"]')).toBeNull();
			expect(host.querySelector('[data-pakki-user-reaction="rx-bob-1"]')).not.toBeNull();
			expect(host.textContent).toContain('Remote Bob reacted post');

			await act(async () => {
				heldUserShow.resolve({ ...remoteBob, isFollowing: true });
				heldNotes.resolve([bobNote]);
				heldReactions.resolve([]);
			});

			// 2. Explicit localHost URL (/@charlie@example.com where users/show returns host: null)
			holdReturnRequests = false;
			const localCharlie = makeUserDetailed({ id: 'u-charlie', username: 'charlie', host: null, name: 'Local Charlie' });
			const charlieNote = makeNote({ id: 'n-charlie-1', userId: localCharlie.id, user: localCharlie, text: 'Charlie local post' });
			const heldCharlieShow = Promise.withResolvers<Misskey.entities.UserDetailed>();
			const heldCharlieNotes = Promise.withResolvers<Misskey.entities.Note[]>();
			installRuntimeMock((endpoint) => {
				if (endpoint === 'users/detail') {
					return { user: localCharlie, notes: [charlieNote], mediaNotes: null, featuredNotes: null };
				}
				if (endpoint === 'users/show') return holdReturnRequests ? heldCharlieShow.promise : localCharlie;
				if (endpoint === 'users/notes') return holdReturnRequests ? heldCharlieNotes.promise : [charlieNote];
				return [];
			});

			window.history.replaceState({ pakkiKey: '/@charlie@example.com#10', pakkiNavIdx: 1 }, '');
			const tbLocal = makeTestBridge({ fullPath: '/@charlie@example.com', localHost: 'example.com', enableInfiniteScroll: false });
			act(() => {
				root.render(withProviders(
					createElement(PakkiUserPage, { acct: 'charlie@example.com', savedProfiles }),
					{ bridge: tbLocal.bridge },
				));
			});
			await flushAsync();
			expect(host.textContent).toContain('Charlie local post');

			act(() => {
				window.history.replaceState({ pakkiKey: '/notes/n-charlie-1#11', pakkiNavIdx: 2 }, '');
				root.render(createElement('div', null, 'charlie-note-detail'));
			});

			holdReturnRequests = true;
			act(() => {
				window.history.replaceState({ pakkiKey: '/@charlie@example.com#10', pakkiNavIdx: 1 }, '');
				root.render(withProviders(
					createElement(PakkiUserPage, { acct: 'charlie@example.com', savedProfiles }),
					{ bridge: tbLocal.bridge },
				));
			});
			expect(host.querySelector('[role="status"]')).toBeNull();
			expect(host.querySelector('[data-pakki-user-profile-card="u-charlie"]')).not.toBeNull();
			expect(host.textContent).toContain('Charlie local post');

			await act(async () => {
				heldCharlieShow.resolve(localCharlie);
				heldCharlieNotes.resolve([charlieNote]);
			});
		} finally {
			window.history.replaceState(prevState, '');
		}
	});

	it('preserves oldest sort order across profile note drill-down and continues loading newer-direction pages on Back', async () => {
		const prevState = window.history.state;
		const alice = makeUserDetailed({ id: 'u-alice-order', username: 'aliceorder', name: 'Alice Order' });
		const oldestBatch1 = Array.from({ length: 10 }, (_, idx) => makeNote({
			id: `n-ord-${String(idx + 1).padStart(2, '0')}`,
			user: alice,
			text: `Oldest post ${idx + 1}`,
		}));
		const oldestBatch2 = [makeNote({
			id: 'n-ord-11',
			user: alice,
			text: 'Oldest post 11 after Back',
		})];

		const notesCalls: Array<Record<string, unknown>> = [];
		setPakkiApiRuntime({
			request: vi.fn(async (endpoint: string, params?: Record<string, unknown>) => {
				if (endpoint === 'users/detail') return { user: alice, notes: [...oldestBatch1].reverse(), mediaNotes: null, featuredNotes: null };
				if (endpoint === 'users/show') return alice;
				if (endpoint === 'users/notes') {
					notesCalls.push(params ?? {});
					if (params?.sinceId === 'n-ord-10') return oldestBatch2;
					if (params?.sinceId === '0') return oldestBatch1;
					return [...oldestBatch1].reverse();
				}
				return [];
			}),
		} as unknown as PakkiApiRuntime);

		const savedProfiles = new Map<string, PakkiUserProfileReturn>();
		const profileKey = '/@aliceorder/notes#ord-1';
		const tb = makeTestBridge({ fullPath: '/@aliceorder/notes', enableInfiniteScroll: false });

		try {
			window.history.replaceState({ pakkiKey: profileKey, pakkiNavIdx: 1 }, '');
			const host = mount(withProviders(
				createElement(PakkiUserPage, { acct: 'aliceorder', page: 'notes', savedProfiles }),
				{ bridge: tb.bridge },
			));
			const root = roots.at(-1)!;
			await flushAsync();

			const findActiveSortCombobox = () => Array.from(host.querySelectorAll<HTMLElement>('[data-pakki-pagination-control] [role="combobox"]'))
				.find((el) => !el.closest('[inert]'));
			const sortTrigger = findActiveSortCombobox();
			expect(sortTrigger).toBeDefined();
			await act(async () => {
				sortTrigger?.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
			});
			await flushAsync();

			const oldestOption = Array.from(window.document.querySelectorAll<HTMLElement>('[role="option"]'))
				.find((b) => /oldest/i.test((b.textContent ?? '').trim()));
			expect(oldestOption).toBeDefined();
			await act(async () => { clickEl(oldestOption); });
			await flushAsync();

			expect(notesCalls.some((p) => p.sinceId === '0')).toBe(true);

			act(() => {
				window.history.replaceState({ pakkiKey: '/notes/n-ord-05#detail', pakkiNavIdx: 2 }, '');
				tb.emitSnapshot({ fullPath: '/notes/n-ord-05' });
				root.render(createElement('div', null, 'detail'));
			});

			const callsBeforeBack = notesCalls.length;
			act(() => {
				window.history.replaceState({ pakkiKey: profileKey, pakkiNavIdx: 1 }, '');
				tb.emitSnapshot({ fullPath: '/@aliceorder/notes' });
				root.render(withProviders(
					createElement(PakkiUserPage, { acct: 'aliceorder', page: 'notes', savedProfiles }),
					{ bridge: tb.bridge },
				));
			});
			await flushAsync();

			expect(notesCalls.length).toBe(callsBeforeBack);
			expect(findActiveSortCombobox()?.textContent).toMatch(/oldest/i);

			const loadMoreBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-pakki-infinite-sentinel] button'))
				.find((b) => !b.closest('[inert]'));
			expect(loadMoreBtn).toBeDefined();
			await act(async () => { clickEl(loadMoreBtn); });
			await flushAsync();

			expect(notesCalls.at(-1)?.sinceId).toBe('n-ord-10');
			const activeVirtualList = Array.from(host.querySelectorAll<HTMLElement>('[data-virtual-list]'))
				.find((el) => !el.closest('[inert]'));
			expect(activeVirtualList?.getAttribute('data-total-items')).toBe('11');
			expect(getPakkiNote('n-ord-11')?.text).toBe('Oldest post 11 after Back');
		} finally {
			window.history.replaceState(prevState, '');
		}
	});

	it('virtualizes user reactions tab and unmounts cards when pane is hidden', async () => {
		const { PakkiUserPaneContext, PakkiUserTabs } = await import('../src/pages/user/PakkiUserTabs.js');
		const user = makeUserDetailed({ id: 'u-react-virt', username: 'reactvirt', publicReactions: true });
		const reactions = Array.from({ length: 120 }, (_, i) => ({
			id: `rx-${i}`,
			createdAt: new Date(Date.UTC(2026, 2, 15, 10, 0, i)).toISOString(),
			type: '👍',
			note: makeNote({ id: `rn-${i}`, text: `Reacted note ${i}` }),
		}));
		setPakkiApiRuntime({
			request: vi.fn(async (endpoint) => (endpoint === 'users/reactions' ? reactions : [])),
			uploadFile: vi.fn(),
			subscribeNote: () => () => {},
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
		} as unknown as PakkiApiRuntime);

		const makePane = (visible: boolean) => ({
			tab: 'reactions' as const,
			active: visible,
			visible,
			onReady: () => {},
			initialNotes: new Map(),
		});
		const host = mount(withProviders(
			createElement(PakkiUserPaneContext.Provider, { value: makePane(true) },
				createElement(PakkiUserTabs, { user, tab: 'reactions' }),
			),
		));
		await flushAsync();

		expect(host.querySelectorAll('[data-pakki-user-reaction]').length).toBeGreaterThan(0);
		expect(host.querySelectorAll('[data-pakki-user-reaction]').length).toBeLessThanOrEqual(35);

		act(() => {
			roots.at(-1)!.render(withProviders(
				createElement(PakkiUserPaneContext.Provider, { value: makePane(false) },
					createElement(PakkiUserTabs, { user, tab: 'reactions' }),
				),
			));
		});
		await flushAsync();

		expect(host.querySelectorAll('[data-pakki-user-reaction]').length).toBe(0);
	});

	it('renders a top load-newer button when a head-trimmed user notes snapshot has canFetchNewer', async () => {
		const { PakkiUserPaneContext, PakkiUserTabs } = await import('../src/pages/user/PakkiUserTabs.js');
		const user = makeUserDetailed({ id: 'u-head-trim', username: 'headtrim' });
		const retainedNotes = Array.from({ length: 120 }, (_, i) => makeNote({
			id: `hn-${String(239 - i).padStart(4, '0')}`,
			text: `Retained note ${239 - i}`,
		}));
		const savedSession = {
			subTabs: {},
			notes: new Map([
				['notes:all', {
					page: {
						items: retainedNotes,
						aheadQueueItems: [],
						canFetchOlder: true,
						canFetchNewer: true,
						order: 'newest' as const,
						rawOldestCursor: retainedNotes.at(-1)!.id,
					},
					list: null,
				}],
			]),
			flushers: new Set<() => void>(),
		};
		const request = vi.fn(async (endpoint, params) => {
			if (endpoint === 'users/notes' && params?.sinceId === 'hn-0239') {
				return [makeNote({ id: 'hn-0240', text: 'Newer fetched note' })];
			}
			return [];
		});
		setPakkiApiRuntime({
			request,
			uploadFile: vi.fn(),
			subscribeNote: () => () => {},
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
		} as unknown as PakkiApiRuntime);

		const host = mount(withProviders(
			createElement(PakkiUserPaneContext.Provider, {
				value: {
					tab: 'notes' as const,
					active: true,
					visible: true,
					onReady: () => {},
					initialNotes: new Map(),
					savedSession,
				},
			},
			createElement(PakkiUserTabs, { user, tab: 'notes' }),
			),
		));
		await flushAsync();

		const virtualList = host.querySelector('[data-virtual-list]')!;
		const buttonsBefore = [...host.querySelectorAll('button')].filter((btn) => (btn.compareDocumentPosition(virtualList) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
		const topLoadMore = buttonsBefore.find((btn) => btn.textContent?.includes(pakkiI18n.ts.loadMore));
		expect(topLoadMore).not.toBeUndefined();

		await act(async () => { topLoadMore!.click(); });
		await flushAsync();
		expect(request).toHaveBeenCalledWith('users/notes', expect.objectContaining({ sinceId: 'hn-0239' }), expect.anything());
	});

	it('blocks cached user preview heading while retrying after 403 and across transient retry failure', async () => {
		const { ingestPakkiUsers } = await import('../src/core/entity-store.js');
		const restrictedUser = makeUserDetailed({ id: 'u-restricted', username: 'secretprofile', name: 'Secret Cached Name' });
		ingestPakkiUsers([restrictedUser]);

		let attempt = 0;
		const retryGate = Promise.withResolvers<never>();
		setPakkiApiRuntime({
			request: vi.fn(async (endpoint: string) => {
				if (endpoint === 'users/detail' || endpoint === 'users/show') {
					attempt += 1;
					if (attempt === 1) {
						throw Object.assign(new Error('Forbidden'), { code: 'ACCESS_DENIED', httpStatus: 403 });
					}
					return retryGate.promise;
				}
				return [];
			}),
			uploadFile: vi.fn(),
			subscribeNote: () => () => {},
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
		} as unknown as PakkiApiRuntime);

		const host = mount(withProviders(createElement(PakkiUserPage, { acct: 'secretprofile' })));
		await flushAsync();
		expect(host.textContent).not.toContain('Secret Cached Name');
		expect(host.querySelector('[data-pakki-user-profile-card="preview"]')).toBeNull();

		const retryButton = host.querySelector('[data-pakki-result="error"] button');
		expect(retryButton).not.toBeNull();
		await act(async () => { clickEl(retryButton); });
		expect(host.querySelector('[data-pakki-user-profile-card="preview"]')).toBeNull();
		expect(host.textContent).not.toContain('Secret Cached Name');

		await act(async () => {
			retryGate.reject(Object.assign(new Error('Gateway error'), { code: 'PROXY_GATEWAY_ERROR', httpStatus: 502 }));
		});
		await flushAsync();
		expect(host.textContent).not.toContain('Secret Cached Name');
		expect(host.querySelector('[data-pakki-result="error"]')).not.toBeNull();
	});
});

describe('Phase 3 user tab gating, skeleton, and warmup hold', () => {
	it('gates hidden warm reactions, clips, and lists panes until active, visible, or selected without overwriting savedSession', async () => {
		const { PakkiUserPaneContext, PakkiUserTabs } = await import('../src/pages/user/PakkiUserTabs.js');
		const alice = makeUserDetailed({ id: 'u-gated', username: 'gated', host: null, publicReactions: true });
		const reactedNote = makeNote({ id: 'rn-gated', text: 'Gated reaction note' });
		const { apiCalls } = installRuntimeMock((endpoint) => {
			if (endpoint === 'users/reactions') {
				return [{ id: 'rx-gated', createdAt: '2026-04-01T12:00:00.000Z', type: '❤️', note: reactedNote }];
			}
			if (endpoint === 'users/clips') {
				return [{
					id: 'clip-gated',
					createdAt: '2026-03-01T00:00:00.000Z',
					lastClippedAt: '2026-04-01T00:00:00.000Z',
					userId: alice.id,
					user: alice,
					name: 'Gated Clip',
					description: null,
					isPublic: true,
					favoritedCount: 0,
					isFavorited: false,
					notesCount: 1,
				}];
			}
			if (endpoint === 'users/lists/list') {
				return [{ id: 'list-gated', createdAt: '2026-03-01T00:00:00.000Z', name: 'Gated List', userIds: [], isPublic: true }];
			}
			return [];
		});

		const cases: Array<{
			tab: 'reactions' | 'clips' | 'lists';
			endpoint: string;
			selector: string;
			assertSaved: (saved: NonNullable<import('../src/pages/user/PakkiUserTabs.js').PakkiUserSavedSession>) => void;
		}> = [
			{ tab: 'reactions', endpoint: 'users/reactions', selector: '[data-pakki-user-reaction="rx-gated"]', assertSaved: (s) => expect(s.reactions).toBeUndefined() },
			{ tab: 'clips', endpoint: 'users/clips', selector: '[data-pakki-user-clip="clip-gated"]', assertSaved: (s) => expect(s.clips).toBeUndefined() },
			{ tab: 'lists', endpoint: 'users/lists/list', selector: '[data-pakki-user-list-item="list-gated"]', assertSaved: (s) => expect(s.lists).toBeUndefined() },
		];

		for (const item of cases) {
			apiCalls.length = 0;
			const onReady = vi.fn();
			const savedSession = { subTabs: {}, notes: new Map(), flushers: new Set<() => void>() };
			const makePane = (active: boolean, visible: boolean, selected = false) => ({
				tab: item.tab,
				active,
				visible,
				selected,
				onReady,
				initialNotes: new Map(),
				savedSession,
			});

			const el = mount(withProviders(
				createElement(PakkiUserPaneContext.Provider, { value: makePane(false, false, false) },
					createElement(PakkiUserTabs, { user: alice, tab: item.tab }),
				),
			));
			const root = roots.at(-1)!;
			await flushAsync();
			expect(apiCalls.filter((c) => c.endpoint === item.endpoint)).toHaveLength(0);
			expect(onReady).not.toHaveBeenCalledWith(item.tab, true);
			for (const flush of savedSession.flushers) flush();
			item.assertSaved(savedSession);

			act(() => {
				root.render(withProviders(
					createElement(PakkiUserPaneContext.Provider, { value: makePane(false, true, false) },
						createElement(PakkiUserTabs, { user: alice, tab: item.tab }),
					),
				));
			});
			await flushAsync(8);
			expect(apiCalls.filter((c) => c.endpoint === item.endpoint)).toHaveLength(1);
			expect(el.querySelector(item.selector)).not.toBeNull();

			act(() => {
				root.render(withProviders(
					createElement(PakkiUserPaneContext.Provider, { value: makePane(false, false, false) },
						createElement(PakkiUserTabs, { user: alice, tab: item.tab }),
					),
				));
			});
			await flushAsync();
			expect(apiCalls.filter((c) => c.endpoint === item.endpoint)).toHaveLength(1);
			if (item.tab === 'lists') {
				expect(el.querySelector(item.selector)).not.toBeNull();
			}

			act(() => {
				root.render(withProviders(
					createElement(PakkiUserPaneContext.Provider, { value: makePane(false, true, false) },
						createElement(PakkiUserTabs, { user: alice, tab: item.tab }),
					),
				));
			});
			await flushAsync();
			expect(apiCalls.filter((c) => c.endpoint === item.endpoint)).toHaveLength(1);
			expect(el.querySelector(item.selector)).not.toBeNull();
		}

		apiCalls.length = 0;
		const queuedPane = {
			tab: 'clips' as const,
			active: false,
			visible: false,
			selected: true,
			onReady: vi.fn(),
			initialNotes: new Map(),
		};
		mount(withProviders(
			createElement(PakkiUserPaneContext.Provider, { value: queuedPane },
				createElement(PakkiUserTabs, { user: alice, tab: 'clips' }),
			),
		));
		await flushAsync(8);
		expect(apiCalls.filter((c) => c.endpoint === 'users/clips')).toHaveLength(1);
	});

	it('renders cached UserLite skeleton proportions and preserves header tabs on cold load', async () => {
		const { ingestPakkiUsers } = await import('../src/core/entity-store.js');
		const lite = makeUserLite({ id: 'u-skel', username: 'skel', name: 'Skeleton Alice' });
		ingestPakkiUsers([lite]);
		const detailGate = Promise.withResolvers<Misskey.entities.UserDetailed>();
		installRuntimeMock(async (endpoint) => {
			if (endpoint === 'users/detail') {
				return { user: await detailGate.promise, notes: [], mediaNotes: null, featuredNotes: null };
			}
			return [];
		});
		const tb = makeTestBridge({ fullPath: '/@skel' });
		const el = mount(withProviders(createElement(PakkiUserPage, { acct: 'skel' }), { bridge: tb.bridge }));
		expect(el.querySelector('[data-pakki-user-skeleton="true"]')).not.toBeNull();
		expect(el.querySelector('[data-pakki-user-skeleton-stats="true"]')).not.toBeNull();
		expect(el.textContent).toContain('Skeleton Alice');
		await act(async () => { detailGate.resolve(makeUserDetailed({ id: 'u-skel', username: 'skel', name: 'Skeleton Alice' })); });
		await flushAsync();
		expect(el.querySelector('[data-pakki-user-skeleton="true"]')).toBeNull();

		const coldGate = Promise.withResolvers<Misskey.entities.UserDetailed>();
		installRuntimeMock(async (endpoint) => {
			if (endpoint === 'users/detail') {
				return { user: await coldGate.promise, notes: [], mediaNotes: null, featuredNotes: null };
			}
			return [];
		});
		const coldEl = mount(withProviders(createElement(PakkiUserPage, { acct: 'colduser' }), { bridge: makeTestBridge({ fullPath: '/@colduser' }).bridge }));
		expect(coldEl.querySelector('[data-pakki-user-skeleton="true"]')).toBeNull();
		expect(coldEl.querySelectorAll('[role="tab"], [data-pakki-tab-indicator]').length).toBeGreaterThan(0);
		await act(async () => { coldGate.resolve(makeUserDetailed({ id: 'u-cold', username: 'colduser', name: 'Cold User' })); });
		await flushAsync();
	});

	it('holds idle warmup tasks during users/detail loading and releases them on post-render idle', async () => {
		vi.useFakeTimers();
		const { disposePakkiWarmup, enqueuePakkiWarmup } = await import('../src/core/pakki-warmup.js');
		const rafQueue: FrameRequestCallback[] = [];
		const idleQueue: Array<() => void> = [];
		const origRic = (window as { requestIdleCallback?: unknown }).requestIdleCallback;
		const origCic = (window as { cancelIdleCallback?: unknown }).cancelIdleCallback;
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => rafQueue.push(cb));
		(window as unknown as { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback = (cb) => idleQueue.push(cb);
		(window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback = () => {};

		try {
			const detailGate = Promise.withResolvers<Misskey.entities.UserDetailed>();
			installRuntimeMock(async (endpoint) => {
				if (endpoint === 'users/detail') {
					return { user: await detailGate.promise, notes: [], mediaNotes: null, featuredNotes: null };
				}
				return [];
			});
			const idleSpy = vi.fn();
			enqueuePakkiWarmup({
				id: 'test:user-hold-idle',
				group: 'test:hold',
				lane: 'idle',
				priority: 3,
				mode: 'repeatable',
				resource: 'network',
				allowOnSaveData: true,
				run: idleSpy,
			});

			mount(withProviders(createElement(PakkiUserPage, { acct: 'helduser' })));
			await flushAsync();
			act(() => { vi.advanceTimersByTime(2500); });
			while (idleQueue.length > 0) act(() => { idleQueue.shift()?.(); });
			expect(idleSpy).not.toHaveBeenCalled();

			await act(async () => {
				detailGate.resolve(makeUserDetailed({ id: 'u-held', username: 'helduser', name: 'Held User' }));
			});
			await flushAsync();
			expect(idleSpy).not.toHaveBeenCalled();

			act(() => { while (rafQueue.length > 0) rafQueue.shift()?.(performance.now()); });
			act(() => { while (idleQueue.length > 0) idleQueue.shift()?.(); });
			act(() => { vi.advanceTimersByTime(500); });
			while (idleQueue.length > 0) act(() => { idleQueue.shift()?.(); });
			await flushAsync();
			expect(idleSpy).toHaveBeenCalledTimes(1);
		} finally {
			disposePakkiWarmup();
			(window as unknown as { requestIdleCallback?: unknown }).requestIdleCallback = origRic;
			(window as unknown as { cancelIdleCallback?: unknown }).cancelIdleCallback = origCic;
		}
	});
});
