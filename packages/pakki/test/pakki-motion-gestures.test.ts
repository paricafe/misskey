/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import '@/../test/setup-i18n.js';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type * as Misskey from 'misskey-js';
import { i18n } from '@/core/i18n.js';
import {
	commitPref,
	getStoreVal,
	setRememberedPublishState,
} from '@/core/preferences.js';
import { getHistoryDepth, navigateTo } from '@/core/router.js';
import { setAccount, type AccountWithToken } from '@/core/session.js';
import type { PakkiBridgeActions, PakkiOverlayState, PakkiSnapshot } from '@/core/types.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { NoteCard } from '@/note/NoteCard.js';
import { NoteSub, computeThreadLineOpacity } from '@/note/NoteSub.js';
import { PakkiQuickComposer } from '@/shell/PakkiQuickComposer.js';
import { PakkiTopBar } from '@/shell/PakkiTopBar.js';
import { shouldAllowDrawerEdgeSwipeStart, useDrawerStageDrag } from '@/shell/use-drawer-stage-drag.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
		renoteCount: 1,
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

function makeSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/',
		isTimelineRoute: true,
		pageNeedWideArea: false,
		darkMode: false,
		animation: false,
		viewport: 'desktop',
		uiMode: 'pakki',
		user: {
			username: 'alice',
			name: 'Alice',
			avatarUrl: 'https://example.com/avatar.png',
			followingCount: 10,
			followersCount: 20,
			chatAvailable: true,
			hasUnreadNotification: false,
			unreadNotificationsCount: 0,
			hasUnreadChatMessages: false,
		},
		instanceName: 'Misskey',
		instanceIconUrl: '/favicon.ico',
		maxNoteTextLength: 1000,
		timelineSrc: 'home',
		timelineTabs: [
			{ key: 'home', label: i18n.ts._timelines.home, icon: 'ti ti-home' },
			{ key: 'local', label: i18n.ts._timelines.local, icon: 'ti ti-planet' },
			{ key: 'global', label: i18n.ts._timelines.global, icon: 'ti ti-whirl' },
		],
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
		pakkiFont: 'serif',
		pakkiContrast: 'medium',
		...overrides,
	};
}

function makeActions(): PakkiBridgeActions {
	return {
		navigate: vi.fn(),
		goBack: vi.fn(),
		openCompose: vi.fn().mockResolvedValue(undefined),
		publishQuickNote: vi.fn().mockResolvedValue(true),
		uploadFiles: vi.fn().mockResolvedValue([]),
		pickDriveFiles: vi.fn().mockResolvedValue([]),
		toggleFileSensitive: vi.fn().mockResolvedValue(true),
		editFileCaption: vi.fn().mockResolvedValue(null),
		pickEmoji: vi.fn(),
		pickUser: vi.fn().mockResolvedValue(null),
		switchUi: vi.fn(),
		toggleDarkMode: vi.fn().mockResolvedValue(undefined),
		setPakkiContrast: vi.fn(),
		toggleTimelineFilter: vi.fn(),
		setTimelineSrc: vi.fn(),
		reloadTimeline: vi.fn(),
		loadTimelineSources: vi.fn().mockResolvedValue({ lists: [], antennas: [] }),
		togglePinnedList: vi.fn().mockResolvedValue(undefined),
		togglePinnedAntenna: vi.fn().mockResolvedValue(undefined),
		openListsMenu: vi.fn().mockResolvedValue(undefined),
		openAntennasMenu: vi.fn().mockResolvedValue(undefined),
		loadStoredAccounts: vi.fn().mockResolvedValue([]),
		switchStoredAccount: vi.fn().mockResolvedValue(undefined),
		addExistingAccount: vi.fn().mockResolvedValue(undefined),
		createAdditionalAccount: vi.fn().mockResolvedValue(undefined),
		openInstanceMenu: vi.fn(),
		clearCache: vi.fn().mockResolvedValue(undefined),
		openSignin: vi.fn().mockResolvedValue(undefined),
		openSignup: vi.fn().mockResolvedValue(undefined),
		loadTrends: vi.fn().mockResolvedValue([]),
		reorderNavPrimary: vi.fn(),
		addNavPrimaryItem: vi.fn(),
		removeNavPrimaryItem: vi.fn(),
		reorderMobileDrawerNav: vi.fn(),
	};
}

