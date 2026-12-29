/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { dateTimeFormat } from '@@/js/intl-const.js';
import {
	PakkiHostProvider,
	resetPakkiApiRuntime,
	setPakkiApiRuntime,
} from '../src/index.js';
import { setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import { PakkiMfmProvider } from '../src/mfm/index.js';
import {
	clearPakkiUrlPreviewCacheForTest,
	PakkiBlurhash,
	PakkiCwButton,
	PakkiDriveFileThumbnail,
	PakkiImgWithBlurhash,
	PakkiMediaList,
	PakkiNoteHeader,
	PakkiNoteMediaGrid,
	PakkiNoteProvider,
	PakkiNoteSimple,
	PakkiNoteSub,
	PakkiPoll,
	PakkiReactionIcon,
	PakkiReactionsViewer,
	PakkiSubNoteContent,
	PakkiUrlPreview,
	PakkiUserName,
} from '../src/note/index.js';
import { clearPakkiOverlaysForTest, PakkiOverlayHost } from '../src/overlays/PakkiOverlayHost.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiNoteContextValue, PakkiUrlPreviewSummary } from '../src/note/index.js';
import type { PakkiMfmContextValue } from '../src/mfm/index.js';
import type { PakkiBridge, PakkiSnapshot } from '../src/core/types.js';
import type * as Misskey from 'misskey-js';
import type { Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TINY_IMG_DATA = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>';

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

function makeSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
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
		...overrides,
	};
}

function makeBridge(navigateSpy = vi.fn()): PakkiBridge {
	const snap = makeSnapshot();
	return {
		subscribe: () => () => {},
		getSnapshot: () => snap,
		actions: {
			navigate: navigateSpy,
		} as unknown as PakkiBridge['actions'],
		dispose: () => {},
	};
}

function makeUser(overrides: Partial<Misskey.entities.UserLite> = {}): Misskey.entities.UserLite {
	return {
		id: 'u1',
		username: 'alice',
		name: 'Alice',
		host: null,
		avatarUrl: TINY_IMG_DATA,
		avatarBlurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
		avatarDecorations: [],
		isBot: false,
		isCat: false,
		emojis: {},
		onlineStatus: 'online',
		badgeRoles: [],
		...overrides,
	};
}

function makeFile(overrides: Partial<Misskey.entities.DriveFile> = {}): Misskey.entities.DriveFile {
	return {
		id: 'f1',
		createdAt: '2026-01-01T00:00:00.000Z',
		name: 'photo.png',
		type: 'image/png',
		md5: '0000',
		size: 2048,
		isSensitive: false,
		blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
		properties: { width: 120, height: 80 },
		url: TINY_IMG_DATA,
		thumbnailUrl: TINY_IMG_DATA,
		comment: 'alt text',
		folderId: null,
		userId: 'u1',
		...overrides,
	};
}

