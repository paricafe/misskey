/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useRef, useState, type ReactElement } from 'react';
import type * as Misskey from 'misskey-js';
import { pk } from '@/core/pakki-copy.js';
import { getStoreVal } from '@/core/preferences.js';
import { Button } from '@/ui/index.js';
import s from './auth.module.scss';

export type CaptchaProvider = 'hcaptcha' | 'recaptcha' | 'turnstile' | 'mcaptcha' | 'testcaptcha';

export type ActiveCaptchaConfig = {
	provider: CaptchaProvider;
	field: 'hcaptcha-response' | 'g-recaptcha-response' | 'turnstile-response' | 'm-captcha-response' | 'testcaptcha-response';
	sitekey: string | null;
	scriptUrl?: string;
	globalName?: 'hcaptcha' | 'grecaptcha' | 'turnstile';
	instanceUrl?: string | null;
};

type CaptchaGlobal = {
	render: (container: HTMLElement, options: Record<string, unknown>) => string;
	reset?: (widgetId?: string) => void;
	remove?: (widgetId?: string) => void;
};

type LegacyMeta = Misskey.entities.MetaDetailed & { mcaptchaSitekey?: string | null };

export function resolveActiveCaptcha(instance: Misskey.entities.MetaDetailed): ActiveCaptchaConfig | null {
	if (instance.enableHcaptcha) return { provider: 'hcaptcha', field: 'hcaptcha-response', sitekey: instance.hcaptchaSiteKey ?? null, scriptUrl: 'https://js.hcaptcha.com/1/api.js?render=explicit&recaptchacompat=off', globalName: 'hcaptcha' };
	if (instance.enableRecaptcha) return { provider: 'recaptcha', field: 'g-recaptcha-response', sitekey: instance.recaptchaSiteKey ?? null, scriptUrl: 'https://www.recaptcha.net/recaptcha/api.js?render=explicit', globalName: 'grecaptcha' };
	if (instance.enableTurnstile) return { provider: 'turnstile', field: 'turnstile-response', sitekey: instance.turnstileSiteKey ?? null, scriptUrl: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', globalName: 'turnstile' };
	if (instance.enableMcaptcha) {
		const sitekey = instance.mcaptchaSiteKey ?? (instance as LegacyMeta).mcaptchaSitekey ?? null;
		return { provider: 'mcaptcha', field: 'm-captcha-response', sitekey, instanceUrl: instance.mcaptchaInstanceUrl ?? null };
	}
	if (instance.enableTestcaptcha) return { provider: 'testcaptcha', field: 'testcaptcha-response', sitekey: 'testcaptcha' };
	return null;
}

function buildMcaptchaUrl(instanceUrl: string | null | undefined, sitekey: string | null): string | null {
	if (!instanceUrl || !sitekey) return null;
	try {
		const url = new URL('/widget', instanceUrl);
		if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
		url.searchParams.set('sitekey', sitekey);
		return url.toString();
	} catch {
		return null;
	}
}

function getCaptchaGlobal(name: 'hcaptcha' | 'grecaptcha' | 'turnstile'): CaptchaGlobal | undefined {
	return (window as unknown as Record<string, CaptchaGlobal | undefined>)[name];
}

export function CaptchaBox({ config, onToken }: { config: ActiveCaptchaConfig; onToken: (token: string | null) => void }): ReactElement {
	const containerRef = useRef<HTMLDivElement | null>(null);
	const onTokenRef = useRef(onToken);
	onTokenRef.current = onToken;
	const [testInput, setTestInput] = useState('');
	const [testSubmitted, setTestSubmitted] = useState(false);
	const [loadError, setLoadError] = useState(false);

	useEffect(() => {
		if (config.provider !== 'mcaptcha' || !config.instanceUrl) return;
		let expectedOrigin = '';
		try { expectedOrigin = new URL(config.instanceUrl).origin; } catch { return; }
		const onMessage = (ev: MessageEvent<unknown>) => {
			if (ev.origin !== expectedOrigin) return;
			const payload = ev.data as { token?: unknown } | null;
			if (payload && typeof payload === 'object' && typeof payload.token === 'string' && payload.token.length > 0) {
				onTokenRef.current(payload.token);
			}
		};
		window.addEventListener('message', onMessage);
		return () => window.removeEventListener('message', onMessage);
	}, [config.provider, config.instanceUrl]);

	useEffect(() => {
		if (!config.globalName || !config.scriptUrl) return;
		if (!config.sitekey) { setLoadError(true); return; }
		const { globalName, scriptUrl, sitekey, provider } = config;
		const scriptId = `pakki-captcha-script-${provider}`;
		let cancelled = false;
		let rendered = false;
		let widgetId: string | undefined;
		let pollTimer: number | null = null;
		let failTimer: number | null = null;
		setLoadError(false);

		const clearTimers = () => {
			if (pollTimer !== null) window.clearTimeout(pollTimer);
			if (failTimer !== null) window.clearTimeout(failTimer);
			pollTimer = null;
			failTimer = null;
		};

		const tryRender = () => {
			if (cancelled || rendered) return;
			const api = getCaptchaGlobal(globalName);
			const hostEl = containerRef.current;
			if (!api || typeof api.render !== 'function' || !hostEl) {
				pollTimer = window.setTimeout(tryRender, 50);
				return;
			}
			rendered = true;
			clearTimers();
			hostEl.innerHTML = '';
			const target = window.document.createElement('div');
			hostEl.appendChild(target);
			widgetId = api.render(target, {
				sitekey,
				theme: getStoreVal('darkMode') ? 'dark' : 'light',
				callback: (token: string) => { if (!cancelled) onTokenRef.current(token || null); },
				'expired-callback': () => { if (!cancelled) onTokenRef.current(null); },
				'error-callback': () => { if (!cancelled) onTokenRef.current(null); },
			});
		};

		const onScriptError = () => { if (!cancelled) { clearTimers(); setLoadError(true); } };

		let scriptEl = window.document.getElementById(scriptId) as HTMLScriptElement | null;
		if (!getCaptchaGlobal(globalName)?.render) {
			if (!scriptEl) {
				scriptEl = Object.assign(window.document.createElement('script'), { id: scriptId, async: true, src: scriptUrl });
				window.document.head.appendChild(scriptEl);
			}
			scriptEl.addEventListener('load', tryRender);
			scriptEl.addEventListener('error', onScriptError);
			failTimer = window.setTimeout(() => { if (!cancelled && !rendered) setLoadError(true); }, 15_000);
		}
		tryRender();

		return () => {
			cancelled = true;
			clearTimers();
			scriptEl?.removeEventListener('load', tryRender);
			scriptEl?.removeEventListener('error', onScriptError);
			const api = getCaptchaGlobal(globalName);
			if (widgetId !== undefined && api) {
				try { api.reset?.(widgetId); } catch {}
				try { api.remove?.(widgetId); } catch {}
			}
			if (containerRef.current) containerRef.current.innerHTML = '';
		};
	}, [config.provider, config.globalName, config.scriptUrl, config.sitekey]);

	if (config.provider === 'testcaptcha') {
		return (
			<div className={s.bannerInfo} data-testid="captcha-box" data-provider="testcaptcha">
				<input
					type="text"
					value={testInput}
					placeholder={pk('输入验证码令牌', 'Enter captcha token', 'CAPTCHAトークンを入力')}
					data-testid="testcaptcha-input"
					onChange={(ev) => {
						setTestInput(ev.target.value);
						if (testSubmitted) { setTestSubmitted(false); onTokenRef.current(null); }
					}}
				/>
				<Button
					type="button"
					size="sm"
					variant="tonal"
					data-testid="testcaptcha-submit"
					onClick={() => {
						const val = testInput.trim();
						onTokenRef.current(val.length > 0 ? val : null);
						setTestSubmitted(val.length > 0);
					}}
				>
					{pk('验证', 'Verify', '認証')}
				</Button>
			</div>
		);
	}

	if (config.provider === 'mcaptcha') {
		const iframeUrl = buildMcaptchaUrl(config.instanceUrl, config.sitekey);
		return iframeUrl ? (
			<div data-testid="captcha-box" data-provider="mcaptcha">
				<iframe title="mCaptcha" src={iframeUrl} style={{ border: 'none', width: '100%', maxWidth: '320px', height: '80px' }} />
			</div>
		) : <div className={s.bannerError}>{pk('缺少 mCaptcha 配置。', 'mCaptcha configuration is missing.', 'mCaptcha の設定がありません。')}</div>;
	}

	if (loadError) {
		return <div className={s.bannerError} data-testid="captcha-box" data-provider={config.provider}>{pk('验证码组件加载失败。', 'Failed to load captcha widget.', 'CAPTCHAウィジェットの読み込みに失敗しました。')}</div>;
	}

	return <div ref={containerRef} data-testid="captcha-box" data-provider={config.provider} />;
}
