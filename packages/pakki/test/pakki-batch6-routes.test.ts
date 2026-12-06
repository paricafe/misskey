/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, it, vi } from 'vitest';
import {
	clearPakkiReactRoutes,
	matchPakkiReactRoute,
	registerPakkiBatch4Routes,
	registerPakkiBatch6Routes,
} from '../src/index.js';

describe('Pakki Batch 6 Route Registry', () => {
	it('registers all 25 creative, tools, and games routes with exact precedence over Batch 4', () => {
		clearPakkiReactRoutes();
		const disposeBatch4 = registerPakkiBatch4Routes({
			isSignedIn: () => true,
			onNavigate: vi.fn(),
		});
		const disposeBatch6 = registerPakkiBatch6Routes({
			isSignedIn: () => true,
			onNavigate: vi.fn(),
		});

		try {
			const expectedPaths: Array<[string, string]> = [
				['/gallery/new', 'pakki-batch6-gallery-new'],
				['/gallery/p1/edit', 'pakki-batch6-gallery-edit'],
				['/gallery/p1', 'pakki-batch6-gallery-post'],
				['/gallery', 'pakki-batch6-gallery-index'],
				['/my/achievements', 'pakki-batch6-my-achievements'],
				['/@alice/pages/hello/world', 'pakki-batch6-page-view'],
				['/pages/new', 'pakki-batch6-pages-new'],
				['/pages/edit/pg1', 'pakki-batch6-pages-edit'],
				['/pages', 'pakki-batch6-pages-index'],
				['/play/new', 'pakki-batch6-play-new'],
				['/play/fl1/edit', 'pakki-batch6-play-edit'],
				['/play/fl1', 'pakki-batch6-play-view'],
				['/play', 'pakki-batch6-play-index'],
				['/theme-editor', 'pakki-batch6-theme-editor'],
				['/scratchpad', 'pakki-batch6-scratchpad'],
				['/preview', 'pakki-batch6-preview'],
				['/install-extentions?url=https%3A%2F%2Fexample.com&hash=abc', 'pakki-batch6-install-extensions-redirect'],
				['/install-extensions?url=https%3A%2F%2Fexample.com&hash=abc', 'pakki-batch6-install-extensions'],
				['/debug', 'pakki-batch6-debug'],
				['/redirect-test', 'pakki-batch6-redirect-test'],
				['/games', 'pakki-batch6-games-index'],
				['/clicker', 'pakki-batch6-clicker'],
				['/bubble-game', 'pakki-batch6-bubble-game'],
				['/reversi/g/rv1', 'pakki-batch6-reversi-game'],
				['/reversi', 'pakki-batch6-reversi-index'],
			];

			for (const [path, expectedId] of expectedPaths) {
				const matched = matchPakkiReactRoute(path);
				expect(matched?.entry.id, `Expected ${path} -> ${expectedId}`).toBe(expectedId);
			}

			// Verify /@alice/pages still matches Batch 4 user profile tab, while /@alice/pages/sub matches page view
			expect(matchPakkiReactRoute('/@alice/pages')?.entry.id).toBe('pakki-batch4-user-profile');
			const multiSeg = matchPakkiReactRoute('/@alice/pages/sub/doc');
			expect(multiSeg?.entry.id).toBe('pakki-batch6-page-view');
			expect(multiSeg?.params).toEqual({ username: 'alice', pageName: 'sub/doc' });

			// Verify /install-extensions is chromeless
			expect(matchPakkiReactRoute('/install-extensions')?.entry.chromeless).toBe(true);
		} finally {
			disposeBatch6();
			disposeBatch4();
			clearPakkiReactRoutes();
		}
	});

	it('gates loginRequired routes when signed out and cleans up on disposal', () => {
		clearPakkiReactRoutes();
		let signedIn = false;
		const dispose = registerPakkiBatch6Routes({
			isSignedIn: () => signedIn,
			onNavigate: vi.fn(),
		});

		try {
			const gatedPaths = [
				'/gallery/new',
				'/gallery/p1/edit',
				'/my/achievements',
				'/pages/new',
				'/pages/edit/pg1',
				'/play/new',
				'/play/fl1/edit',
				'/clicker',
				'/bubble-game',
				'/redirect-test',
			];
			for (const path of gatedPaths) {
				expect(matchPakkiReactRoute(path)).toBeNull();
			}

			// Public Batch 6 routes remain accessible when signed out
			expect(matchPakkiReactRoute('/gallery')?.entry.id).toBe('pakki-batch6-gallery-index');
			expect(matchPakkiReactRoute('/reversi')?.entry.id).toBe('pakki-batch6-reversi-index');
			expect(matchPakkiReactRoute('/theme-editor')?.entry.id).toBe('pakki-batch6-theme-editor');
			expect(matchPakkiReactRoute('/install-extensions')?.entry.id).toBe('pakki-batch6-install-extensions');

			signedIn = true;
			for (const path of gatedPaths) {
				expect(matchPakkiReactRoute(path)).not.toBeNull();
			}
		} finally {
			dispose();
		}

		expect(matchPakkiReactRoute('/gallery')).toBeNull();
		expect(matchPakkiReactRoute('/games')).toBeNull();
		clearPakkiReactRoutes();
	});
});
