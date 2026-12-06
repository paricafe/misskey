/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { PakkiHostProvider } from '../src/core/host-context.js';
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
		const reactor = makeUser({ id: 'u-react', username: 'reactor', name: 'Reactor User' });
		const fetchReactionsSpy = vi.fn().mockResolvedValue([
			{ id: 'r1', createdAt: '2026-01-01T00:00:00.000Z', type: '👍', user: reactor },
		]);

		const noteCtx: PakkiNoteContextValue = {
			currentUser: makeUser(),
			confirmWhenChangingReaction: false,
			onToggleReaction: toggleSpy,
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

		await act(async () => {
			pillButtons[1]?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
			await Promise.resolve();
		});
		expect(toggleSpy).toHaveBeenCalledWith('n-react', ':blobcat@.:', '👍');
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
});
