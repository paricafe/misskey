/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { ActiveEventTabConfig } from '@@/js/events/event-tab.js';
import type { Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const recapModuleDeferred = Promise.withResolvers<{ PakkiRecapCover: (props: { onReady?: () => void }) => React.ReactNode }>();
vi.mock('../src/pages/recap/PakkiRecapCover.js', () => recapModuleDeferred.promise);

const roots: Root[] = [];
const containers: HTMLElement[] = [];

afterEach(() => {
	for (const root of roots.splice(0)) {
		act(() => { root.unmount(); });
	}
	for (const container of containers.splice(0)) {
		container.remove();
	}
	vi.restoreAllMocks();
});

describe('PakkiTimelineEventPane readiness', () => {
	it('waits for lazy PakkiRecapCover to load before firing onReady for recap tabs, while firing immediately for non-recap tabs', async () => {
		const { PakkiTimelineEventPane } = await import('../src/pages/events/PakkiTimelineEventPane.js');

		const recapReady = vi.fn();
		const recapTab: ActiveEventTabConfig = {
			id: 'recap-2026',
			title: '2026 Recap',
			enabled: true,
		} as ActiveEventTabConfig;

		const host = window.document.createElement('div');
		window.document.body.appendChild(host);
		containers.push(host);
		const root = createRoot(host);
		roots.push(root);

		act(() => {
			root.render(createElement(PakkiTimelineEventPane, {
				eventTab: recapTab,
				active: true,
				onReady: recapReady,
			}));
		});

		// While lazy recap module is still pending, outer pane renders a sized loading placeholder (for swipe reveal)
		// and does NOT signal ready (so PakkiTabDeck keeps previous tab visible on tab click).
		expect(host.querySelector('[data-pakki-event-loading="true"]')).not.toBeNull();
		expect(host.childElementCount).toBeGreaterThan(0);
		expect(recapReady).not.toHaveBeenCalled();

		// Once lazy module resolves and cover mounts, cover notifies onReady.
		await act(async () => {
			recapModuleDeferred.resolve({
				PakkiRecapCover: ({ onReady }) => {
					onReady?.();
					return createElement('div', { 'data-testid': 'recap-cover' }, 'Recap Cover');
				},
			});
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(host.querySelector('[data-testid="recap-cover"]')).not.toBeNull();
		expect(recapReady).toHaveBeenCalledTimes(1);

		// Non-recap event tab renders synchronously and calls onReady immediately.
		const otherReady = vi.fn();
		const otherTab: ActiveEventTabConfig = {
			id: 'custom-event',
			title: 'Custom Event',
			enabled: true,
		} as ActiveEventTabConfig;
		const otherHost = window.document.createElement('div');
		window.document.body.appendChild(otherHost);
		containers.push(otherHost);
		const otherRoot = createRoot(otherHost);
		roots.push(otherRoot);

		act(() => {
			otherRoot.render(createElement(PakkiTimelineEventPane, {
				eventTab: otherTab,
				active: true,
				onReady: otherReady,
			}));
		});
		expect(otherReady).toHaveBeenCalledTimes(1);
	});
});
