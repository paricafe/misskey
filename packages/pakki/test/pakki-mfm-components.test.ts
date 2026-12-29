/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import coverage from '../src/emoji/assets/coverage.json';
import {
	ensurePakkiNotoEmojiFontLoaded,
	isPakkiNotoEmojiFontRequested,
	resetPakkiNotoEmojiFontForTest,
} from '../src/emoji/emoji-glyphs.js';
import { PakkiHostProvider } from '../src/core/host-context.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import { setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import {
	PakkiAcct,
	PakkiEmoji,
	PakkiInstanceMorphPopover,
	PakkiMention,
	PakkiMentionGroup,
	PakkiMfm,
	PakkiMfmProvider,
	PakkiTime,
	clearMfmParseCacheForTest,
	clearRemoteInstanceCacheForTest,
} from '../src/mfm/index.js';
import { clearPakkiOverlaysForTest, PakkiOverlayHost } from '../src/overlays/PakkiOverlayHost.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiMfmContextValue } from '../src/mfm/index.js';
import type { PakkiBridge, PakkiSnapshot } from '../src/core/types.js';
import type * as Misskey from 'misskey-js';
import type { Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

function makeSnapshot(): PakkiSnapshot {
	return {
		fullPath: '/',
		isTimelineRoute: true,
		pageNeedWideArea: false,
		darkMode: false,
		animation: false,
		viewport: 'desktop',
		uiMode: 'pakki',
		user: null,
		instanceName: 'Local Test',
		instanceIconUrl: '/favicon.ico',
		maxNoteTextLength: 3000,
		timelineSrc: 'home',
		timelineTabs: [],
		pinnedListIds: [],
		pinnedAntennaIds: [],
		timelineFilter: {
			withRenotes: true,
			withReplies: true,
			withSensitive: false,
			onlyFiles: false,
		},
		canFilterReplies: true,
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
	};
}

function makeAuthor(overrides: Partial<Misskey.entities.UserLite> = {}): Misskey.entities.UserLite {
	return {
		id: 'u1',
		username: 'alice',
		name: 'Alice',
		host: null,
		avatarUrl: '/avatar/@alice@local.test',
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

describe('Batch 1.3 React MFM & Morph Popover components', () => {
	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		setPakkiMotionEnabledGetter(() => false);
		vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
			left: 48,
			top: 64,
			right: 168,
			bottom: 92,
			width: 120,
			height: 28,
			x: 48,
			y: 64,
			toJSON: () => ({}),
		}));
	});

	afterEach(() => {
		vi.restoreAllMocks();
		clearRemoteInstanceCacheForTest();
		clearMfmParseCacheForTest();
		for (const root of roots.splice(0)) {
			act(() => {
				root.unmount();
			});
		}
		clearPakkiOverlaysForTest();
		for (const container of containers.splice(0)) {
			container.remove();
		}
		window.document.body.innerHTML = '';
		setPakkiMotionEnabledGetter(null);
	});

	it.each(['mobile', 'compact', 'desktop'] as const)('keeps the external link in a dialog on %s, destroys the frame and returns focus', viewport => {
		const snapshot = { ...makeSnapshot(), viewport };
		const bridge: PakkiBridge = {
			getSnapshot: () => snapshot,
			subscribe: () => () => {},
			actions: {} as PakkiBridge['actions'],
			dispose: () => {},
		};
		const href = 'https://remote.example/path?lang=en#title';
		const navigate = vi.spyOn(HTMLIFrameElement.prototype, 'src', 'set').mockImplementation(function (this: HTMLIFrameElement, value) {
			expect(this.getAttribute('sandbox')).toBe('');
			expect(this.referrerPolicy || this.getAttribute('referrerpolicy')).toBe('no-referrer');
			expect(this.allow || this.getAttribute('allow')).toContain("camera 'none'");
			expect(value).toBe(href);
		});
		const container = mount(createElement(PakkiHostProvider, { bridge },
			createElement(PakkiMfm, { text: href }),
			createElement(PakkiOverlayHost),
		));
		const anchor = container.querySelector<HTMLAnchorElement>('a')!;
		act(() => anchor.click());
		const menu = window.document.querySelector<HTMLElement>('[data-pakki-external="menu"]')!;
		const dialog = menu.closest('[data-pakki-modal-type]');
		expect(dialog?.getAttribute('data-pakki-modal-type')).toBe('dialog');
		const direct = menu.querySelector('a')!;
		expect(direct.target).toBe('_blank');
		expect(direct.rel).toContain('noreferrer');
		expect(navigate).not.toHaveBeenCalled();
		act(() => { (window.document.activeElement as HTMLElement).click(); });
		expect(navigate).toHaveBeenCalledOnce();
		expect(window.document.querySelector('[data-pakki-external="browser"]')).toBe(menu);
		expect(menu.closest('[data-pakki-modal-type]')).toBe(dialog);
		expect(menu.textContent).toContain(snapshot.instanceName);
		expect(menu.querySelector('iframe')?.getAttribute('sandbox')).toBe('');
		expect(menu.querySelector('a')?.href).toBe(href);
		act(() => { window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' })); });
		expect(window.document.querySelector('[data-pakki-external]')).toBeNull();
		expect(window.document.querySelector('iframe')).toBeNull();
		expect(window.document.activeElement).toBe(anchor);
	});

	it('copies the complete link without loading a document', async () => {
		const href = 'https://remote.example/posts?q=one#two';
		const copy = vi.spyOn(window.navigator.clipboard, 'writeText').mockResolvedValue();
		const container = mount(createElement('div', null, createElement(PakkiMfm, { text: href }), createElement(PakkiOverlayHost)));
		act(() => container.querySelector('a')!.click());
		await act(async () => {
			window.document.querySelector<HTMLButtonElement>('[data-pakki-external] .ti-copy')?.closest('button')?.click();
		});
		expect(copy).toHaveBeenCalledWith(href);
		expect(window.document.querySelector('[data-pakki-external]')).toBeNull();
		expect(window.document.querySelector('iframe')).toBeNull();
	});

	it('keeps internal navigation and opens one menu for bare and labeled external URLs', () => {
		const onNavigate = vi.fn();
		const onClick = vi.fn();
		const container = mount(createElement(PakkiMfmProvider, { value: { localUrl: 'https://local.test', onNavigate } },
			createElement('div', { onClick }, createElement(PakkiMfm, {
				text: 'https://local.test/notes/1 [Local](https://local.test/notes/2) https://remote.example/post [More](https://remote.example/next#part)',
			})),
			createElement(PakkiOverlayHost),
		));
		const [local, localLabeled, bare, labeled] = container.querySelectorAll<HTMLAnchorElement>('a');
		expect(local.querySelector('.ti-external-link')).toBeNull();
		expect(localLabeled.querySelector('.ti-external-link')).toBeNull();
		expect(localLabeled.className).toContain('labeledLink');
		expect(labeled.className).toContain('labeledLink');
		expect(labeled.className).toContain('_pakkiExternalLink');
		act(() => local.click());
		expect(onNavigate).toHaveBeenCalledWith('/notes/1', undefined);
		act(() => localLabeled.click());
		expect(onNavigate).toHaveBeenCalledWith('/notes/2', undefined);
		const nativeClick = vi.fn((ev: MouseEvent) => {
			expect(ev.defaultPrevented).toBe(false);
			ev.preventDefault();
		});
		container.addEventListener('click', nativeClick, { once: true });
		act(() => { bare.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })); });
		expect(nativeClick).toHaveBeenCalledOnce();
		expect(window.document.querySelector('[data-pakki-external]')).toBeNull();
		for (const link of [bare, labeled]) {
			expect(link.querySelector('.ti-external-link[aria-hidden="true"]')).not.toBeNull();
			const options = { bubbles: true, cancelable: true };
			const click = link === bare
				? new window.PointerEvent('click', { ...options, pointerType: 'touch' })
				: new window.MouseEvent('click', { ...options, detail: 0 });
			act(() => { link.dispatchEvent(click); });
			expect(click.defaultPrevented).toBe(true);
			const menus = window.document.querySelectorAll('[data-pakki-external="menu"]');
			expect(menus).toHaveLength(1);
			expect(menus[0].querySelector('a')?.href).toBe(link.href);
			expect(window.document.querySelector('iframe')).toBeNull();
			act(() => clearPakkiOverlaysForTest());
		}
		expect(onNavigate).toHaveBeenCalledTimes(2);
		expect(onClick).not.toHaveBeenCalled();
	});

	it('renders rich MFM AST nodes, mention groups, nyaize, clickEv, and data-saver code reveal', () => {
		const navigateSpy = vi.fn();
		const clickEvSpy = vi.fn();
		const copySpy = vi.fn();
		const ctxValue: PakkiMfmContextValue = {
			localHost: 'local.test',
			localUrl: 'https://local.test',
			currentUser: { id: 'me', username: 'me' },
			advancedMfm: true,
			animatedMfm: false,
			emojiStyle: 'fluent',
			dataSaverCode: true,
			getLocalCustomEmojiUrl: (name) => (name === 'blobcat' ? 'https://local.test/emoji/blobcat.webp' : null),
			hasLocalEmoji: (name) => name === 'blobcat',
			onNavigate: navigateSpy,
			onCopy: copySpy,
		};

		const mfmText = [
			'Hello **bold** ~~strike~~ <i>ital</i>',
			'$[fg.color=ff0080 pink] $[bg.color=123456 bg] $[border.color=0af.width=2.radius=6 box]',
			'$[x2 big] $[blur hidden] $[rainbow rain] $[ruby 漢字|かんじ] $[unixtime 1700000000]',
			'$[clickable.ev=ping tapHere]',
			'@alice @bob@remote.example #pakki',
			'https://local.test/notes/123 https://ext.example/page [labeled](https://ext.example/doc)',
			':blobcat: 😄',
			'```ts\nconst x = 1;\n```',
			'search MFM [検索]',
		].join('\n');

		const container = mount(createElement(PakkiMfmProvider, { value: ctxValue },
			createElement(PakkiMfm, {
				text: mfmText,
				author: makeAuthor(),
				nyaize: 'respect',
				onClickEv: clickEvSpy,
			}),
		));

		expect(container.querySelector('b')?.textContent).toBe('bold');
		expect(container.querySelector('del')?.textContent).toBe('strike');
		expect(container.querySelector('i')?.style.fontStyle).toBe('oblique');
		expect(container.querySelector('.mfm-x2')?.textContent).toBe('big');
		expect(container.querySelector('._mfm_blur_')?.textContent).toBe('hidden');
		expect(container.querySelector('._mfm_rainbow_fallback_')?.textContent).toBe('rain');
		expect(container.querySelector('ruby rt')?.textContent).toBe('かんじ');
		expect(container.querySelector('time')).not.toBeNull();

		const mentionBtn = container.querySelector<HTMLButtonElement>('[data-mention-group="true"]');
		expect(mentionBtn?.dataset.mentionCount).toBe('2');

		const clickableEl = Array.from(container.querySelectorAll('span')).find((el) => el.textContent === 'tapHere');
		expect(clickableEl).toBeDefined();
		act(() => {
			clickableEl!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		});
		expect(clickEvSpy).toHaveBeenCalledWith('ping');

		const hashLink = container.querySelector<HTMLAnchorElement>('a[href="/tags/pakki"]');
		expect(hashLink?.textContent).toBe('#pakki');
		act(() => {
			hashLink!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
		});
		expect(navigateSpy).toHaveBeenCalledWith('/tags/pakki', undefined);

		const selfUrlLink = container.querySelector<HTMLAnchorElement>('a[href="/notes/123"]');
		expect(selfUrlLink).not.toBeNull();

		const extLinks = container.querySelectorAll('a[target="_blank"]');
		expect(extLinks.length).toBeGreaterThanOrEqual(2);

		expect(container.querySelector('img[alt=":blobcat:"]')).not.toBeNull();
		expect(container.querySelector('img[alt="😄"]')).not.toBeNull();

		// Code block initially collapsed under dataSaverCode
		expect(container.querySelector('pre code')).toBeNull();
		const copyBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Copy"]');
		act(() => {
			copyBtn!.click();
		});
		expect(copySpy).toHaveBeenCalledWith('const x = 1;');

		const revealBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Click to show'));
		expect(revealBtn).toBeDefined();
		act(() => {
			revealBtn!.click();
		});
		expect(container.querySelector('pre code')?.textContent).toBe('const x = 1;');

		// plain mode uses mfm.parseSimple (emojis + plain text only), applies nyaize, and collapses newlines
		const plainContainer = mount(createElement(PakkiMfmProvider, { value: ctxValue },
			createElement(PakkiMfm, {
				text: 'hello :blobcat: 😄\nな',
				plain: true,
				author: makeAuthor({ isCat: true }),
				nyaize: 'respect',
			}),
		));
		expect(plainContainer.querySelector('[data-mention-group="true"]')).toBeNull();
		expect(plainContainer.querySelector('br')).toBeNull();
		expect(plainContainer.querySelector('img[alt=":blobcat:"]')).not.toBeNull();
		expect(plainContainer.textContent).toContain('にゃ');

		// PakkiMention directly highlights self mention (.mentionIsMe) and renders remote host suffix
		const mentionEl = mount(createElement(PakkiMfmProvider, { value: ctxValue },
			createElement(PakkiMention, { username: 'me', host: 'local.test' }),
			createElement(PakkiMention, { username: 'bob', host: 'remote.example' }),
		));
		const mentionLinks = mentionEl.querySelectorAll<HTMLAnchorElement>('a[href^="/@"]');
		expect(mentionLinks.length).toBe(2);
		expect(mentionLinks[0]?.className).toContain('mentionIsMe');
		expect(mentionLinks[1]?.textContent).toBe('@bob@remote.example');

		// PakkiTime formats relative / absolute / detail + old age coloring classes
		const timeEl = mount(createElement(PakkiTime, {
			time: new Date('2024-01-01T00:00:00Z'),
			origin: new Date('2025-01-01T00:00:00Z'),
			mode: 'detail',
			colored: true,
		}));
		const timeNode = timeEl.querySelector('time');
		expect(timeNode?.textContent).toContain('(');
		expect(timeNode?.className).toContain('timeOld1');
		expect(timeNode?.className).toContain('timeOld2');
	});

	it('opens, fetches remote metadata, and dismisses PakkiInstanceMorphPopover on Escape and outside pointerdown', async () => {
		const navigateSpy = vi.fn();
		const fetcher = vi.fn(async () => ({
			host: 'fed.example',
			name: 'Fediverse Café',
			softwareName: 'sharkey',
			softwareVersion: '2026.5',
			iconUrl: 'https://fed.example/logo.png',
			themeColor: '#3b82f6',
		} as unknown as Misskey.entities.FederationInstance));

		const container = mount(createElement(PakkiMfmProvider, {
			value: {
				localHost: 'local.test',
				localUrl: 'https://local.test',
				fetchRemoteInstance: fetcher,
				onNavigate: navigateSpy,
			},
		}, createElement(PakkiInstanceMorphPopover, { host: 'fed.example', muted: true })));

		const trigger = container.querySelector<HTMLButtonElement>('button[data-instance-host="fed.example"]');
		expect(trigger?.textContent).toBe('@fed.example');

		await act(async () => {
			trigger!.click();
			await Promise.resolve();
			await Promise.resolve();
		});

		const pop = window.document.body.querySelector<HTMLElement>('[data-instance-morph-popover="true"]');
		expect(pop).not.toBeNull();
		expect(pop?.getAttribute('data-morph-state')).toBe('open');
		expect(pop?.textContent).toContain('Fediverse Café');
		expect(pop?.textContent).toContain('sharkey 2026.5');
		expect(fetcher).toHaveBeenCalledTimes(1);

		const infoLink = pop!.querySelector<HTMLAnchorElement>('[data-instance-morph-info-link="true"]');
		infoLink!.focus();

		act(() => {
			window.document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		});
		expect(window.document.body.querySelector('[data-instance-morph-popover="true"]')).toBeNull();
		expect(window.document.activeElement).toBe(trigger);

		// Re-open via cached fetch and close via outside pointerdown
		await act(async () => {
			trigger!.click();
		});
		expect(window.document.body.querySelector('[data-instance-morph-popover="true"]')).not.toBeNull();

		act(() => {
			window.document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
			window.document.dispatchEvent(new Event('pointerup', { bubbles: true }));
			window.document.dispatchEvent(new Event('click', { bubbles: true }));
		});
		expect(window.document.body.querySelector('[data-instance-morph-popover="true"]')).toBeNull();
	});

	it.each(['mention', 'instance'])('consumes only the outside gesture dismissing a %s popover', (kind) => {
		const host = mount(kind === 'mention'
			? createElement(PakkiMentionGroup, { members: [{ username: 'alice', host: 'local.test' }] })
			: createElement(PakkiInstanceMorphPopover, { host: 'local.test', isLocal: true }));
		const trigger = host.querySelector('button')!;
		const outside = window.document.createElement('button');
		window.document.body.appendChild(outside);
		const action = vi.fn();
		for (const type of ['pointerdown', 'touchstart', 'mousedown', 'pointerup', 'mouseup', 'touchend', 'click']) {
			outside.addEventListener(type, action);
		}
		const fire = (type: string) => outside.dispatchEvent(new window.MouseEvent(type, { bubbles: true, cancelable: true }));
		act(() => { trigger.click(); });
		act(() => { fire('pointerdown'); });
		expect(trigger.getAttribute('aria-expanded')).toBe('false');
		for (const type of ['touchstart', 'pointerup', 'touchend', 'mousedown', 'mouseup']) fire(type);
		expect(fire('click')).toBe(false);
		expect(action).not.toHaveBeenCalled();
		expect(fire('pointerdown')).toBe(true);
		expect(fire('click')).toBe(true);
		expect(action).toHaveBeenCalledTimes(2);
	});

	it('dismisses without opening a neighboring popover, and releases canceled or clickless presses', () => {
		const host = mount(createElement('div', null,
			createElement(PakkiMentionGroup, { members: [{ username: 'alice', host: 'local.test' }] }),
			createElement(PakkiInstanceMorphPopover, { host: 'local.test', isLocal: true }),
		));
		const [mentions, instance] = host.querySelectorAll('button');
		act(() => { mentions.click(); });
		act(() => { instance.click(); });
		expect(window.document.querySelector('[data-morph-state]')).toBeNull();
		const fire = (type: string) => instance.dispatchEvent(new window.PointerEvent(type, { bubbles: true, cancelable: true }));
		for (const end of ['pointercancel', 'pointerup']) {
			act(() => { mentions.click(); });
			act(() => { fire('pointerdown'); fire(end); });
			expect(window.document.querySelector('[data-morph-state]')).toBeNull();
			act(() => { fire('pointerdown'); fire('pointerup'); instance.click(); });
			expect(instance.getAttribute('aria-expanded')).toBe('true');
			act(() => { window.document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
		}
	});

	it('keeps late instance details inside the original card and removes its outside listeners', async () => {
		const deferred = Promise.withResolvers<Misskey.entities.FederationInstance>();
		const container = mount(createElement(PakkiInstanceMorphPopover, {
			host: 'remote.example',
			fetchRemoteInstance: () => deferred.promise,
		}));
		const trigger = container.querySelector('button')!;
		act(() => { trigger.click(); });
		const pop = window.document.querySelector<HTMLElement>('[data-instance-morph-popover]')!;
		const width = pop.style.width;
		const origin = pop.style.transform;
		const name = 'A remote instance with a much longer name than the domain';
		vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(420);
		await act(async () => {
			deferred.resolve({ name, host: 'remote.example' } as Misskey.entities.FederationInstance);
			await deferred.promise;
		});
		expect(pop.textContent).toContain(name);
		expect(pop.style.width).toBe(width);
		expect(pop.style.transform).toBe(origin);
		act(() => { window.document.dispatchEvent(new Event('pointerdown')); });
		expect(trigger.getAttribute('aria-expanded')).toBe('false');
		const next = new window.PointerEvent('pointerdown', { bubbles: true, cancelable: true });
		const escape = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
		expect(trigger.dispatchEvent(next)).toBe(true);
		expect(trigger.dispatchEvent(escape)).toBe(true);
	});

	it('keeps names beside their avatars and reverses a partially unfolded group without resetting the clip', () => {
		setPakkiMotionEnabledGetter(() => true);
		let tick: FrameRequestCallback;
		let now = 0;
		vi.spyOn(window.performance, 'now').mockImplementation(() => now);
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => {
			tick = cb;
			return 1;
		});
		const advance = () => act(() => { tick(now += 16); });
		const container = mount(createElement(PakkiMentionGroup, {
			members: Array.from({ length: 7 }, (_, i) => ({ username: 'user' + i, host: 'local.test' })),
		}));
		const trigger = container.querySelector('button')!;
		act(() => { trigger.click(); });
		const pop = window.document.querySelector<HTMLElement>('[data-mention-group-popover]')!;
		const border = pop.lastElementChild as HTMLElement;
		const targetWidth = border.style.width;
		const start = border.style.transform;
		for (let i = 0; i < 7; i++) advance();
		const partial = border.style.transform;
		expect(partial).not.toBe(start);
		expect(border.style.width).toBe(targetWidth);
		const lastAvatar = pop.querySelector<HTMLElement>('a:last-child img')!;
		const lastName = lastAvatar.nextElementSibling as HTMLElement;
		expect(Number(lastName.style.opacity)).toBeGreaterThan(0);
		expect(lastAvatar.style.transform.startsWith(lastName.style.transform)).toBe(true);
		act(() => { window.document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
		expect(pop.dataset.morphState).toBe('closing');
		expect(border.style.transform).toBe(partial);
		advance();
		expect(border.style.transform).not.toBe(partial);
		act(() => {
			for (let i = 0; i < 20 && trigger.style.opacity === '0'; i++) tick(now += 16);
			// React can commit the portal removal after the return frame has already painted.
			expect(trigger.style.opacity).toBe('');
			expect(pop.style.opacity).toBe('0');
		});
		expect(pop.isConnected).toBe(false);
		expect(trigger.style.opacity).toBe('');
	});

	it('renders PakkiMentionGroup pills, overflow +N badge, member list popover, navigation, and route close', () => {
		const navigateSpy = vi.fn();
		const subscribers = new Set<() => void>();
		let snap = makeSnapshot();
		const bridge: PakkiBridge = {
			subscribe: (cb) => {
				subscribers.add(cb);
				return () => subscribers.delete(cb);
			},
			getSnapshot: () => snap,
			actions: {
				navigate: navigateSpy,
			} as unknown as PakkiBridge['actions'],
			dispose: () => {},
		};

		const members = Array.from({ length: 7 }, (_, i) => ({
			username: `user${i + 1}`,
			host: i === 6 ? 'remote.example' : 'local.test',
		}));

		const container = mount(createElement(PakkiHostProvider, { bridge },
			createElement(PakkiMfmProvider, { value: { localHost: 'local.test' } },
				createElement(PakkiMentionGroup, { members }),
			),
		));

		const trigger = container.querySelector<HTMLButtonElement>('[data-mention-group="true"]');
		expect(trigger?.querySelectorAll('img').length).toBe(5);
		expect(trigger?.textContent).toContain('+2');

		act(() => {
			trigger!.click();
		});

		const pop = window.document.body.querySelector<HTMLElement>('[data-mention-group-popover="true"]');
		expect(pop?.getAttribute('data-morph-state')).toBe('open');
		const rows = pop!.querySelectorAll<HTMLAnchorElement>('[data-mention-group-item="true"]');
		expect(rows.length).toBe(7);
		expect(rows[0]?.textContent).toBe('@user1');
		expect(rows[6]?.textContent).toBe('@user7@remote.example');

		// Route change closes popover immediately
		act(() => {
			snap = { ...snap, fullPath: '/explore' };
			for (const cb of subscribers) cb();
		});
		expect(window.document.body.querySelector('[data-mention-group-popover="true"]')).toBeNull();

		// Re-open and click member row to navigate
		act(() => {
			trigger!.click();
		});
		const rowAfterReopen = window.document.body.querySelector<HTMLAnchorElement>('[data-mention-group-item="true"]');
		act(() => {
			rowAfterReopen!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
		});
		expect(navigateSpy).toHaveBeenCalledWith('/@user1', undefined);
		expect(window.document.body.querySelector('[data-mention-group-popover="true"]')).toBeNull();
	});

	it.each([false, true])('does not dim a remote domain twice when its color is missing (interactive: %s)', (interactiveHost) => {
		const container = mount(createElement(PakkiAcct, {
			user: { username: 'bob', host: 'remote.example' },
			interactiveHost,
		}));
		const host = container.querySelector<HTMLElement>('[data-pakki-profile-part="acct"] > :last-child')!;
		expect(host.textContent).toBe('@remote.example');
		expect(host.style.color).toBe('var(--pakki-fg-muted, currentColor)');
		expect(host.className).not.toMatch(/mutedHost/i);
	});

	it('renders PakkiAcct statically and interactively, plus PakkiMfm emoji menu integration', () => {
		const staticEl = mount(createElement(PakkiMfmProvider, { value: { localHost: 'local.test' } },
			createElement(PakkiAcct, {
				user: {
					username: 'bob',
					host: 'remote.example',
					instance: {
						name: 'Remote',
						softwareName: null,
						softwareVersion: null,
						iconUrl: null,
						faviconUrl: null,
						themeColor: '#1e3a8a',
					},
				},
			}),
			createElement(PakkiAcct, {
				user: { username: 'carol', host: null },
				detail: true,
				interactiveHost: true,
			}),
		));

		expect(staticEl.querySelectorAll('button[data-instance-host]').length).toBe(1);
		expect(staticEl.textContent).toContain('@bob@remote.example');
		expect(staticEl.textContent).toContain('@carol@local.test');

		const emojiHost = mount(createElement(PakkiMfmProvider, {
			value: {
				localHost: 'local.test',
				onCopy: vi.fn(),
			},
		},
		createElement(PakkiOverlayHost),
		createElement(PakkiMfm, {
			text: 'hi 😄',
			enableEmojiMenu: true,
		}),
		));

		const emojiImg = emojiHost.querySelector<HTMLImageElement>('img[alt="😄"]');
		expect(emojiImg?.getAttribute('src')).toBe('/twemoji/1f604.svg');
		act(() => {
			emojiImg!.click();
		});
		expect(window.document.body.textContent).toContain('Add to emoji palette');
	});

	it.each(['blobmoji', 'noto'] as const)('renders %s with original reaction text, muting and glyph fallback', (emojiStyle) => {
		const host = mount(createElement(PakkiMfmProvider, {
			value: { emojiStyle, isEmojiMuted: value => value === '😄' },
		},
		createElement(PakkiOverlayHost),
		createElement(PakkiMfm, { text: '❤️ 👩🏿‍⚕️ 🇯🇵', enableEmojiMenu: true }),
		createElement(PakkiEmoji, { emoji: '🫩' }),
		createElement(PakkiEmoji, { emoji: '😄' }),
		));
		const heart = host.querySelector<HTMLElement>('[role="img"][aria-label="❤️"]')!;
		expect(host.querySelector('[aria-label="👩🏿‍⚕️"]')).not.toBeNull();
		expect(host.querySelector('[aria-label="🇯🇵"]')).not.toBeNull();
		if (emojiStyle === 'blobmoji') {
			expect((heart.firstElementChild as HTMLElement).style.backgroundImage).toContain('.webp');
		} else {
			expect(heart.textContent).toBe('❤');
		}
		expect(host.querySelector('img[alt="🫩"]')?.getAttribute('src')).toBe('/twemoji/1fae9.svg');
		expect(host.querySelector('img[alt="😄"]')?.getAttribute('src')).toBe('/client-assets/unknown.png');
		act(() => heart.click());
		expect(window.document.body.textContent).toContain('Add to emoji palette');
	});

	it('loads noto-emoji-500.woff2 on demand with an exact emoji unicode-range', async () => {
		const mfmScss = readFileSync(resolve(import.meta.dirname, '../src/mfm/pakki-mfm.module.scss'), 'utf-8');
		const notoFontCss = readFileSync(resolve(import.meta.dirname, '../src/emoji/pakki-noto-emoji-font.css'), 'utf-8');
		expect(mfmScss).not.toContain('noto-emoji-500.woff2');
		expect(notoFontCss).toContain("font-family: 'Pakki Noto Emoji'");
		expect(notoFontCss).toContain('./assets/noto-emoji-500.woff2');

		const rangeMatch = notoFontCss.match(/unicode-range:\s*([^;]+);/i);
		expect(rangeMatch).not.toBeNull();
		const intervals = rangeMatch![1]!.split(',').map((token) => {
			const match = token.trim().match(/^U\+([0-9A-F]+)(?:-([0-9A-F]+))?$/i);
			expect(match).not.toBeNull();
			const start = Number.parseInt(match![1]!, 16);
			const end = match![2] ? Number.parseInt(match![2], 16) : start;
			return [start, end] as const;
		});
		const isCovered = (cp: number) => intervals.some(([start, end]) => cp >= start && cp <= end);

		for (const seq of `${coverage.common} ${coverage.noto}`.split(' ').filter(Boolean)) {
			for (const ch of seq) {
				expect(isCovered(ch.codePointAt(0)!)).toBe(true);
			}
		}
		expect(isCovered('A'.codePointAt(0)!)).toBe(false);
		expect(isCovered('z'.codePointAt(0)!)).toBe(false);
		expect(isCovered(' '.codePointAt(0)!)).toBe(false);
		expect(isCovered('漢'.codePointAt(0)!)).toBe(false);

		resetPakkiNotoEmojiFontForTest();
		mount(createElement(PakkiMfmProvider, { value: { emojiStyle: 'twemoji' } },
			createElement(PakkiEmoji, { emoji: '❤️' }),
		));
		mount(createElement(PakkiMfmProvider, { value: { emojiStyle: 'native' } },
			createElement(PakkiEmoji, { emoji: '❤️' }),
		));
		mount(createElement(PakkiMfmProvider, { value: { emojiStyle: 'fluent' } },
			createElement(PakkiEmoji, { emoji: '❤️' }),
		));
		mount(createElement(PakkiMfmProvider, { value: { emojiStyle: 'blobmoji' } },
			createElement(PakkiEmoji, { emoji: '❤️' }),
		));
		mount(createElement(PakkiMfmProvider, { value: { emojiStyle: 'noto', isEmojiMuted: () => true } },
			createElement(PakkiEmoji, { emoji: '❤️' }),
		));
		mount(createElement(PakkiMfmProvider, { value: { emojiStyle: 'noto' } },
			createElement(PakkiMfm, { text: 'hello :custom:' }),
		));
		expect(isPakkiNotoEmojiFontRequested()).toBe(false);

		const failingImporter = vi.fn().mockRejectedValueOnce(new Error('network error')).mockResolvedValueOnce(undefined);
		await ensurePakkiNotoEmojiFontLoaded(failingImporter);
		expect(isPakkiNotoEmojiFontRequested()).toBe(false);
		await ensurePakkiNotoEmojiFontLoaded(failingImporter);
		expect(isPakkiNotoEmojiFontRequested()).toBe(true);

		resetPakkiNotoEmojiFontForTest();
		mount(createElement(PakkiMfmProvider, { value: { emojiStyle: 'noto' } },
			createElement(PakkiEmoji, { emoji: '❤️' }),
		));
		expect(isPakkiNotoEmojiFontRequested()).toBe(true);
	});
});