let activeRoot: Root | null = null;
let activeContainer: HTMLDivElement | null = null;

function mountElement(el: ReturnType<typeof createElement>): HTMLDivElement {
	const container = window.document.createElement('div');
	window.document.body.appendChild(container);
	activeContainer = container;
	activeRoot = createRoot(container);
	act(() => {
		activeRoot!.render(el);
	});
	return container;
}

afterEach(() => {
	if (activeRoot) {
		act(() => {
			activeRoot!.unmount();
		});
		activeRoot = null;
	}
	if (activeContainer) {
		activeContainer.remove();
		activeContainer = null;
	}
	commitPref('rememberNoteVisibility', false);
	commitPref('disableReactionsViewer', false);
	commitPref('showReactionsCount', true);
	setRememberedPublishState('public', false);
	setAccount(null);
});

function createRafDriver() {
	let nowMs = 0;
	let nextId = 1;
	const callbacks = new Map<number, FrameRequestCallback>();

	const nowSpy = vi.spyOn(window.performance, 'now').mockImplementation(() => nowMs);
	const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
		const id = nextId++;
		callbacks.set(id, cb);
		return id;
	});
	const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
		callbacks.delete(id);
	});

	const stepFrames = (count: number, deltaMs = 16) => {
		for (let i = 0; i < count; i++) {
			nowMs += deltaMs;
			const due = Array.from(callbacks.entries());
			callbacks.clear();
			for (const [, cb] of due) {
				cb(nowMs);
			}
		}
	};

	const restore = () => {
		nowSpy.mockRestore();
		rafSpy.mockRestore();
		cancelSpy.mockRestore();
	};

	return { stepFrames, restore };
}

