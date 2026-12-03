/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import fs from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { App, createPakkiAppStores } from '../src/App.js';

function collectSourceFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			out.push(...collectSourceFiles(full));
		} else if (/\.(ts|tsx)$/.test(entry.name)) {
			out.push(full);
		}
	}
	return out;
}

afterEach(() => {
	window.localStorage.clear();
	window.document.body.innerHTML = '';
	vi.restoreAllMocks();
});

async function flushAsync() {
	await act(async () => {
		await new Promise((r) => window.setTimeout(r, 20));
	});
}

describe('pakki standalone pure React app', () => {
	test('packages/pakki/src has zero imports from vue or packages/frontend', () => {
		const srcDir = path.resolve(import.meta.dirname, '../src');
		const files = collectSourceFiles(srcDir);
		expect(files.length).toBeGreaterThan(5);

		for (const file of files) {
			const content = fs.readFileSync(file, 'utf8');
			expect(content).not.toMatch(/from\s+['"]vue['"]/);
			expect(content).not.toMatch(/packages\/frontend/);
			expect(content).not.toMatch(/\.\.\/\.\.\/frontend\//);
		}
	});

	test('renders pure React shell, navigates Pages natively, toggles theme, and opens Portal dialog', async () => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		vi.spyOn(window, 'fetch').mockImplementation(async (input) => {
			const url = typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
			const respond = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
			if (url.endsWith('/api/pages/show')) {
				return respond({
					id: 'page-demo',
					createdAt: '2026-12-03T10:00:00.000Z',
					updatedAt: '2026-12-03T10:00:00.000Z',
					userId: 'u-alice',
					user: {
						id: 'u-alice',
						name: 'Alice',
						username: 'alice',
						host: null,
						avatarUrl: '/avatar/alice',
						avatarBlurhash: null,
						avatarDecorations: [],
						isBot: false,
						isCat: false,
						emojis: {},
						onlineStatus: 'online',
					},
					content: [{ id: 'b1', type: 'text', text: 'Demo page body' }],
					variables: [],
					script: '',
					title: 'Demo Page',
					name: 'demo',
					summary: null,
					hideTitleWhenPinned: false,
					alignCenter: false,
					font: 'sans-serif',
					eyeCatchingImageId: null,
					eyeCatchingImage: null,
					attachedFiles: [],
					likedCount: 1,
					isLiked: false,
				});
			}
			return respond([]);
		});

		const fallbacks: string[] = [];
		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		const root = createRoot(container);

		const stores = createPakkiAppStores({
			initialPath: '/',
			autoBootSession: false,
			onUniversalFallback: (url) => fallbacks.push(url),
		});

		await act(async () => {
			root.render(<App stores={stores} />);
		});

		expect(container.querySelector('[data-pakki-shell="standalone"]')).not.toBeNull();

		const pagesLink = container.querySelector<HTMLAnchorElement>('[data-pakki-nav="pages-list"]');
		expect(pagesLink).not.toBeNull();
		await act(async () => {
			pagesLink!.click();
		});
		await flushAsync();
		expect(stores.router.getSnapshot().fullPath).toBe('/pages');
		expect(container.querySelector('[data-route-id="pages-list"]')).not.toBeNull();

		await act(async () => {
			stores.router.navigate('/@alice/pages/demo', 'push');
		});
		await flushAsync();
		expect(stores.router.getSnapshot().fullPath).toBe('/@alice/pages/demo');
		expect(container.querySelector('[data-route-id="page-view"]')).not.toBeNull();
		expect(fallbacks).toEqual([]);

		const themeBtn = container.querySelector<HTMLButtonElement>('[data-pakki-theme-toggle="true"]');
		expect(themeBtn).not.toBeNull();
		await act(async () => {
			themeBtn!.click();
		});
		expect(window.document.documentElement.dataset.colorScheme).toBe('dark');

		const signInBtn = container.querySelector<HTMLButtonElement>('[data-pakki-signin-trigger="true"]');
		expect(signInBtn).not.toBeNull();
		await act(async () => {
			signInBtn!.click();
		});
		expect(window.document.body.querySelector('[data-pakki-signin-dialog="true"]')).not.toBeNull();

		await act(async () => {
			stores.router.navigate('/admin');
		});
		expect(fallbacks).toEqual(['/admin?ui=default']);

		await act(async () => {
			root.unmount();
		});
		stores.dispose();
	});
});
