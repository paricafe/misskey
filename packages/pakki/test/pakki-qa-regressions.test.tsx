/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import '@/../test/setup-i18n.js';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type * as Misskey from 'misskey-js';
import { i18n } from '@/core/i18n.js';
import {
	closeLightbox,
	closePostForm,
	openLightbox,
	openPostForm,
	openUserPicker,
	resolveDrivePicker,
	resolveUserPicker,
} from '@/core/overlay.js';
import { getPakkiTheme } from '@/core/palette.js';
import { setAccount, type AccountWithToken } from '@/core/session.js';
import type { PakkiBridge, PakkiBridgeActions, PakkiContrastLevel, PakkiSnapshot } from '@/core/types.js';
import { DrivePickerModal } from '@/modals/DrivePickerModal.js';
import { MediaLightbox } from '@/modals/MediaLightbox.js';
import { PostFormModal } from '@/modals/PostFormModal.js';
import { UserPickerModal } from '@/modals/UserPickerModal.js';
import { NoteActions } from '@/note/NoteActions.js';
import { ThreadFold } from '@/note/ThreadFold.js';
import { PakkiApp } from '@/shell/PakkiApp.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function parseHexColor(hex: string): [number, number, number] {
	const clean = hex.replace('#', '');
	const num = Number.parseInt(clean, 16);
	return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relativeLuminance(hex: string): number {
	const [r, g, b] = parseHexColor(hex).map((v) => {
		const s = v / 255;
		return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fgHex: string, bgHex: string): number {
	const l1 = relativeLuminance(fgHex);
	const l2 = relativeLuminance(bgHex);
	return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function makeUser(id: string, username: string): Misskey.entities.UserLite {
	return {
		id,
		name: username,
		username,
		host: null,
		avatarUrl: '/avatar.png',
		avatarBlurhash: null,
		avatarDecorations: [],
		isBot: false,
		isCat: false,
		emojis: {},
		onlineStatus: 'online',
		badgeRoles: [],
	};
}

function makeNote(id: string, overrides: Partial<Misskey.entities.Note> = {}): Misskey.entities.Note {
	const user = makeUser(`u-${id}`, `user_${id}`);
	return {
		id,
		createdAt: '2026-12-04T00:00:00.000Z',
		userId: user.id,
		user,
		text: `Note ${id}`,
		cw: null,
		visibility: 'public',
		localOnly: false,
		reactionAcceptance: null,
		renoteCount: 2,
		repliesCount: 1,
		reactionCount: 4,
		reactions: { '❤️': 4 },
		reactionEmojis: {},
		fileIds: [],
		files: [],
		replyId: null,
		renoteId: null,
		...overrides,
	} as Misskey.entities.Note;
}

function makeFile(id: string, name: string, comment?: string): Misskey.entities.DriveFile {
	return {
		id,
		createdAt: '2026-12-04T00:00:00.000Z',
		name,
		type: 'image/png',
		md5: id,
		size: 1024,
		isSensitive: false,
		blurhash: null,
		properties: { width: 800, height: 600 },
		url: `https://example.test/${name}`,
		thumbnailUrl: `https://example.test/thumb-${name}`,
		comment: comment ?? null,
		folderId: null,
		folder: null,
		userId: 'u1',
		user: null,
	};
}

function makeShellSnapshot(): PakkiSnapshot {
	return {
		uiMode: 'pakki',
		viewport: 'desktop',
		fullPath: '/',
		isTimelineRoute: true,
		pageNeedWideArea: false,
		timelineSrc: 'home',
		timelineTabs: [{ key: 'home', label: 'Home', icon: 'home' }],
		timelineFilter: { withRenotes: true, withReplies: false, withSensitive: true, onlyFiles: false },
		canFilterReplies: true,
		pinnedListIds: [],
		pinnedAntennaIds: [],
		darkMode: false,
		themePreviewMode: false,
		pakkiFont: 'serif',
		pakkiContrast: 'medium',
		animation: false,
		instanceName: 'Misskey',
		instanceIconUrl: '/icon.png',
		allowSignup: false,
		user: {
			username: 'alice',
			name: 'Alice',
			avatarUrl: '/avatar.png',
			followingCount: 1,
			followersCount: 1,
			hasUnreadNotification: false,
			unreadNotificationsCount: 0,
			hasUnreadChatMessages: false,
			chatAvailable: true,
		},
		navPrimary: [{ id: 'timeline', label: 'Timeline', icon: 'home', to: '/', exact: true }],
		navSecondary: [],
		navMobileDrawer: [],
		hasSecondaryUnread: false,
		defaultVisibility: 'public',
		defaultLocalOnly: false,
		maxNoteTextLength: 3000,
	};
}

function mountNode(node: React.ReactElement) {
	const host = window.document.createElement('div');
	window.document.body.appendChild(host);
	const root = createRoot(host);
	act(() => {
		root.render(node);
	});
	return {
		host,
		unmount: () => {
			act(() => root.unmount());
			host.remove();
		},
	};
}

afterEach(() => {
	act(() => {
		closePostForm();
		closeLightbox();
		resolveDrivePicker([]);
		resolveUserPicker(null);
	});
	setAccount(null);
	window.document.body.innerHTML = '';
	vi.restoreAllMocks();
});

describe('Pakki QA regression contracts', () => {
	test('PostFormModal traps Tab focus and restores launcher focus across nested DrivePicker double Escape', async () => {
		setAccount({
			...makeUser('me', 'alice'),
			token: 'tok',
		} as unknown as AccountWithToken);

		vi.spyOn(window, 'fetch').mockImplementation(async () => (
			new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } })
		));
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
			cb(16);
			return 1;
		});

		const m = mountNode(
			<div>
				<button type="button" data-testid="launcher" onClick={() => openPostForm()}>
					Launch
				</button>
				<PostFormModal />
				<DrivePickerModal />
			</div>,
		);

		const launcher = m.host.querySelector<HTMLButtonElement>('[data-testid="launcher"]')!;
		launcher.focus();
		expect(window.document.activeElement).toBe(launcher);

		act(() => {
			launcher.click();
		});

		const composerDialog = window.document.body.querySelector<HTMLElement>('[role="dialog"]')!;
		expect(composerDialog).not.toBeNull();
		expect(composerDialog.contains(window.document.activeElement)).toBe(true);

		const focusables = Array.from(
			composerDialog.querySelectorAll<HTMLElement>('button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"])'),
		);
		const first = focusables[0];
		const last = focusables[focusables.length - 1];

		first.focus();
		act(() => {
			window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
		});
		expect(window.document.activeElement).toBe(last);

		act(() => {
			window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
		});
		expect(window.document.activeElement).toBe(first);

		const moreBtn = composerDialog.querySelector<HTMLButtonElement>('[data-pakki-composer-more="true"]')!;
		act(() => {
			moreBtn.click();
		});

		const driveBtn = composerDialog.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.ts.attachFile} (${i18n.ts.fromDrive})"]`)!;
		await act(async () => {
			driveBtn.focus();
			driveBtn.click();
			await Promise.resolve();
		});

		const dialogs = window.document.body.querySelectorAll('[role="dialog"]');
		expect(dialogs.length).toBeGreaterThanOrEqual(2);

		await act(async () => {
			window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
			await Promise.resolve();
		});
		expect(composerDialog.contains(window.document.activeElement)).toBe(true);

		await act(async () => {
			window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
			await Promise.resolve();
		});
		expect(window.document.activeElement).toBe(launcher);
		m.unmount();
	});

	test('PakkiApp does not intercept Ctrl+K/Meta+K inside editable controls but opens command palette outside them', () => {
		const snap = makeShellSnapshot();
		const actions: PakkiBridgeActions = {
			navigate: vi.fn(),
			goBack: vi.fn(),
			setTimelineSrc: vi.fn(),
			toggleTimelineFilter: vi.fn(),
			reloadTimeline: vi.fn(),
			openCompose: vi.fn(async () => {}),
			publishQuickNote: vi.fn(async () => true),
			uploadFiles: vi.fn(async () => []),
			pickDriveFiles: vi.fn(async () => []),
			toggleFileSensitive: vi.fn(async () => true),
			editFileCaption: vi.fn(async () => null),
			pickUser: vi.fn(async () => null),
			pickEmoji: vi.fn(),
			toggleDarkMode: vi.fn(async () => {}),
			setPakkiContrast: vi.fn(),
			switchUi: vi.fn(),
			openInstanceMenu: vi.fn(),
			openListsMenu: vi.fn(async () => {}),
			openAntennasMenu: vi.fn(async () => {}),
			loadTimelineSources: vi.fn(async () => ({ lists: [], antennas: [] })),
			togglePinnedList: vi.fn(async () => {}),
			togglePinnedAntenna: vi.fn(async () => {}),
			openSignin: vi.fn(async () => {}),
			openSignup: vi.fn(async () => {}),
			clearCache: vi.fn(async () => {}),
			loadTrends: vi.fn(async () => []),
			loadStoredAccounts: vi.fn(async () => []),
			switchStoredAccount: vi.fn(async () => {}),
			addExistingAccount: vi.fn(async () => {}),
			createAdditionalAccount: vi.fn(async () => {}),
			reorderNavPrimary: vi.fn(),
			addNavPrimaryItem: vi.fn(),
			removeNavPrimaryItem: vi.fn(),
			reorderMobileDrawerNav: vi.fn(),
		};
		const bridge: PakkiBridge = {
			getSnapshot: () => snap,
			subscribe: () => () => {},
			actions,
			dispose: () => {},
		};

		const m = mountNode(
			<PakkiApp bridge={bridge}>
				<input data-testid="plain-input" />
				<div data-testid="editable-div" contentEditable suppressContentEditableWarning />
			</PakkiApp>,
		);

		const textarea = m.host.querySelector<HTMLTextAreaElement>('textarea[data-pakki-quick-composer-input="true"]')!;
		const plainInput = m.host.querySelector<HTMLInputElement>('[data-testid="plain-input"]')!;
		const editableDiv = m.host.querySelector<HTMLDivElement>('[data-testid="editable-div"]')!;
		Object.defineProperty(editableDiv, 'isContentEditable', { configurable: true, value: true });

		for (const el of [textarea, plainInput, editableDiv]) {
			el.focus();
			act(() => {
				el.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
				el.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true, cancelable: true }));
			});
			expect(m.host.querySelector('[role="dialog"]')).toBeNull();
		}

		act(() => {
			window.document.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
		});
		expect(m.host.querySelector('[role="dialog"]')).not.toBeNull();
		m.unmount();
	});

	test('NoteActions exposes accessible names across states and MediaLightbox exposes named dialog and working controls', () => {
		const idleNote = makeNote('n1', { myReaction: null, reactionCount: 0, repliesCount: 0, renoteCount: 0 });
		const reactedNote = makeNote('n2', { myReaction: '❤️', reactionCount: 3, repliesCount: 2, renoteCount: 1 });

		const m = mountNode(
			<div>
				<NoteActions rawNote={idleNote} appearNote={idleNote} initialIsMyPureRenote={false} mock />
				<NoteActions rawNote={reactedNote} appearNote={reactedNote} initialIsMyPureRenote={false} mock />
			</div>,
		);

		const buttons = Array.from(m.host.querySelectorAll<HTMLButtonElement>('button'));
		expect(buttons.length).toBeGreaterThanOrEqual(10);
		for (const btn of buttons) {
			const accessibleName = btn.getAttribute('aria-label')?.trim() || btn.textContent?.trim() || '';
			expect(accessibleName.length).toBeGreaterThan(0);
		}
		const reactBtns = m.host.querySelectorAll<HTMLButtonElement>('[data-pakki-react-button="true"]');
		expect(reactBtns[0].getAttribute('aria-pressed')).toBe('false');
		expect(reactBtns[1].getAttribute('aria-pressed')).toBe('true');
		m.unmount();

		const files = [makeFile('f1', 'one.png', 'First photo'), makeFile('f2', 'two.png', 'Second photo')];
		const lb = mountNode(<MediaLightbox />);
		act(() => {
			openLightbox(files, 0);
		});

		const dialog = window.document.body.querySelector<HTMLElement>('[role="dialog"]')!;
		expect(dialog).not.toBeNull();
		expect(dialog.getAttribute('aria-label')).toBe('First photo');

		const nextBtn = dialog.querySelector<HTMLButtonElement>('button[aria-label="Next"]')!;
		act(() => {
			nextBtn.click();
		});
		expect(dialog.getAttribute('aria-label')).toBe('Second photo');

		const prevBtn = dialog.querySelector<HTMLButtonElement>('button[aria-label="Previous"]')!;
		act(() => {
			prevBtn.click();
		});
		expect(dialog.getAttribute('aria-label')).toBe('First photo');

		const closeBtn = dialog.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.ts.close}"]`)!;
		act(() => {
			closeBtn.click();
		});
		lb.unmount();
	});

	test('All 6 theme and contrast combinations meet WCAG AA 4.5:1 contrast for muted timeline tokens', () => {
		const schemes: readonly boolean[] = [false, true];
		const contrasts: readonly PakkiContrastLevel[] = ['high', 'medium', 'low'];
		for (const dark of schemes) {
			for (const contrast of contrasts) {
				const theme = getPakkiTheme(dark, contrast);
				const mutedFg = theme.props.dateLabelFg;
				const panelBg = theme.props.panel;
				const buttonBg = theme.props.buttonBg;
				expect(contrastRatio(mutedFg, panelBg), `${dark ? 'dark' : 'light'}-${contrast} on panel`).toBeGreaterThanOrEqual(4.5);
				expect(contrastRatio(mutedFg, buttonBg), `${dark ? 'dark' : 'light'}-${contrast} on buttonBg`).toBeGreaterThanOrEqual(4.5);
			}
		}
	});

	test('ThreadFold expands uncached conversation on the very first click', async () => {
		const mid1 = makeNote('mid-1', { text: 'First intermediate reply' });
		const mid2 = makeNote('mid-2', { text: 'Second intermediate reply' });
		const parent = makeNote('parent-1', { replyId: 'mid-2' });

		vi.spyOn(window, 'fetch').mockResolvedValue(
			new Response(JSON.stringify([parent, mid2, mid1]), {
				status: 200,
				headers: { 'Content-Type': 'application/json' },
			}),
		);

		const m = mountNode(
			<ThreadFold
				fetchNoteId="leaf-uncached-1"
				upperBoundId="root-0"
				lowerBoundId="parent-1"
				excludeIds={['leaf-uncached-1']}
			/>,
		);

		const toggleBtn = m.host.querySelector<HTMLButtonElement>('[data-pakki-thread-toggle="true"]')!;
		expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');

		await act(async () => {
			toggleBtn.click();
			await Promise.resolve();
			await Promise.resolve();
		});

		const middleWrap = m.host.querySelector<HTMLElement>('[data-pakki-thread-middle="true"]')!;
		expect(middleWrap.getAttribute('data-expanded')).toBe('true');
		expect(m.host.textContent).toContain('First intermediate reply');
		m.unmount();
	});

	test('UserPickerModal with autoFocus input restores opener focus on Escape', async () => {
		vi.spyOn(window, 'fetch').mockImplementation(async () => (
			new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } })
		));
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
			cb(16);
			return 1;
		});

		const m = mountNode(
			<div>
				<button type="button" data-testid="pick-user-btn" onClick={() => { void openUserPicker(); }}>
					Pick User
				</button>
				<UserPickerModal />
			</div>,
		);

		const btn = m.host.querySelector<HTMLButtonElement>('[data-testid="pick-user-btn"]')!;
		btn.focus();
		expect(window.document.activeElement).toBe(btn);

		act(() => {
			btn.click();
		});
		const input = window.document.body.querySelector<HTMLInputElement>('[role="dialog"] input');
		expect(input).not.toBeNull();

		await act(async () => {
			window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
			await Promise.resolve();
		});
		expect(window.document.activeElement).toBe(btn);
		m.unmount();
	});
});