describe('drawer left-edge swipe on peer routes', () => {
	test('shouldAllowDrawerEdgeSwipeStart rejects editables, modals/dialogs/menus, and mobile dock', () => {
		const plain = window.document.createElement('div');
		expect(shouldAllowDrawerEdgeSwipeStart(plain)).toBe(true);
		expect(shouldAllowDrawerEdgeSwipeStart(null)).toBe(true);

		const input = window.document.createElement('input');
		expect(shouldAllowDrawerEdgeSwipeStart(input)).toBe(false);

		const textarea = window.document.createElement('textarea');
		expect(shouldAllowDrawerEdgeSwipeStart(textarea)).toBe(false);

		const select = window.document.createElement('select');
		expect(shouldAllowDrawerEdgeSwipeStart(select)).toBe(false);

		const editable = window.document.createElement('div');
		editable.setAttribute('contenteditable', 'true');
		const editableChild = window.document.createElement('span');
		editable.appendChild(editableChild);
		expect(shouldAllowDrawerEdgeSwipeStart(editableChild)).toBe(false);

		const dialog = window.document.createElement('div');
		dialog.setAttribute('role', 'dialog');
		const dialogBtn = window.document.createElement('button');
		dialog.appendChild(dialogBtn);
		expect(shouldAllowDrawerEdgeSwipeStart(dialogBtn)).toBe(false);

		const menu = window.document.createElement('div');
		menu.setAttribute('role', 'menu');
		const menuItem = window.document.createElement('button');
		menu.appendChild(menuItem);
		expect(shouldAllowDrawerEdgeSwipeStart(menuItem)).toBe(false);

		const modal = window.document.createElement('div');
		modal.setAttribute('data-pakki-modal', 'true');
		const modalChild = window.document.createElement('div');
		modal.appendChild(modalChild);
		expect(shouldAllowDrawerEdgeSwipeStart(modalChild)).toBe(false);

		const dock = window.document.createElement('nav');
		dock.setAttribute('data-pakki-mobile-dock', 'true');
		const dockBtn = window.document.createElement('button');
		dock.appendChild(dockBtn);
		expect(shouldAllowDrawerEdgeSwipeStart(dockBtn)).toBe(false);
	});

	test('left-edge swipe opens drawer on peer route even when history depth > 0', () => {
		navigateTo('/explore', { mode: 'push' });
		expect(getHistoryDepth()).toBeGreaterThan(0);

		const raf = createRafDriver();
		const onSetOverlay = vi.fn<(next: PakkiOverlayState) => void>();

		function Harness() {
			const drag = useDrawerStageDrag({
				drawerOpen: false,
				isMobile: true,
				viewport: 'mobile',
				canEdgeOpen: true,
				onSetOverlay,
			});
			return createElement(
				'div',
				{
					ref: drag.stageElRef,
					'data-testid': 'stage',
					'data-dragging': drag.isDrawerDragging ? 'true' : 'false',
				},
				createElement('div', { 'data-testid': 'content' }, 'peer route'),
				createElement(
					'nav',
					{ 'data-pakki-mobile-dock': 'true' },
					createElement('button', { 'data-testid': 'dock-btn' }, 'Home'),
				),
			);
		}

		try {
			const container = mountElement(createElement(Harness));
			const stage = container.querySelector('[data-testid="stage"]') as HTMLElement;
			const dockBtn = container.querySelector('[data-testid="dock-btn"]') as HTMLElement;
			const content = container.querySelector('[data-testid="content"]') as HTMLElement;

			// Starting on mobile dock must NOT start drag or open drawer.
			act(() => {
				dockBtn.dispatchEvent(new PointerEvent('pointerdown', {
					bubbles: true,
					isPrimary: true,
					button: 0,
					pointerId: 1,
					clientX: 12,
					clientY: 600,
				}));
				window.dispatchEvent(new PointerEvent('pointermove', {
					isPrimary: true,
					pointerId: 1,
					clientX: 120,
					clientY: 600,
				}));
				window.dispatchEvent(new PointerEvent('pointerup', {
					isPrimary: true,
					pointerId: 1,
					clientX: 120,
					clientY: 600,
				}));
				raf.stepFrames(40);
			});
			expect(stage.getAttribute('data-dragging')).toBe('false');
			expect(onSetOverlay).not.toHaveBeenCalled();

			// Starting at left edge of peer route content drags and opens drawer despite history depth > 0.
			act(() => {
				content.dispatchEvent(new PointerEvent('pointerdown', {
					bubbles: true,
					isPrimary: true,
					button: 0,
					pointerId: 2,
					clientX: 10,
					clientY: 200,
				}));
				window.dispatchEvent(new PointerEvent('pointermove', {
					isPrimary: true,
					pointerId: 2,
					clientX: 120,
					clientY: 202,
				}));
			});
			expect(stage.getAttribute('data-dragging')).toBe('true');

			act(() => {
				window.dispatchEvent(new PointerEvent('pointerup', {
					isPrimary: true,
					pointerId: 2,
					clientX: 120,
					clientY: 202,
				}));
				raf.stepFrames(80);
			});
			expect(onSetOverlay).toHaveBeenCalledWith({ kind: 'drawer' });
		} finally {
			raf.restore();
		}
	});
});

