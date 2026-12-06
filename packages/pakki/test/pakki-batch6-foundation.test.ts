/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { ACHIEVEMENT_BADGES, ACHIEVEMENT_TYPES } from '@@/js/achievements.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { PakkiHostProvider } from '../src/core/host-context.js';
import { PakkiMenu } from '../src/overlays/PakkiMenu.js';
import { PakkiAsUi, PakkiPlusOneEffect } from '../src/pages/shared/index.js';
import { h } from '../src/shell/h.js';
import type { PakkiAsUiRoot, PakkiBridge, PakkiSnapshot } from '../src/core/types.js';

function createMockBridge(openCompose = vi.fn(async () => {})): PakkiBridge {
	const snap = {
		fullPath: '/scratchpad',
		isTimelineRoute: false,
		pageNeedWideArea: false,
		darkMode: false,
		animation: false,
		viewport: 'desktop',
		uiMode: 'pakki',
		user: null,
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
	} as PakkiSnapshot;
	return {
		subscribe: () => () => {},
		getSnapshot: () => snap,
		actions: {
			navigate: vi.fn(),
			goBack: vi.fn(),
			openCompose,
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
		},
		dispose: vi.fn(),
	};
}

let activeRoot: ReturnType<typeof createRoot> | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
	if (activeRoot) {
		act(() => {
			activeRoot?.unmount();
		});
		activeRoot = null;
	}
	container?.remove();
	container = null;
});

describe('Batch 6 foundation primitives', () => {
	it('has 1:1 achievement badges mapping in frontend-shared', () => {
		expect(ACHIEVEMENT_TYPES.length).toBeGreaterThan(50);
		for (const type of ACHIEVEMENT_TYPES) {
			const badge = ACHIEVEMENT_BADGES[type];
			expect(badge).toBeDefined();
			expect(badge.img.startsWith('/fluent-emoji/')).toBe(true);
		}
		expect(Object.keys(ACHIEVEMENT_BADGES).length).toBe(ACHIEVEMENT_TYPES.length);
	});

	it('renders all 14 PakkiAsUi component types and handles interactions', () => {
		const onButtonClick = vi.fn(async () => {});
		const onSwitchChange = vi.fn(async () => {});
		const onTextareaInput = vi.fn(async () => {});
		const onTextInput = vi.fn(async () => {});
		const onNumberInput = vi.fn(async () => {});
		const onSelectChange = vi.fn(async () => {});
		const openCompose = vi.fn(async () => {});
		const bridge = createMockBridge(openCompose);

		const rootComponent: PakkiAsUiRoot = {
			id: 'root',
			type: 'root',
			children: [
				{
					id: 'cont',
					type: 'container',
					align: 'center',
					rounded: true,
					padding: 12,
					borderWidth: 2,
					children: [
						{ id: 'txt', type: 'text', text: 'Hello Text', bold: true, size: 1.5, color: 'red' },
						{ id: 'hid', type: 'text', text: 'Hidden Text', hidden: true },
						{ id: 'mfm', type: 'mfm', text: '**Bold MFM**' },
						{ id: 'btn', type: 'button', text: 'Click Me', primary: true, onClick: onButtonClick },
						{
							id: 'btns',
							type: 'buttons',
							buttons: [
								{ text: 'Multi 1', onClick: onButtonClick },
								{ text: 'Multi 2', onClick: onButtonClick },
							],
						},
						{ id: 'sw', type: 'switch', label: 'Toggle', default: false, onChange: onSwitchChange },
						{ id: 'ta', type: 'textarea', label: 'Area', default: 'init', onInput: onTextareaInput },
						{ id: 'ti', type: 'textInput', label: 'Field', default: 'abc', onInput: onTextInput },
						{ id: 'ni', type: 'numberInput', label: 'Count', default: 5, onInput: onNumberInput },
						{
							id: 'sel',
							type: 'select',
							label: 'Choice',
							default: 'a',
							items: [
								{ text: 'Alpha', value: 'a' },
								{ text: 'Beta', value: 'b' },
							],
							onChange: onSelectChange,
						},
						{
							id: 'fld',
							type: 'folder',
							title: 'Details',
							opened: true,
							children: [{ id: 'inner', type: 'text', text: 'Inside Folder' }],
						},
						{
							id: 'pfb',
							type: 'postFormButton',
							text: 'Share Play',
							form: { text: 'Played!', visibility: 'public' },
						},
						{
							id: 'pf',
							type: 'postForm',
							form: { text: 'Inline post' },
						},
					],
				},
			],
		};

		container = window.document.createElement('div');
		window.document.body.appendChild(container);
		activeRoot = createRoot(container);

		act(() => {
			activeRoot!.render(
				h(PakkiHostProvider, { bridge }, h(PakkiAsUi, { component: rootComponent })),
			);
		});

		expect(container.textContent).toContain('Hello Text');
		expect(container.textContent).not.toContain('Hidden Text');
		expect(container.textContent).toContain('Bold MFM');
		expect(container.textContent).toContain('Inside Folder');

		const clickBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Click Me');
		expect(clickBtn).toBeDefined();
		act(() => {
			clickBtn!.click();
		});
		expect(onButtonClick).toHaveBeenCalledTimes(1);

		const shareBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Share Play');
		expect(shareBtn).toBeDefined();
		act(() => {
			shareBtn!.click();
		});
		expect(openCompose).toHaveBeenCalledWith(expect.objectContaining({
			initialText: 'Played!',
			instant: true,
		}));
	});

	it('renders PakkiPlusOneEffect and finishes cleanly with timer fallback', async () => {
		const onEnd = vi.fn();
		vi.useFakeTimers();
		try {
			container = window.document.createElement('div');
			window.document.body.appendChild(container);
			activeRoot = createRoot(container);

			await act(async () => {
				activeRoot!.render(h(PakkiPlusOneEffect, { x: 100, y: 100, value: 42, onEnd }));
				await Promise.resolve();
			});

			expect(container.textContent).toContain('+42');
			await act(async () => {
				vi.advanceTimersByTime(1100);
				await Promise.resolve();
			});
			expect(onEnd).toHaveBeenCalledTimes(1);
		} finally {
			vi.useRealTimers();
		}
	});

	it('accepts debugShowPredictionCone on PakkiMenu', () => {
		container = window.document.createElement('div');
		window.document.body.appendChild(container);
		activeRoot = createRoot(container);

		act(() => {
			activeRoot!.render(
				h(PakkiMenu, {
					items: [{ type: 'parent', text: 'Nested', children: [{ text: 'Leaf', action: () => {} }] }],
					debugShowPredictionCone: true,
				}),
			);
		});

		expect(container.textContent).toContain('Nested');
	});
});
