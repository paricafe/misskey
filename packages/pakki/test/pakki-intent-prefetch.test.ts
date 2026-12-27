/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	pakkiApi,
	pakkiIntentPrefetchStore,
	resetPakkiApiRuntime,
	setPakkiApiRuntime,
} from '../src/core/api-client.js';
import type { PakkiApiRuntime } from '../src/core/api-client.js';
import { PakkiHostProvider } from '../src/core/host-context.js';
import {
	cancelPakkiRouteOnHover,
	disposePakkiWarmup,
	fetchPakkiNoteDetailWithIntent,
	fetchPakkiUserDetailWithIntent,
	prefetchPakkiRoute,
	prefetchPakkiRouteOnHover,
} from '../src/core/pakki-warmup.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import type { PakkiBridge, PakkiSnapshot } from '../src/core/types.js';
import { PakkiApp } from '../src/shell/PakkiApp.js';
import { PakkiButton } from '../src/ui/PakkiButton.js';
import { createTestPakkiI18n } from './test-i18n.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Pakki intent data prefetch', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		Object.defineProperty(window.document, 'visibilityState', {
			value: 'visible',
			configurable: true,
		});
		Object.defineProperty(window.navigator, 'onLine', {
			value: true,
			configurable: true,
		});
		Object.defineProperty(window.navigator, 'connection', {
			value: { saveData: false, effectiveType: '4g' },
			configurable: true,
		});
	});

	afterEach(() => {
		disposePakkiWarmup();
		resetPakkiApiRuntime();
		vi.useRealTimers();
	});

	it('cancels hover < 120ms, shares single notes/detail call after 120ms hover, and clears cache on mutations', async () => {
		const request = vi.fn(async (endpoint: string) => {
			if (endpoint === 'notes/detail') {
				return {
					note: { id: 'n-pakki-1' },
					conversation: [],
					children: [],
					childrenPreviews: {},
					hasChildrenNoteIds: [],
					clips: [],
					state: null,
				};
			}
			if (endpoint === 'users/detail') {
				return {
					user: { id: 'u-pakki-1' },
					notes: [],
					mediaNotes: null,
					featuredNotes: null,
				};
			}
			return {};
		});
		setPakkiApiRuntime({ request } as unknown as PakkiApiRuntime);

		prefetchPakkiRouteOnHover('/notes/npakki1');
		await vi.advanceTimersByTimeAsync(119);
		cancelPakkiRouteOnHover('/notes/npakki1');
		await vi.advanceTimersByTimeAsync(200);
		expect(request).not.toHaveBeenCalled();

		prefetchPakkiRouteOnHover('/notes/npakki1');
		await vi.advanceTimersByTimeAsync(120);
		expect(request).toHaveBeenCalledTimes(1);
		expect(request).toHaveBeenCalledWith(
			'notes/detail',
			{ noteId: 'npakki1', forceClips: false },
			undefined,
			undefined,
			{ silent: true, deferIngest: true },
		);

		const res = await fetchPakkiNoteDetailWithIntent({ noteId: 'npakki1', forceClips: false });
		expect(res.note.id).toBe('n-pakki-1');
		expect(request).toHaveBeenCalledTimes(1);

		prefetchPakkiRoute('/@alice');
		await Promise.resolve();
		expect(request).toHaveBeenCalledTimes(2);
		expect(request).toHaveBeenLastCalledWith(
			'users/detail',
			{ username: 'alice', host: null, notesLimit: 10, filesLimit: 0, skipViewCount: true },
			undefined,
			undefined,
			{ silent: true },
		);
		expect(pakkiIntentPrefetchStore.size).toBe(1);

		await pakkiApi('notes/reactions/create', { noteId: 'npakki1', reaction: '👍' });
		expect(pakkiIntentPrefetchStore.size).toBe(0);

		const userRes = await fetchPakkiUserDetailWithIntent({
			username: 'alice',
			host: null,
			notesLimit: 10,
			filesLimit: 0,
		});
		expect(userRes.user.id).toBe('u-pakki-1');
		expect(request.mock.calls.filter(call => call[0] === 'users/detail')).toHaveLength(2);
	});

	it('skips touch pointer prefetch on PakkiApp and PakkiButton routerLink while firing on mouse and cancelling on leave or unmount', async () => {
		setPakkiI18n(createTestPakkiI18n());
		const request = vi.fn(async () => ({
			note: { id: 'n-pakki-ui' },
			conversation: [],
			children: [],
			childrenPreviews: {},
			hasChildrenNoteIds: [],
			clips: [],
			state: null,
		}));
		setPakkiApiRuntime({ request } as unknown as PakkiApiRuntime);

		const snap: PakkiSnapshot = {
			fullPath: '/settings',
			isTimelineRoute: false,
			pageNeedWideArea: false,
			darkMode: false,
			animation: false,
			viewport: 'desktop',
			uiMode: 'pakki',
			user: null,
			instanceName: 'Test',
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
		const bridge: PakkiBridge = {
			subscribe: () => () => {},
			getSnapshot: () => snap,
			actions: { navigate: vi.fn() } as unknown as PakkiBridge['actions'],
			dispose: () => {},
		};

		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		const root = createRoot(container);
		try {
			act(() => {
				root.render(
					createElement(PakkiHostProvider, { bridge },
						createElement(PakkiApp, {
							bridge,
							renderBanners: () => createElement('div', null,
								createElement('a', { href: '/notes/napp1', 'data-testid': 'app-anchor' }, 'App anchor'),
								createElement(PakkiButton, { type: 'routerLink', to: '/notes/nbtn1', dataTestId: 'router-btn' }, 'Button link'),
							),
						}),
					),
				);
			});

			const appAnchor = container.querySelector<HTMLAnchorElement>('[data-testid="app-anchor"]')!;
			const btnAnchor = container.querySelector<HTMLAnchorElement>('[data-testid="router-btn"]')!;

			act(() => {
				appAnchor.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'touch' }));
				appAnchor.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', button: 0 }));
				btnAnchor.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'touch' }));
				btnAnchor.dispatchEvent(new window.PointerEvent('pointerenter', { bubbles: false, pointerType: 'touch' }));
				btnAnchor.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', button: 0 }));
			});
			await vi.advanceTimersByTimeAsync(200);
			expect(request).not.toHaveBeenCalled();

			act(() => {
				btnAnchor.dispatchEvent(new window.PointerEvent('pointerover', {
					bubbles: true,
					pointerType: 'mouse',
					relatedTarget: window.document.body,
				}));
			});
			await vi.advanceTimersByTimeAsync(60);
			act(() => {
				btnAnchor.dispatchEvent(new window.PointerEvent('pointerout', {
					bubbles: true,
					pointerType: 'mouse',
					relatedTarget: window.document.body,
				}));
			});
			await vi.advanceTimersByTimeAsync(200);
			expect(request).not.toHaveBeenCalled();

			act(() => {
				btnAnchor.dispatchEvent(new window.PointerEvent('pointerover', {
					bubbles: true,
					pointerType: 'mouse',
					relatedTarget: window.document.body,
				}));
			});
			await vi.advanceTimersByTimeAsync(120);
			expect(request).toHaveBeenCalledTimes(1);
			expect(request).toHaveBeenLastCalledWith(
				'notes/detail',
				{ noteId: 'nbtn1', forceClips: false },
				undefined,
				undefined,
				{ silent: true, deferIngest: true },
			);

			pakkiIntentPrefetchStore.clear();
			act(() => {
				btnAnchor.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', button: 0 }));
			});
			await Promise.resolve();
			expect(request).toHaveBeenCalledTimes(2);
			expect(request).toHaveBeenLastCalledWith(
				'notes/detail',
				{ noteId: 'nbtn1', forceClips: false },
				undefined,
				undefined,
				{ silent: true, deferIngest: true },
			);

			act(() => {
				appAnchor.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
			});
			await vi.advanceTimersByTimeAsync(60);
			act(() => {
				root.unmount();
			});
			await vi.advanceTimersByTimeAsync(200);
			expect(request).toHaveBeenCalledTimes(2);

			const standaloneContainer = window.document.createElement('div');
			window.document.body.appendChild(standaloneContainer);
			const standaloneRoot = createRoot(standaloneContainer);
			try {
				act(() => {
					standaloneRoot.render(
						createElement(PakkiHostProvider, { bridge },
							createElement(PakkiButton, {
								type: 'routerLink',
								to: '/notes/nstandalone1',
								dataTestId: 'standalone-btn',
							}, 'Standalone'),
						),
					);
				});
				const standaloneAnchor = standaloneContainer.querySelector<HTMLAnchorElement>('[data-testid="standalone-btn"]')!;
				act(() => {
					standaloneAnchor.dispatchEvent(new window.PointerEvent('pointerover', {
						bubbles: true,
						pointerType: 'mouse',
						relatedTarget: window.document.body,
					}));
				});
				await vi.advanceTimersByTimeAsync(60);
				act(() => {
					standaloneAnchor.dispatchEvent(new window.PointerEvent('pointerout', {
						bubbles: true,
						pointerType: 'mouse',
						relatedTarget: window.document.body,
					}));
				});
				await vi.advanceTimersByTimeAsync(200);
				expect(request).toHaveBeenCalledTimes(2);
			} finally {
				act(() => standaloneRoot.unmount());
				standaloneContainer.remove();
			}
		} finally {
			container.remove();
		}
	});
});