describe('PakkiQuickComposer visibility/localOnly immediate persistence', () => {
	test('persists visibility and localOnly immediately when rememberNoteVisibility is true, and clears localOnly on specified', () => {
		setAccount({
			id: 'u-alice',
			username: 'alice',
			token: 'tok',
			isSilenced: false,
		} as unknown as AccountWithToken);
		commitPref('rememberNoteVisibility', true);
		setRememberedPublishState('public', false);

		const container = mountElement(createElement(PakkiQuickComposer, {
			snapshot: makeSnapshot({ defaultVisibility: 'public', defaultLocalOnly: false }),
			actions: makeActions(),
		}));

		const textarea = container.querySelector('[data-pakki-quick-composer-input="true"]') as HTMLTextAreaElement;
		act(() => {
			textarea.click();
		});

		const openPopover = () => {
			const trigger = container.querySelector('[data-pakki-visibility-trigger="true"]') as HTMLButtonElement;
			act(() => {
				trigger.click();
			});
		};

		// Pick 'home' visibility -> persisted immediately.
		openPopover();
		const homeOption = window.document.querySelector('[data-pakki-visibility-option="home"]') as HTMLButtonElement;
		expect(homeOption).not.toBeNull();
		act(() => {
			homeOption.click();
		});
		expect(getStoreVal('visibility')).toBe('home');
		expect(getStoreVal('localOnly')).toBe(false);

		// Toggle localOnly -> persisted immediately as true.
		openPopover();
		const localToggle = window.document.querySelector('[data-pakki-local-only-toggle="true"]') as HTMLButtonElement;
		expect(localToggle).not.toBeNull();
		act(() => {
			localToggle.click();
		});
		expect(getStoreVal('visibility')).toBe('home');
		expect(getStoreVal('localOnly')).toBe(true);

		// Switch visibility to 'specified' -> clears localOnly to false and persists immediately.
		const specifiedOption = window.document.querySelector('[data-pakki-visibility-option="specified"]') as HTMLButtonElement;
		expect(specifiedOption).not.toBeNull();
		act(() => {
			specifiedOption.click();
		});
		expect(getStoreVal('visibility')).toBe('specified');
		expect(getStoreVal('localOnly')).toBe(false);

		// Switching back to 'public' should keep localOnly cleared (false).
		openPopover();
		const publicOption = window.document.querySelector('[data-pakki-visibility-option="public"]') as HTMLButtonElement;
		act(() => {
			publicOption.click();
		});
		expect(getStoreVal('visibility')).toBe('public');
		expect(getStoreVal('localOnly')).toBe(false);
	});

	test('clears localOnly on specified without persisting when rememberNoteVisibility is false', () => {
		commitPref('rememberNoteVisibility', false);
		setRememberedPublishState('public', true);

		const container = mountElement(createElement(PakkiQuickComposer, {
			snapshot: makeSnapshot({ defaultVisibility: 'public', defaultLocalOnly: true }),
			actions: makeActions(),
		}));

		const textarea = container.querySelector('[data-pakki-quick-composer-input="true"]') as HTMLTextAreaElement;
		act(() => {
			textarea.click();
		});

		const trigger = container.querySelector('[data-pakki-visibility-trigger="true"]') as HTMLButtonElement;
		act(() => {
			trigger.click();
		});
		const specifiedOption = window.document.querySelector('[data-pakki-visibility-option="specified"]') as HTMLButtonElement;
		act(() => {
			specifiedOption.click();
		});

		// Remembered store remains untouched when preference is off.
		expect(getStoreVal('visibility')).toBe('public');
		expect(getStoreVal('localOnly')).toBe(true);

		// Local state cleared localOnly so switching back to 'home' keeps localOnly unchecked.
		act(() => {
			trigger.click();
		});
		const homeOption = window.document.querySelector('[data-pakki-visibility-option="home"]') as HTMLButtonElement;
		act(() => {
			homeOption.click();
		});
		act(() => {
			trigger.click();
		});
		const localToggle = window.document.querySelector('[data-pakki-local-only-toggle="true"]') as HTMLButtonElement;
		expect(localToggle.getAttribute('aria-checked')).toBe('false');
	});
});

describe('PakkiTopBar GPU-only sliding tab indicator', () => {
	test('positions tab indicator with translate3d and scaleX without dynamic inline width', () => {
		const offsetLeftSpy = vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
			if (this.getAttribute('role') === 'tab' && this.getAttribute('aria-selected') === 'true') return 120;
			return 0;
		});
		const offsetWidthSpy = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
			if (this.getAttribute('role') === 'tab' && this.getAttribute('aria-selected') === 'true') return 85;
			return 0;
		});

		try {
			const container = mountElement(createElement(PakkiTopBar, {
				snapshot: makeSnapshot({ timelineSrc: 'local' }),
				actions: makeActions(),
				overlay: { kind: 'none' },
				onSetOverlay: vi.fn(),
				onScrollToTop: vi.fn(),
			}));

			const indicator = container.querySelector('[data-pakki-tab-indicator="true"]') as HTMLDivElement;
			expect(indicator).not.toBeNull();
			expect(indicator.style.transform).toBe('translate3d(120px, 0, 0) scaleX(0.8500)');
			expect(indicator.style.width).toBe('');
			expect(indicator.style.opacity).toBe('1');

			// Re-render with unknown active tab -> smoothly hides via opacity 0.
			act(() => {
				activeRoot!.render(createElement(PakkiTopBar, {
					snapshot: makeSnapshot({ timelineSrc: 'list:missing' }),
					actions: makeActions(),
					overlay: { kind: 'none' },
					onSetOverlay: vi.fn(),
					onScrollToTop: vi.fn(),
				}));
			});
			expect(indicator.style.opacity).toBe('0');
			expect(indicator.style.width).toBe('');
		} finally {
			offsetLeftSpy.mockRestore();
			offsetWidthSpy.mockRestore();
		}
	});
});

