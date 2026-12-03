/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import fs from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, test } from 'vitest';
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
});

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
		expect(stores.router.getSnapshot().fullPath).toBe('/pages');

		const samplePageLink = container.querySelector<HTMLAnchorElement>('[data-pakki-open-sample-page="true"]');
		expect(samplePageLink).not.toBeNull();
		await act(async () => {
			samplePageLink!.click();
		});
		expect(stores.router.getSnapshot().fullPath).toBe('/@alice/pages/demo');
		expect(container.querySelector('[data-pakki-page-username="alice"]')).not.toBeNull();
		expect(container.querySelector('[data-pakki-page-name="demo"]')).not.toBeNull();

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

		const adminLink = container.querySelector<HTMLAnchorElement>('[data-pakki-fallback-admin="true"]');
		expect(adminLink).not.toBeNull();
		await act(async () => {
			adminLink!.click();
		});
		expect(fallbacks).toEqual(['/admin?ui=default']);

		await act(async () => {
			root.unmount();
		});
		stores.dispose();
	});
});