function makeNote(overrides: Partial<Misskey.entities.Note> = {}): Misskey.entities.Note {
	return {
		id: 'note-1',
		createdAt: '2026-01-01T12:00:00.000Z',
		text: 'Hello Pakki note',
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

describe('Batch 1.4 React note sub-blocks components', () => {
	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		setPakkiMotionEnabledGetter(() => false);
		window.document.body.dataset.ui = 'pakki';
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
		clearPakkiUrlPreviewCacheForTest();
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
		delete window.document.body.dataset.ui;
		setPakkiMotionEnabledGetter(null);
	});

	it('renders PakkiUserName, PakkiCwButton, and PakkiNoteHeader with indicators & remote popover trigger', () => {
		const navSpy = vi.fn();
		const cwUpdateSpy = vi.fn();
		const remoteNote = makeNote({
			id: 'n-remote',
			updatedAt: '2026-01-01T12:10:00.000Z',
			visibility: 'followers',
			localOnly: true,
			user: makeUser({
				username: 'bob',
				name: null,
				host: 'remote.example',
				isBot: true,
				badgeRoles: [{ name: 'Mod', iconUrl: TINY_IMG_DATA, displayOrder: 1 }],
				instance: {
					name: 'Remote',
					softwareName: 'misskey',
					softwareVersion: '2026.1',
					iconUrl: TINY_IMG_DATA,
					faviconUrl: null,
					themeColor: '#3b82f6',
				},
			}),
		});

		const el = mount(createElement(PakkiHostProvider, { bridge: makeBridge(navSpy) },
			createElement(PakkiMfmProvider, { value: { localHost: 'local.test', localUrl: 'https://local.test' } },
				createElement('div', null,
					createElement(PakkiUserName, { user: remoteNote.user }),
					createElement(PakkiNoteHeader, { note: remoteNote }),
					createElement(PakkiCwButton, {
						modelValue: false,
						onUpdateModelValue: cwUpdateSpy,
						text: 'Secret text',
						files: [makeFile()],
						poll: { multiple: false, expiresAt: null, choices: [] },
					}),
				),
			),
		));

		expect(el.textContent).toContain('bob');
		expect(el.textContent).toContain('bot');
		expect(el.textContent).toContain('remote.example');
		expect(el.querySelector('i.ti-pencil')).not.toBeNull();
		expect(el.querySelector('i.ti-lock')).not.toBeNull();
		expect(el.querySelector('i.ti-rocket-off')).not.toBeNull();
		expect(el.querySelector('[data-instance-host="remote.example"]')).not.toBeNull();
		expect(el.textContent).toContain('11 chars / 1 files / Poll');

		const cwBtn = el.querySelector('button._button');
		expect(cwBtn).not.toBeNull();
		act(() => {
			cwBtn?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
		});
		expect(cwUpdateSpy).toHaveBeenCalledWith(true);
	});

	it('reveals only the exact date on hover and keyboard focus, without losing the note link', () => {
		const navigate = vi.fn();
		const parentKey = vi.fn();
		const note = makeNote();
		const el = mount(createElement(PakkiHostProvider, { bridge: makeBridge(navigate) },
			createElement('div', { onKeyDown: parentKey }, createElement(PakkiNoteHeader, { note })),
		));
		const link = el.querySelector<HTMLAnchorElement>('a[data-pakki-note-time]')!;
		const visibleText = () => link.querySelector('[aria-hidden="false"]')?.textContent;
		const relative = visibleText();
		const exact = dateTimeFormat.format(new Date(note.createdAt));
		expect(link.getAttribute('href')).toBe('/notes/note-1');
		expect(link.querySelector('time')?.dateTime).toBe(note.createdAt);
		expect(link.querySelector('[title]')).toBeNull();
		expect(relative).not.toBe(exact);
		const [shortText, longText] = link.querySelectorAll('time > span');
		vi.spyOn(shortText as HTMLElement, 'offsetWidth', 'get').mockReturnValue(42);
		vi.spyOn(longText as HTMLElement, 'offsetWidth', 'get').mockReturnValue(121);
		act(() => {
			link.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
		});
		expect(visibleText()).toBe(exact);
		expect(link.style.getPropertyValue('--time-extra-width')).toBe('79px');
		act(() => {
			link.dispatchEvent(new window.PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse' }));
		});
		expect(visibleText()).toBe(relative);
		act(() => link.focus());
		expect(visibleText()).toBe(exact);
		act(() => {
			link.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
		});
		expect(visibleText()).toBe(relative);
		act(() => {
			link.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
			link.click();
		});
		expect(parentKey).not.toHaveBeenCalled();
		expect(navigate).toHaveBeenCalledExactlyOnceWith('/notes/note-1');
	});

	it('leaves modified desktop clicks to the browser', () => {
		const navigate = vi.fn();
		const el = mount(createElement(PakkiHostProvider, { bridge: makeBridge(navigate) },
			createElement(PakkiNoteHeader, { note: makeNote() }),
		));
		const link = el.querySelector<HTMLAnchorElement>('a[data-pakki-note-time]')!;
		const nativeClick = vi.fn();
		el.addEventListener('click', ev => {
			nativeClick(ev.defaultPrevented);
			ev.preventDefault();
		});
		act(() => {
			link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true }));
		});
		expect(nativeClick).toHaveBeenCalledExactlyOnceWith(false);
		expect(navigate).not.toHaveBeenCalled();
	});

	it('toggles a quote timestamp on touch and consumes only the outside dismissal press', () => {
		const navigate = vi.fn();
		const openNote = vi.fn();
		const el = mount(createElement(PakkiHostProvider, { bridge: makeBridge(navigate) },
			createElement('div', { onClick: openNote }, createElement(PakkiNoteSimple, { note: makeNote() })),
		));
		const link = el.querySelector<HTMLAnchorElement>('a[data-pakki-note-time]')!;
		const outside = el.firstElementChild!;
		const tap = (target: Element) => {
			const click = new window.MouseEvent('click', { bubbles: true, cancelable: true });
			act(() => {
				target.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
				target.dispatchEvent(new window.PointerEvent('pointerup', { bubbles: true, pointerType: 'touch' }));
				target.dispatchEvent(click);
			});
			return click.defaultPrevented;
		};
		expect(tap(link)).toBe(true);
		expect(link.dataset.pakkiNoteTime).toBe('absolute');
		expect(tap(link)).toBe(true);
		expect(link.dataset.pakkiNoteTime).toBe('relative');
		tap(link);
		expect(tap(outside)).toBe(true);
		expect(link.dataset.pakkiNoteTime).toBe('relative');
		expect(openNote).not.toHaveBeenCalled();
		expect(navigate).not.toHaveBeenCalled();
		expect(tap(outside)).toBe(false);
		expect(openNote).toHaveBeenCalledTimes(1);
		act(() => {
			link.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
			link.click();
		});
		expect(navigate).toHaveBeenCalledExactlyOnceWith('/notes/note-1');
	});

	it('does not let a cancelled touch or an unmounted reply consume a later click', () => {
		const navigate = vi.fn();
		const el = mount(createElement(PakkiHostProvider, { bridge: makeBridge(navigate) },
			createElement(PakkiNoteSub, { note: makeNote() }),
		));
		const link = el.querySelector<HTMLAnchorElement>('a[data-pakki-note-time]')!;
		act(() => {
			link.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
			link.dispatchEvent(new window.PointerEvent('pointercancel', { bubbles: true, pointerType: 'touch' }));
			link.click();
		});
		expect(navigate).toHaveBeenCalledExactlyOnceWith('/notes/note-1');
		act(() => {
			link.dispatchEvent(new window.PointerEvent('click', { bubbles: true, cancelable: true, pointerType: 'touch' }));
		});
		expect(link.dataset.pakkiNoteTime).toBe('absolute');
		act(() => roots.pop()!.unmount());
		const click = new window.MouseEvent('click', { bubbles: true, cancelable: true });
		el.dispatchEvent(click);
		expect(click.defaultPrevented).toBe(false);
	});

	it('renders Blurhash canvas and reveals sensitive thumbnail in PakkiNoteMediaGrid', async () => {
		const note = makeNote({
			files: [
				makeFile({ id: 'f-sec', isSensitive: true }),
				makeFile({ id: 'f-doc', name: 'doc.pdf', type: 'application/pdf', thumbnailUrl: null }),
			],
		});

		const el = mount(createElement(PakkiNoteProvider, { value: { nsfw: 'respect' } },
			createElement('div', null,
				createElement(PakkiBlurhash, { blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj', width: 120, height: 60 }),
				createElement(PakkiImgWithBlurhash, { src: TINY_IMG_DATA, hash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj' }),
				createElement(PakkiDriveFileThumbnail, { file: note.files![1]!, fit: 'cover' }),
				createElement(PakkiNoteMediaGrid, { note, square: true }),
			),
		));

		expect(el.querySelector('canvas')).not.toBeNull();
		expect(el.querySelector('i.ti-file-text')).not.toBeNull();
		expect(el.textContent).toContain('Sensitive');

		const anchorBefore = el.querySelector('[data-scroll-anchor="note-1:f-sec"]');
		expect(anchorBefore?.tagName).toBe('DIV');

		await act(async () => {
			anchorBefore?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
			await Promise.resolve();
		});

		const anchorAfter = el.querySelector('[data-scroll-anchor="note-1:f-sec"]');
		expect(anchorAfter?.tagName).toBe('A');
	});

	it('renders PakkiMediaList variants and opens PakkiMediaLightbox on revealed media click', async () => {
		const files: Misskey.entities.DriveFile[] = [
			makeFile({ id: 'img1', type: 'image/png', isSensitive: false }),
			makeFile({ id: 'vid1', name: 'clip.mp4', type: 'video/mp4', thumbnailUrl: null }),
			makeFile({ id: 'aud1', name: 'song.mp3', type: 'audio/mpeg', thumbnailUrl: null }),
			makeFile({ id: 'bin1', name: 'archive.bin', type: 'application/octet-stream', thumbnailUrl: null }),
		];

		const el = mount(createElement(PakkiNoteProvider, { value: { nsfw: 'respect' } },
			createElement('div', null,
				createElement(PakkiOverlayHost),
				createElement(PakkiMediaList, { mediaList: files }),
			),
		));

		expect(el.querySelector('a[download="archive.bin"]')).not.toBeNull();
		expect(el.querySelector('svg[viewBox="0 0 2911.5 735.42"]')).not.toBeNull();
		expect(el.textContent).toContain('ALT');

		const firstImgBox = el.querySelector('img[data-marker]')?.closest('div');
		expect(firstImgBox).not.toBeNull();

		await act(async () => {
			firstImgBox?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
			await Promise.resolve();
		});

		expect(window.document.body.querySelector('[role="dialog"]')).not.toBeNull();
	});

	it('reserves single-image aspect ratio in default layout and sets intrinsic img dimensions', () => {
		const singleImg = makeFile({
			id: 'single-img',
			type: 'image/png',
			isSensitive: false,
			properties: { width: 800, height: 600 },
		});

		const el = mount(createElement(PakkiNoteProvider, {
			value: {
				nsfw: 'ignore',
				enableHighQualityImagePlaceholders: false,
			},
		}, createElement(PakkiMediaList, { mediaList: [singleImg] })));

		const imgEl = el.querySelector('img[data-marker]') as HTMLImageElement | null;
		expect(imgEl).not.toBeNull();
		expect(imgEl?.getAttribute('width')).toBe('800');
		expect(imgEl?.getAttribute('height')).toBe('600');

		const gallery = imgEl?.closest('[class*="n1"]') as HTMLElement | null;
		expect(gallery?.style.aspectRatio).toBe('800 / 600');
	});

	it('renders PakkiPoll countdown, show-result toggle, and confirmation-backed vote flow', async () => {
		const voteSpy = vi.fn().mockResolvedValue(undefined);
		const futureIso = new Date(Date.now() + 90_000).toISOString();

		const el = mount(createElement(PakkiNoteProvider, { value: { currentUser: makeUser(), onVotePoll: voteSpy } },
			createElement('div', null,
				createElement(PakkiOverlayHost),
				createElement(PakkiPoll, {
					noteId: 'poll-1',
					multiple: false,
					expiresAt: futureIso,
					choices: [
						{ text: 'Tea', votes: 2, isVoted: false },
						{ text: 'Coffee', votes: 3, isVoted: false },
					],
				}),
			),
		));

		const toggleLink = el.querySelector('a');
		expect(toggleLink?.textContent).toBe('Show results');
		act(() => {
			toggleLink?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
		});
		expect(el.textContent).toContain('(2)');
		expect(el.textContent).toContain('5 votes');

		const firstChoice = el.querySelector('li');
		await act(async () => {
			firstChoice?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
			await Promise.resolve();
		});

		const dialog = window.document.body.querySelector('[role="dialog"]');
		expect(dialog?.textContent).toContain('Vote for "Tea"?');
		const okBtn = dialog?.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement | null;
		expect(okBtn).not.toBeNull();

		await act(async () => {
			okBtn?.click();
			await Promise.resolve();
			await Promise.resolve();
		});

		expect(voteSpy).toHaveBeenCalledWith('poll-1', 0);
		expect(el.textContent).toContain('Voted');
	});

	it('converges cleanly when PakkiPoll vote returns ALREADY_VOTED', async () => {
		const fetchSpy = vi.fn().mockResolvedValue({
			ok: true,
			status: 200,
			headers: new window.Headers({ 'content-type': 'application/json' }),
			json: async () => ({
				id: 'poll-already',
				createdAt: '2026-12-29T00:00:00.000Z',
				userId: 'u1',
				user: makeUser(),
				visibility: 'public',
				poll: {
					multiple: false,
					expiresAt: null,
					choices: [
						{ text: 'Tea', votes: 4, isVoted: true },
						{ text: 'Coffee', votes: 3, isVoted: false },
					],
				},
			}),
		});
		const prevFetch = globalThis.fetch;
		globalThis.fetch = fetchSpy as unknown as typeof globalThis.fetch;
		const voteSpy = vi.fn().mockRejectedValue({
			code: 'ALREADY_VOTED',
			id: '0963fc77-efac-419b-9424-b391608dc6d8',
		});
		try {
			const el = mount(createElement(PakkiNoteProvider, { value: { currentUser: makeUser(), onVotePoll: voteSpy } },
				createElement('div', null,
					createElement(PakkiOverlayHost),
					createElement(PakkiPoll, {
						noteId: 'poll-already',
						multiple: false,
						expiresAt: null,
						choices: [
							{ text: 'Tea', votes: 2, isVoted: false },
							{ text: 'Coffee', votes: 3, isVoted: false },
						],
					}),
				),
			));
			await act(async () => {
				el.querySelector('li')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
				await Promise.resolve();
			});
			const okBtn = window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement | null;
			await act(async () => {
				okBtn?.click();
				await Promise.resolve();
				await Promise.resolve();
				await Promise.resolve();
			});
			expect(voteSpy).toHaveBeenCalledWith('poll-already', 0);
			expect(el.textContent).toContain('Voted');
			expect(el.textContent).toContain('(4)');
		} finally {
			globalThis.fetch = prevFetch;
		}
	});

	it('shows the original destination and opens the external menu from compact preview cards only for external links', () => {
		const onNavigate = vi.fn();
		const url = 'https://music.youtube.com/watch?v=3#part';
		const el = mount(createElement(PakkiMfmProvider, { value: { localUrl: 'https://local.test' } },
			createElement(PakkiNoteProvider, { value: { onNavigate } },
				createElement(PakkiUrlPreview, { url, compact: true, initialSummary: null }),
				createElement(PakkiUrlPreview, { url: 'https://local.test/notes/123', compact: true, initialSummary: null }),
				createElement(PakkiOverlayHost),
			),
		));
		const [external, local] = el.querySelectorAll<HTMLAnchorElement>('a');
		expect(local.querySelector('.ti-external-link')).toBeNull();
		act(() => local.click());
		expect(onNavigate).toHaveBeenCalledWith('/notes/123');
		expect(external.querySelector('footer bdi')?.textContent).toBe('music.youtube.com');
		expect(external.querySelector('footer .ti-external-link')).not.toBeNull();
		const click = new window.MouseEvent('click', { bubbles: true, cancelable: true });
		act(() => { external.querySelector('h1')!.dispatchEvent(click); });
		expect(click.defaultPrevented).toBe(true);
		expect(window.document.querySelector<HTMLAnchorElement>('[data-pakki-external="menu"] a')?.href).toBe(url);
		expect(onNavigate).toHaveBeenCalledTimes(1);
	});

	it('loads tweet and player frames only after explicit activation, including on reused detail cards', async () => {
		const tweet = 'https://x.com/example/status/123';
		const video = 'https://video.example/watch';
		const player = 'https://video.example/embed/42';
		const ctx: PakkiNoteContextValue = {
			expandUrlPreviewAutomatically: true,
			fetchUrlPreview: async url => url === tweet ? null : {
				url, title: 'Video', icon: null, thumbnail: null, sitename: 'VideoSite', description: null, sensitive: false,
				player: { url: player, width: 16, height: 9 },
			},
		};
		const preview = (url: string) => createElement(PakkiNoteProvider, { value: ctx },
			createElement(PakkiUrlPreview, { url, detail: true }),
		);
		const el = window.document.createElement('div');
		const root = createRoot(el);
		roots.push(root);
		act(() => root.render(preview(tweet)));
		const frame = () => el.querySelector('iframe');
		expect(frame()).toBeNull();
		await act(async () => { await Promise.resolve(); });
		expect(frame()).toBeNull();
		act(() => el.querySelector('button')!.click());
		expect(frame()?.src).toContain('platform.twitter.com/embed/');
		await act(async () => root.render(preview(video)));
		expect(frame()).toBeNull();
		expect(el.textContent).toContain('VideoSite');
		act(() => el.querySelector('button')!.click());
		expect(frame()?.src.split('?')[0]).toBe(player);
		await act(async () => root.render(preview(tweet)));
		expect(frame()).toBeNull();
	});

	it('renders PakkiUrlPreview card, compact error state, player toggle, and AP note expansion', async () => {
		const summary: PakkiUrlPreviewSummary = {
			url: 'https://video.example/watch?v=1',
			title: 'Sample Video',
			description: 'Video description text',
			icon: TINY_IMG_DATA,
			thumbnail: TINY_IMG_DATA,
			sitename: 'VideoSite',
			sensitive: false,
			player: {
				url: 'https://www.youtube.com/embed/dQw4w9WgXcQ',
				width: 16,
				height: 9,
				allow: ['autoplay', 'fullscreen'],
			},
			activityPub: null,
		};
		const apSummary: PakkiUrlPreviewSummary = {
			url: 'https://remote.example/notes/ap1',
			title: 'Remote Post',
			description: 'AP preview card',
			icon: TINY_IMG_DATA,
			thumbnail: null,
			sitename: 'RemoteMisskey',
			sensitive: false,
			player: {
				url: null,
				width: null,
				height: null,
			},
			activityPub: 'https://remote.example/notes/ap1',
		};

		const apNote = makeNote({ id: 'ap-1', text: 'Expanded remote note' });
		const noteCtx: PakkiNoteContextValue = {
			currentUser: makeUser(),
			fetchApNote: vi.fn().mockResolvedValue(apNote),
		};

		const el = mount(createElement(PakkiNoteProvider, { value: noteCtx },
			createElement('div', null,
				createElement(PakkiUrlPreview, { url: 'https://video.example/watch?v=1', initialSummary: summary }),
				createElement(PakkiUrlPreview, { url: 'https://remote.example/notes/ap1', initialSummary: apSummary }),
				createElement(PakkiUrlPreview, { url: 'https://broken.example/404', compact: true, initialSummary: null }),
			),
		));

		expect(el.textContent).toContain('Sample Video');
		expect(el.textContent).toContain('Failed to preview URL');

		const buttons = Array.from(el.querySelectorAll('button'));
		const openPlayerBtn = buttons.find((b) => b.textContent?.includes('Open player'));
		expect(openPlayerBtn).toBeDefined();

		act(() => {
			openPlayerBtn?.click();
		});

		const iframe = el.querySelector('iframe');
		expect(iframe?.getAttribute('src')).toContain('youtube.com/embed');

		const closePlayerBtn = el.querySelector('button');
		act(() => {
			closePlayerBtn?.click();
		});
		expect(el.querySelector('iframe')).toBeNull();

		const expandApBtn = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Expand post'));
		expect(expandApBtn).toBeDefined();
		await act(async () => {
			expandApBtn?.click();
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(el.textContent).toContain('Expanded remote note');
	});

	it('renders PakkiReactionsViewer, respects disableReactionsViewer, toggles reactions, and opens hover tooltip', async () => {
		vi.useFakeTimers();
		const toggleSpy = vi.fn().mockResolvedValue(undefined);
		const onReactFeedback = vi.fn();
		const reactor = makeUser({ id: 'u-react', username: 'reactor', name: 'Reactor User' });
		const fetchReactionsSpy = vi.fn().mockResolvedValue([
			{ id: 'r1', createdAt: '2026-01-01T00:00:00.000Z', type: '👍', user: reactor },
		]);

		const noteCtx: PakkiNoteContextValue = {
			currentUser: makeUser(),
			onToggleReaction: toggleSpy,
			onReactFeedback,
			fetchNoteReactions: fetchReactionsSpy,
		};

		const el = mount(createElement(PakkiNoteProvider, { value: noteCtx },
			createElement(PakkiMfmProvider, { value: { emojiStyle: 'native', getLocalCustomEmojiUrl: () => TINY_IMG_DATA, hasLocalEmoji: () => true } as Partial<PakkiMfmContextValue> },
				createElement('div', null,
					createElement(PakkiReactionIcon, { reaction: ':blobcat@.:', emojiUrl: TINY_IMG_DATA }),
					createElement(PakkiReactionsViewer, {
						noteId: 'n-react',
						reactions: { '👍': 2, ':blobcat@.:': 1 },
						reactionEmojis: { blobcat: TINY_IMG_DATA },
						myReaction: '👍',
					}),
					createElement(PakkiReactionsViewer, {
						noteId: 'n-hidden',
						reactions: { '👍': 1 },
						reactionEmojis: {},
						myReaction: null,
						disableReactionsViewer: true,
					}),
				),
			),
		));

		const pillButtons = Array.from(el.querySelectorAll('button._button'));
		expect(pillButtons).toHaveLength(2);

		await act(async () => {
			pillButtons[0]?.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
			await vi.advanceTimersByTimeAsync(120);
		});

		expect(fetchReactionsSpy).toHaveBeenCalledWith('n-react', '👍', 10);
		const tooltip = window.document.body.querySelector('[role="tooltip"]');
		expect(tooltip?.textContent).toContain('Reactor User');
		expect(onReactFeedback).not.toHaveBeenCalled();

		await act(async () => {
			pillButtons[1]?.dispatchEvent(new window.PointerEvent('click', { bubbles: true, pointerType: 'touch' }));
			await Promise.resolve();
		});
		expect(toggleSpy).toHaveBeenCalledWith('n-react', ':blobcat@.:', '👍');
		expect(onReactFeedback).toHaveBeenCalledOnce();
	});

	it('shows the matching users on hold, ignores the release click, and cancels movement and late results', async () => {
		vi.useFakeTimers();
		const onToggleReaction = vi.fn();
		const rows = [{ id: 'r1', createdAt: '2026-01-01T00:00:00.000Z', type: '👍', user: makeUser({ name: 'Ada' }) }];
		const pending = Promise.withResolvers<Misskey.entities.NoteReaction[]>();
		const fetchNoteReactions = vi.fn().mockResolvedValueOnce(rows).mockReturnValueOnce(pending.promise);
		const el = mount(createElement(PakkiNoteProvider, { value: { currentUser: makeUser(), fetchNoteReactions, onToggleReaction } },
			createElement(PakkiReactionsViewer, { noteId: 'n-touch', reactions: { '👍': 1 }, reactionEmojis: {}, myReaction: null }),
		));
		const pill = el.querySelector('button')!;
		const pointer = (type: string, clientY = 20) => pill.dispatchEvent(new window.PointerEvent(type, {
			isPrimary: true, pointerType: 'touch', pointerId: 4, button: 0, clientY, bubbles: true, cancelable: true,
		}));
		const hold = async () => {
			await act(async () => {
				pointer('pointerdown');
				await vi.advanceTimersByTimeAsync(500);
				pointer('pointerup');
				pill.click();
			});
		};
		await act(async () => {
			pointer('pointerdown');
			pointer('pointermove', 50);
			await vi.advanceTimersByTimeAsync(500);
			pointer('pointercancel');
		});
		expect(fetchNoteReactions).not.toHaveBeenCalled();
		await hold();
		expect(fetchNoteReactions).toHaveBeenCalledWith('n-touch', '👍', 10);
		const tip = () => window.document.querySelector('[role="tooltip"]');
		expect(tip()?.textContent).toContain('Ada');
		act(() => { window.dispatchEvent(new Event('scroll')); });
		await act(async () => vi.advanceTimersByTimeAsync(200));
		expect(tip()).toBeNull();
		await hold();
		act(() => { window.dispatchEvent(new Event('scroll')); });
		await act(async () => { pending.resolve(rows); });
		expect(tip()).toBeNull();
		expect(onToggleReaction).not.toHaveBeenCalled();
		await act(async () => {
			pointer('pointerdown');
			pointer('pointerup');
			pill.click();
		});
		expect(onToggleReaction).toHaveBeenCalledOnce();
	});

	it('renders PakkiSubNoteContent, PakkiNoteSimple, and PakkiNoteSub with smooth file collapse, word mute, and depth=5 thread limit', async () => {
		const threadReply = makeNote({
			id: 'reply-depth2',
			text: 'Nested reply text',
			replyId: 'note-root',
		});
		const longNote = makeNote({
			id: 'note-root',
			text: 'Line\n'.repeat(12),
			cw: null,
			files: [makeFile()],
			poll: {
				multiple: false,
				expiresAt: null,
				choices: [{ text: 'Yes', votes: 1, isVoted: false }],
			},
		});
		const cwNote = makeNote({
			id: 'note-cw',
			cw: 'Read warning',
			text: 'Hidden body inside CW',
		});
		const mutedNote = makeNote({
			id: 'note-muted',
			userId: 'other-user',
			user: makeUser({ id: 'other-user', username: 'charlie', name: 'Charlie' }),
			text: 'Spoiler word inside',
		});

		const el = mount(createElement(PakkiHostProvider, { bridge: makeBridge() },
			createElement(PakkiNoteProvider, {
				value: {
					currentUser: makeUser({ id: 'me' }),
					mutedWords: [['Spoiler']],
					fetchNoteChildren: async () => [],
				},
			},
			createElement('div', null,
				createElement(PakkiSubNoteContent, { note: longNote }),
				createElement(PakkiNoteSimple, { note: cwNote }),
				createElement(PakkiNoteSimple, { note: null }),
				createElement(PakkiNoteSub, {
					note: makeNote({ id: 'sub-parent', text: 'Parent line' }),
					detail: true,
					depth: 1,
					threadContinue: true,
					initialReplies: [threadReply],
					mock: true,
				}),
				createElement(PakkiNoteSub, {
					note: makeNote({ id: 'sub-deep', text: 'Deep leaf' }),
					detail: true,
					depth: 5,
					mock: true,
				}),
				createElement(PakkiNoteSub, {
					note: mutedNote,
					mock: true,
				}),
			),
			),
		));

		const filesToggle = el.querySelector('[data-pakki-files-toggle="true"]');
		const filesWrap = el.querySelector('[data-pakki-files-wrap="true"]');
		expect(filesToggle?.getAttribute('aria-expanded')).toBe('false');
		expect(filesWrap?.hasAttribute('inert')).toBe(true);

		act(() => {
			filesToggle?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
		});
		expect(filesToggle?.getAttribute('aria-expanded')).toBe('true');
		expect(filesWrap?.hasAttribute('inert')).toBe(false);

		const longMoreBtn = el.querySelector('[data-pakki-long-toggle="more"]');
		expect(longMoreBtn).not.toBeNull();
		act(() => {
			longMoreBtn?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
		});
		expect(el.querySelector('[data-pakki-long-toggle="less"]')).not.toBeNull();

		expect(el.textContent).toContain('Read warning');
		expect(el.textContent).not.toContain('Hidden body inside CW');
		const cwBtn = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Show more'));
		act(() => {
			cwBtn?.click();
		});
		expect(el.textContent).toContain('Hidden body inside CW');

		expect(el.textContent).toContain('Deleted note');
		expect(el.querySelector('[data-pakki-thread-node="true"]')).not.toBeNull();
		expect(el.querySelector('[data-pakki-thread-avatar="true"]')).not.toBeNull();
		expect(el.querySelector('[data-pakki-thread-line="true"]')).not.toBeNull();
		expect(el.textContent).toContain('Nested reply text');
		expect(el.textContent).toContain('Continue thread');

		expect(el.textContent).toContain('Charlie said something');
		const mutedRevealCard = Array.from(el.querySelectorAll('div')).find((d) => d.textContent === 'Charlie said something');
		act(() => {
			mutedRevealCard?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
		});
		expect(el.textContent).toContain('Spoiler word inside');

		await act(async () => {
			await Promise.resolve();
			await Promise.resolve();
		});
	});

	it('drives PakkiPoll result fill bars using scaleX compositor transforms rather than width', () => {
		const futureIso = new Date(Date.now() + 90_000).toISOString();
		const el = mount(createElement(PakkiNoteProvider, { value: {} },
			createElement(PakkiPoll, {
				noteId: 'poll-scale',
				multiple: false,
				expiresAt: futureIso,
				choices: [
					{ text: 'Alpha', votes: 2, isVoted: false },
					{ text: 'Beta', votes: 6, isVoted: false },
				],
			}),
		));

		const toggleLink = el.querySelector('a');
		act(() => {
			toggleLink?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
		});

		const bars = Array.from(el.querySelectorAll<HTMLDivElement>('li > div'));
		expect(bars).toHaveLength(2);
		expect(bars[0]!.style.transform).toBe('scaleX(0.2500)');
		expect(bars[1]!.style.transform).toBe('scaleX(0.7500)');
		expect(bars[0]!.style.width).toBe('');
		expect(bars[1]!.style.width).toBe('');
	});

	it('handles malformed URLs without crashing and sandboxes pop-out player iframes', () => {
		expect(() => mount(createElement(PakkiNoteProvider, { value: {} },
			createElement(PakkiUrlPreview, { url: 'https://[' }),
			createElement(PakkiUrlPreview, { url: 'https://example.com:999999' }),
			createElement(PakkiUrlPreview, { url: 'javascript:alert(1)' }),
		))).not.toThrow();

		const badPlayerSummary: PakkiUrlPreviewSummary = {
			url: 'https://video.example/watch?v=bad',
			title: 'Bad Player',
			description: null,
			icon: null,
			thumbnail: null,
			sitename: 'VideoSite',
			sensitive: false,
			player: {
				url: 'https://[',
				width: 16,
				height: 9,
				allow: null,
			},
			activityPub: null,
		};

		const goodPlayerSummary: PakkiUrlPreviewSummary = {
			...badPlayerSummary,
			url: 'https://video.example/watch?v=good',
			title: 'Good Player',
			player: {
				url: 'https://www.youtube.com/embed/dQw4w9WgXcQ',
				width: 16,
				height: 9,
				allow: ['autoplay'],
			},
		};

		const el = mount(createElement(PakkiNoteProvider, { value: {} },
			createElement('div', null,
				createElement(PakkiOverlayHost),
				createElement(PakkiUrlPreview, { url: 'https://video.example/watch?v=bad', initialSummary: badPlayerSummary }),
				createElement(PakkiUrlPreview, { url: 'https://video.example/watch?v=good', initialSummary: goodPlayerSummary }),
			),
		));

		const openWindowButtons = Array.from(el.querySelectorAll('button')).filter((b) => b.textContent?.includes('Open in window'));
		expect(openWindowButtons.length).toBe(2);

		act(() => {
			openWindowButtons[0]?.click();
		});
		expect(window.document.body.querySelector('iframe')).toBeNull();

		act(() => {
			openWindowButtons[1]?.click();
		});
		const modalIframe = window.document.body.querySelector('iframe');
		expect(modalIframe).not.toBeNull();
		expect(modalIframe?.getAttribute('sandbox')).toContain('allow-scripts');
		expect(modalIframe?.getAttribute('sandbox')).toContain('allow-same-origin');
		expect(modalIframe?.getAttribute('sandbox')).not.toContain('allow-top-navigation');

		const inlineOpenBtns = Array.from(el.querySelectorAll('button')).filter((b) => b.textContent?.includes('Open player'));
		act(() => {
			inlineOpenBtns[0]?.click();
		});
		expect(el.textContent).toContain('Invalid URL');
	});

	it('renders img in dataSaverMedia without HQ placeholder and preserves revealed state across noteCtx rebuilds', async () => {
		const img = makeFile({ id: 'img-ds-1', isSensitive: false, blurhash: null });
		const containerEl = window.document.createElement('div');
		window.document.body.appendChild(containerEl);
		const root = createRoot(containerEl);
		roots.push(root);
		containers.push(containerEl);

		act(() => {
			root.render(createElement(
				PakkiNoteProvider,
				{ value: { dataSaverMedia: true, enableHighQualityImagePlaceholders: false } },
				createElement(PakkiMediaList, { mediaList: [img] }),
			));
		});
		expect(containerEl.querySelector('img')).toBeNull();

		const clickable = containerEl.querySelector<HTMLElement>('[class*="imageHidden"]') ?? containerEl.querySelector<HTMLElement>('div > div');
		await act(async () => {
			clickable?.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
			await Promise.resolve();
		});
		expect(containerEl.querySelector('img')).not.toBeNull();

		act(() => {
			root.render(createElement(
				PakkiNoteProvider,
				{ value: { dataSaverMedia: true, enableHighQualityImagePlaceholders: false } },
				createElement(PakkiMediaList, { mediaList: [img] }),
			));
		});
		expect(containerEl.querySelector('img')).not.toBeNull();
	});

	it('applies optimistic pill toggle at 0ms without error alerts on transient failure and replaces reactions atomically in one idempotent create request', async () => {
		const requestMock = vi.fn(async (endpoint: string) => {
			if (endpoint === 'notes/reactions/create') {
				throw new TypeError('Failed to fetch');
			}
			return {};
		});
		setPakkiApiRuntime({
			request: requestMock as unknown as NonNullable<Parameters<typeof setPakkiApiRuntime>[0]>['request'],
			requestGet: async () => ([] as never),
			connectChannel: () => ({
				on: () => {},
				off: () => {},
				send: () => {},
				dispose: () => {},
			}),
			subscribeNote: () => () => {},
		});

		try {
			const onReactionToggled = vi.fn();
			const noteCtx: PakkiNoteContextValue = {
				currentUser: makeUser({ id: 'pill-user' }),
				confirmWhenReacting: false,
			};

			// Case 1: transient failure keeps optimistic toggle (no rollback, no alert dialog) and persists outbox entry
			const el1 = mount(createElement(PakkiNoteProvider, { value: noteCtx },
				createElement(PakkiMfmProvider, { value: { emojiStyle: 'native' } as Partial<PakkiMfmContextValue> },
					createElement(PakkiOverlayHost),
					createElement(PakkiReactionsViewer, {
						noteId: 'n-fail-1',
						reactions: { '👍': 2 },
						reactionEmojis: {},
						myReaction: null,
						onReactionToggled,
					}),
				),
			));
			const pill1 = el1.querySelector('button._button') as HTMLButtonElement;
			await act(async () => {
				pill1.click();
				await Promise.resolve();
			});
			expect(onReactionToggled).toHaveBeenCalledWith('👍', 1);
			expect(window.document.querySelector('[role="alertdialog"]')).toBeNull();
			expect(window.localStorage.getItem('miux:outbox:note-reactions:pill-user')).toContain('n-fail-1');

			// Case 2: switch reaction 👍 -> 🔥 updates optimistically and sends atomic create (no delete request) with Idempotency-Key
			requestMock.mockClear();
			onReactionToggled.mockClear();
			const el2 = mount(createElement(PakkiNoteProvider, { value: noteCtx },
				createElement(PakkiMfmProvider, { value: { emojiStyle: 'native' } as Partial<PakkiMfmContextValue> },
					createElement(PakkiOverlayHost),
					createElement(PakkiReactionsViewer, {
						noteId: 'n-fail-2',
						reactions: { '👍': 1, '🔥': 2 },
						reactionEmojis: {},
						myReaction: '👍',
						onReactionToggled,
					}),
				),
			));
			const firePill = Array.from(el2.querySelectorAll('button._button')).find((b) => b.textContent?.includes('🔥')) as HTMLButtonElement;
			await act(async () => {
				firePill.click();
				await Promise.resolve();
				await Promise.resolve();
			});
			expect(onReactionToggled).toHaveBeenCalledWith('🔥', 1);
			expect(requestMock).toHaveBeenCalledTimes(1);
			expect(requestMock).toHaveBeenCalledWith(
				'notes/reactions/create',
				{ noteId: 'n-fail-2', reaction: '🔥' },
				expect.any(AbortSignal),
				undefined,
				expect.objectContaining({ idempotencyKey: expect.any(String) }),
			);
		} finally {
			resetPakkiApiRuntime();
		}
	});

	it('sets inline avgColor fallback on PakkiBlurhashCanvas, exposes loading/fetchPriority, and reuses decoded image cache across remounts', async () => {
		const { clearPakkiDecodedImages, hasPakkiDecodedImage } = await import('../src/core/decoded-image-cache.js');
		clearPakkiDecodedImages();
		let pendingDecodes: Array<() => void> = [];
		const decodeSpy = vi.spyOn(window.HTMLImageElement.prototype, 'decode').mockImplementation(() => new Promise<void>((resolve) => {
			pendingDecodes.push(resolve);
		}));
		const flushDecodes = async () => {
			await act(async () => {
				const resolvers = pendingDecodes;
				pendingDecodes = [];
				for (const resolve of resolvers) resolve();
				await Promise.resolve();
			});
		};
		try {
			const src = 'https://example.com/media-cache-test.webp';
			const hash = 'LEHV6nWB2yk8pyo0adR*.7kCMdnj';

			// Non-sensitive image defaults to loading="lazy" without display:none (so browser lazy-load triggers)
			// and does not eagerly call img.decode() before load.
			const el1 = mount(createElement(PakkiImgWithBlurhash, {
				src,
				hash,
				fetchPriority: 'low',
			}));
			const canvas1 = el1.querySelector('canvas')!;
			expect(canvas1).not.toBeNull();
			expect(canvas1.style.backgroundColor).not.toBe('');
			const img1 = el1.querySelector('img')!;
			expect(img1.getAttribute('loading')).toBe('lazy');
			expect(img1.getAttribute('fetchpriority')).toBe('low');
			expect(img1.style.display).not.toBe('none');
			expect(img1.style.opacity).toBe('0');
			expect(decodeSpy).not.toHaveBeenCalled();

			// Completing load waits for img.decode() before removing Blurhash so no blank frame leaks.
			await act(async () => {
				img1.dispatchEvent(new window.Event('load'));
			});
			expect(decodeSpy).toHaveBeenCalledTimes(1);
			expect(el1.querySelector('canvas')).not.toBeNull();
			expect(img1.style.opacity).toBe('0');

			await flushDecodes();
			expect(hasPakkiDecodedImage(src)).toBe(true);
			expect(el1.querySelector('canvas')).toBeNull();
			expect(img1.style.opacity).toBe('');

			// Remounting with the same decoded src renders ready on frame 0 without Blurhash canvas flash.
			const el2 = mount(createElement(PakkiImgWithBlurhash, {
				src,
				hash,
				loading: 'eager',
				fetchPriority: 'high',
			}));
			expect(el2.querySelector('canvas')).toBeNull();
			const img2 = el2.querySelector('img')!;
			expect(img2.getAttribute('loading')).toBe('eager');
			expect(img2.getAttribute('fetchpriority')).toBe('high');
			expect(img2.style.display).not.toBe('none');
			expect(img2.style.opacity).toBe('');

			// Error evicts the URL from cache and restores Blurhash placeholder.
			await act(async () => {
				img2.dispatchEvent(new window.Event('error'));
			});
			expect(hasPakkiDecodedImage(src)).toBe(false);
			expect(el2.querySelector('canvas')).not.toBeNull();

			// Flipping an unloaded cache-hit image from non-sensitive to sensitive must wait for real load + decode.
			await act(async () => {
				img2.dispatchEvent(new window.Event('load'));
			});
			await flushDecodes();
			expect(hasPakkiDecodedImage(src)).toBe(true);
			const flipHost = window.document.createElement('div');
			window.document.body.appendChild(flipHost);
			const flipRoot = createRoot(flipHost);
			roots.push(flipRoot);
			await act(async () => {
				flipRoot.render(createElement(PakkiImgWithBlurhash, { src, hash, sensitive: false }));
			});
			expect(flipHost.querySelector('canvas')).toBeNull();
			await act(async () => {
				flipRoot.render(createElement(PakkiImgWithBlurhash, { src, hash, sensitive: true }));
			});
			const flipImg = flipHost.querySelector('img')!;
			expect(flipImg.style.display).toBe('none');
			expect(flipHost.querySelector('canvas')).not.toBeNull();
			await act(async () => {
				flipImg.dispatchEvent(new window.Event('load'));
			});
			await flushDecodes();
			expect(flipImg.style.display).not.toBe('none');

			// Malformed blurhash falls back to valid #888 canvas backgroundColor.
			const el3 = mount(createElement(PakkiBlurhash, { blurhash: '00!', width: 64, height: 64 }));
			const canvas3 = el3.querySelector('canvas')!;
			expect(canvas3.style.backgroundColor).toBe('#888');
			const el4 = mount(createElement(PakkiBlurhash, { blurhash: 'LE~~~~', width: 64, height: 64 }));
			const canvas4 = el4.querySelector('canvas')!;
			expect(canvas4.style.backgroundColor).toBe('#888');
		} finally {
			decodeSpy.mockRestore();
			clearPakkiDecodedImages();
		}
	});

	it('reserves 16 / 9 aspect ratio in PakkiMediaList for a single image without properties dimensions', () => {
		const file = makeFile({
			id: 'dimless-img',
			type: 'image/png',
			isSensitive: false,
			properties: {},
		});
		const el = mount(createElement(PakkiNoteProvider, { value: { nsfw: 'respect' } },
			createElement(PakkiMediaList, { mediaList: [file] }),
		));
		const grid = el.querySelector<HTMLElement>('[style*="aspect-ratio"]');
		expect(grid?.style.aspectRatio).toBe('16 / 9');
	});
});