describe('smooth thread-line opacity ramp', () => {
	test('computeThreadLineOpacity matches Hybrid .33 ramp across key scale values', () => {
		expect(computeThreadLineOpacity(0)).toBe('0');
		expect(computeThreadLineOpacity(0.005)).toBe('0');
		expect(Number(computeThreadLineOpacity(0.175))).toBeCloseTo(0.5, 3);
		expect(Number(computeThreadLineOpacity(0.35))).toBeCloseTo(1, 3);
		expect(Number(computeThreadLineOpacity(1))).toBeCloseTo(1, 3);
	});

	test('NoteSub and NoteCard apply smooth thread-line opacity ramp to thread line element', () => {
		const note = makeNote('n-thread-1');

		const subContainer = mountElement(createElement(NoteSub, {
			note,
			embedded: true,
			threadContinue: true,
			threadLineScale: 0.175,
			mock: true,
		}));
		const subLine = subContainer.querySelector('[data-pakki-thread-line="true"]') as HTMLDivElement;
		expect(subLine).not.toBeNull();
		expect(subLine.style.transform).toBe('scaleY(0.1750)');
		expect(Number(subLine.style.opacity)).toBeCloseTo(0.5, 3);

		act(() => {
			activeRoot!.render(createElement(NoteCard, {
				note,
				embeddedInThread: true,
				threadContinue: true,
				threadLineScale: 0.175,
				mock: true,
			}));
		});
		const cardLine = subContainer.querySelector('[data-pakki-thread-line="true"]') as HTMLDivElement;
		expect(cardLine).not.toBeNull();
		expect(cardLine.style.transform).toBe('scaleY(0.1750)');
		expect(Number(cardLine.style.opacity)).toBeCloseTo(0.5, 3);
	});
});

describe('NoteCard disableReactionsViewer & MfmRenderer emojiAutoSpacing', () => {
	test('NoteCard honors disableReactionsViewer reactively', () => {
		commitPref('disableReactionsViewer', false);
		commitPref('showReactionsCount', false);
		const note = makeNote('n-react-1', {
			reactions: { '❤️': 4, '🎉': 2 },
			reactionCount: 6,
		});

		const container = mountElement(createElement(NoteCard, {
			note,
			mock: true,
		}));

		// Reactions viewer pills are visible when disableReactionsViewer is false.
		expect(container.querySelector('img[alt="🎉"]')).not.toBeNull();
		const reactBtn = container.querySelector('[data-pakki-react-button="true"]') as HTMLButtonElement;
		expect(reactBtn).not.toBeNull();
		expect(reactBtn.textContent).not.toContain('6');

		// Enabling disableReactionsViewer hides the reactions viewer and shows total count on react button.
		act(() => {
			commitPref('disableReactionsViewer', true);
		});
		expect(container.querySelector('img[alt="🎉"]')).toBeNull();
		expect(reactBtn.textContent).toContain('6');

		// Disabling again restores reactions viewer reactively.
		act(() => {
			commitPref('disableReactionsViewer', false);
		});
		expect(container.querySelector('img[alt="🎉"]')).not.toBeNull();
		expect(reactBtn.textContent).not.toContain('6');
	});

	test('MfmRenderer renders emoji auto-spacing span via reactive usePref', () => {
		const container = mountElement(createElement(MfmRenderer, {
			text: 'hello 😀 world',
		}));
		const spaced = Array.from(container.querySelectorAll('span')).find(
			(el) => el.style.marginInline === '0.12em',
		);
		expect(spaced).toBeDefined();
	});
});
