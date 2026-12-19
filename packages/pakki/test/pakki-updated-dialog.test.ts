/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Root } from 'react-dom/client';
import type { PwaInstallState } from '@@/js/pwa-install.js';

const spies = vi.hoisted(() => ({
	triggerConfetti: vi.fn(),
	pakkiToast: vi.fn(),
	getPwaInstallState: vi.fn<() => PwaInstallState>(),
	subscribePwaInstallState: vi.fn(() => () => {}),
	triggerNativePwaInstall: vi.fn<() => Promise<'accepted' | 'dismissed' | 'unavailable'>>(),
	requestPwaHandoffAndNavigate: vi.fn<() => Promise<boolean>>(),
	getAccount: vi.fn<() => { token?: string } | null>(),
}));

vi.mock('@/runtime/confetti.js', () => ({
	triggerConfetti: spies.triggerConfetti,
}));

vi.mock('@/overlays/PakkiOverlayHost.js', () => ({
	pakkiToast: spies.pakkiToast,
}));

vi.mock('@/runtime/session.js', () => ({
	getAccount: spies.getAccount,
}));

vi.mock('@@/js/pwa-install.js', () => ({
	getPwaInstallState: spies.getPwaInstallState,
	subscribePwaInstallState: spies.subscribePwaInstallState,
	triggerNativePwaInstall: spies.triggerNativePwaInstall,
}));

vi.mock('@@/js/pwa-handoff.js', () => ({
	requestPwaHandoffAndNavigate: spies.requestPwaHandoffAndNavigate,
}));

import { PakkiUpdatedDialog } from '@/overlays/PakkiUpdatedDialog.js';
import { setI18nLocale } from '@/runtime/i18n.js';

describe('PakkiUpdatedDialog', () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		setI18nLocale({
			misskeyUpdated: 'Misskey 更新完成！',
			thankYouForTestingBeta: '感谢测试预览版',
			gotIt: '知道了',
			_pwaInstall: {
				installToHomeScreen: '安装 Web App',
				installGuideTitle: '如何安装 Web App',
				iosSafariGuide: '点击分享再添加到主屏幕',
				iosOtherGuide: '请复制链接到 Safari 打开',
				androidManualGuide: '点击右上角菜单添加到主屏幕',
				inAppBrowserGuide: '请在外部浏览器打开',
				copyUrl: '复制链接',
				urlCopied: '链接已复制',
				installedSuccess: '已添加到主屏幕',
			},
		} as never);
		container = window.document.createElement('div');
		window.document.body.appendChild(container);
		root = createRoot(container);
		spies.triggerConfetti.mockReset();
		spies.pakkiToast.mockReset();
		spies.subscribePwaInstallState.mockClear();
		spies.triggerNativePwaInstall.mockReset();
		spies.requestPwaHandoffAndNavigate.mockReset();
		spies.requestPwaHandoffAndNavigate.mockResolvedValue(false);
		spies.getAccount.mockReset();
		spies.getAccount.mockReturnValue(null);
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		container.remove();
		window.document.body.innerHTML = '';
	});

	it('fires 3s fireworks on mount and hides install button on desktop/installed PWA', () => {
		spies.getPwaInstallState.mockReturnValue({
			showInstallButton: false,
			mode: 'desktop-or-installed',
			isIos: false,
			isIpad: false,
			isInAppBrowser: false,
			hasNativePrompt: false,
			isInstalled: true,
		});

		act(() => {
			root.render(createElement(PakkiUpdatedDialog, { version: '2026.12.0-pari.53' }));
		});

		expect(spies.triggerConfetti).toHaveBeenCalledWith({ duration: 3000 });
		const buttons = [...window.document.body.querySelectorAll('button')].map((b) => b.textContent?.trim());
		expect(buttons).toEqual(['知道了']);
	});

	it('places Install to Home Screen above Got it on mobile browser and runs native prompt', async () => {
		spies.getPwaInstallState.mockReturnValue({
			showInstallButton: true,
			mode: 'native',
			isIos: false,
			isIpad: false,
			isInAppBrowser: false,
			hasNativePrompt: true,
			isInstalled: false,
		});
		spies.triggerNativePwaInstall.mockResolvedValue('accepted');

		act(() => {
			root.render(createElement(PakkiUpdatedDialog, { version: '2026.12.0-pari.53' }));
		});

		const buttons = [...window.document.body.querySelectorAll('button')];
		expect(buttons.map((b) => b.textContent?.trim())).toEqual(['安装 Web App', '知道了']);

		await act(async () => {
			buttons[0]!.click();
		});

		expect(spies.triggerNativePwaInstall).toHaveBeenCalledOnce();
		expect(spies.pakkiToast).toHaveBeenCalledWith('已添加到主屏幕', 3000);
	});

	it('navigates to /install-pwa handoff page on iOS Safari when signed in, and falls back to inline guide otherwise', async () => {
		spies.getPwaInstallState.mockReturnValue({
			showInstallButton: true,
			mode: 'ios-safari',
			isIos: true,
			isIpad: false,
			isInAppBrowser: false,
			hasNativePrompt: false,
			isInstalled: false,
		});
		spies.getAccount.mockReturnValue({ token: 'session-token' });
		spies.requestPwaHandoffAndNavigate.mockResolvedValueOnce(true);

		act(() => {
			root.render(createElement(PakkiUpdatedDialog, { version: '2026.12.0-pari.53' }));
		});

		const installBtn = [...window.document.body.querySelectorAll('button')].find((b) => b.textContent?.includes('安装 Web App'));
		expect(installBtn).toBeTruthy();

		await act(async () => {
			installBtn!.click();
		});

		expect(spies.requestPwaHandoffAndNavigate).toHaveBeenCalledWith(expect.objectContaining({
			token: 'session-token',
			ui: 'pakki',
		}));
		expect(window.document.body.textContent).not.toContain('如何安装 Web App');

		spies.requestPwaHandoffAndNavigate.mockResolvedValueOnce(false);
		await act(async () => {
			installBtn!.click();
		});

		expect(window.document.body.textContent).toContain('如何安装 Web App');
		expect(window.document.body.textContent).toContain('点击分享再添加到主屏幕');
	});
});
