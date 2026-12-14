/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	forwardRef,
	useCallback,
	useEffect,
	useImperativeHandle,
	useMemo,
	useRef,
	useState,
} from 'react';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import styles from './pakki-auth.module.scss';
import type { PakkiCaptchaTokens } from './auth-helpers.js';
import type { PakkiCaptchaConfig } from '../../core/types.js';
import type { KeyboardEvent } from 'react';

export type PakkiCaptchaProvider = 'hcaptcha' | 'recaptcha' | 'turnstile' | 'mcaptcha' | 'testcaptcha';

export type PakkiCaptchaWidgetApi = {
	render: (
		container: string | Node,
		options: {
			readonly sitekey?: string | null;
			readonly theme?: 'light' | 'dark';
			readonly callback?: (token?: string) => void;
			readonly 'expired-callback'?: () => void;
			readonly 'error-callback'?: () => void;
		},
	) => string;
	remove?: (id: string) => void;
	reset?: (id?: string) => void;
};

export type PakkiCaptchaHandle = {
	reset: () => void;
};

export type PakkiCaptchaProps = {
	provider: PakkiCaptchaProvider;
	sitekey: string | null;
	instanceUrl?: string | null;
	value?: string | null;
	onChange?: (token: string | null) => void;
	resetKey?: number;
	className?: string;
};

type ScriptConfig = {
	globalKey: 'hcaptcha' | 'grecaptcha' | 'turnstile';
	scriptId: string;
	src: string;
};

const SCRIPT_CONFIGS: Record<'hcaptcha' | 'recaptcha' | 'turnstile', ScriptConfig> = {
	hcaptcha: {
		globalKey: 'hcaptcha',
		scriptId: 'script-hcaptcha',
		src: 'https://js.hcaptcha.com/1/api.js?render=explicit&recaptchacompat=off',
	},
	recaptcha: {
		globalKey: 'grecaptcha',
		scriptId: 'script-recaptcha',
		src: 'https://www.recaptcha.net/recaptcha/api.js?render=explicit',
	},
	turnstile: {
		globalKey: 'turnstile',
		scriptId: 'script-turnstile',
		src: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
	},
};

function getGlobalWidgetApi(provider: PakkiCaptchaProvider): PakkiCaptchaWidgetApi | null {
	if (typeof window === 'undefined' || provider === 'mcaptcha' || provider === 'testcaptcha') {
		return null;
	}
	const key = SCRIPT_CONFIGS[provider].globalKey;
	const candidate = (window as unknown as Record<string, unknown>)[key];
	if (candidate && typeof (candidate as PakkiCaptchaWidgetApi).render === 'function') {
		return candidate as PakkiCaptchaWidgetApi;
	}
	return null;
}

function buildMcaptchaIframeUrl(instanceUrl: string | null | undefined, sitekey: string | null): string | null {
	if (!instanceUrl || !sitekey) return null;
	try {
		const url = new URL('/widget', instanceUrl);
		url.searchParams.set('sitekey', sitekey);
		return url.toString();
	} catch {
		return null;
	}
}

export const PakkiCaptcha = forwardRef<PakkiCaptchaHandle, PakkiCaptchaProps>(({
	provider,
	sitekey,
	instanceUrl = null,
	onChange,
	resetKey = 0,
	className,
}, ref) => {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const theme: 'dark' | 'light' = snapshot?.darkMode ? 'dark' : 'light';

	const onChangeRef = useRef(onChange);
	onChangeRef.current = onChange;

	const emitToken = useCallback((token: string | null | undefined) => {
		onChangeRef.current?.(typeof token === 'string' && token.length > 0 ? token : null);
	}, []);

	const isExternal = provider === 'hcaptcha' || provider === 'recaptcha' || provider === 'turnstile';
	const [available, setAvailable] = useState<boolean>(() => !isExternal || getGlobalWidgetApi(provider) != null);
	const [loadError, setLoadError] = useState(false);
	const [loadAttempt, setLoadAttempt] = useState(0);

	const containerRef = useRef<HTMLDivElement | null>(null);
	const widgetIdRef = useRef<string | undefined>(undefined);
	const mcaptchaDestroyRef = useRef<(() => void) | null>(null);

	const [mcaptchaMountVersion, setMcaptchaMountVersion] = useState(0);
	const [testcaptchaInput, setTestcaptchaInput] = useState('');
	const [testcaptchaPassed, setTestcaptchaPassed] = useState(false);

	const resetWidget = useCallback(() => {
		emitToken(null);
		if (isExternal && widgetIdRef.current !== undefined) {
			const api = getGlobalWidgetApi(provider);
			try {
				api?.reset?.(widgetIdRef.current);
			} catch {
			}
		}
		if (provider === 'testcaptcha') {
			setTestcaptchaInput('');
			setTestcaptchaPassed(false);
		}
		if (provider === 'mcaptcha') {
			mcaptchaDestroyRef.current?.();
			mcaptchaDestroyRef.current = null;
			setMcaptchaMountVersion((v) => v + 1);
		}
	}, [emitToken, isExternal, provider]);

	useImperativeHandle(ref, () => ({ reset: resetWidget }), [resetWidget]);

	const prevResetKeyRef = useRef(resetKey);
	useEffect(() => {
		if (prevResetKeyRef.current !== resetKey) {
			prevResetKeyRef.current = resetKey;
			resetWidget();
		}
	}, [resetKey, resetWidget]);

	useEffect(() => {
		if (!isExternal || typeof window === 'undefined') {
			setLoadError(false);
			setAvailable(true);
			return undefined;
		}
		if (getGlobalWidgetApi(provider) != null) {
			setLoadError(false);
			setAvailable(true);
			return undefined;
		}

		const cfg = SCRIPT_CONFIGS[provider];
		setLoadError(false);
		setAvailable(false);

		let scriptEl = window.document.getElementById(cfg.scriptId) as HTMLScriptElement | null;
		if (!scriptEl) {
			scriptEl = window.document.createElement('script');
			scriptEl.async = true;
			scriptEl.id = cfg.scriptId;
			scriptEl.src = cfg.src;
			window.document.head.appendChild(scriptEl);
		}

		const onLoad = () => {
			window.clearTimeout(timer);
			setLoadError(false);
			setAvailable(true);
		};
		const onError = () => {
			window.clearTimeout(timer);
			setAvailable(false);
			setLoadError(true);
		};

		scriptEl.addEventListener('load', onLoad);
		scriptEl.addEventListener('error', onError);
		const timer = window.setTimeout(() => {
			if (getGlobalWidgetApi(provider) == null) {
				setLoadError(true);
			} else {
				setLoadError(false);
				setAvailable(true);
			}
		}, 15_000);

		return () => {
			window.clearTimeout(timer);
			scriptEl?.removeEventListener('load', onLoad);
			scriptEl?.removeEventListener('error', onError);
		};
	}, [isExternal, loadAttempt, provider]);

	useEffect(() => {
		if (!isExternal || !available || loadError || !sitekey || typeof window === 'undefined') {
			return undefined;
		}
		const hostEl = containerRef.current;
		if (!hostEl) return undefined;

		let cancelled = false;
		let retryTimer: number | null = null;
		let attempts = 0;

		const tryRender = () => {
			if (cancelled) return;
			const api = getGlobalWidgetApi(provider);
			if (!api) {
				if (attempts < 40) {
					attempts += 1;
					retryTimer = window.setTimeout(tryRender, 50);
				}
				return;
			}
			hostEl.replaceChildren();
			const mountNode = window.document.createElement('div');
			hostEl.appendChild(mountNode);
			widgetIdRef.current = api.render(mountNode, {
				sitekey,
				theme,
				callback: (token?: string) => emitToken(token ?? null),
				'expired-callback': () => emitToken(null),
				'error-callback': () => emitToken(null),
			});
		};

		tryRender();

		return () => {
			cancelled = true;
			if (retryTimer != null) window.clearTimeout(retryTimer);
			const api = getGlobalWidgetApi(provider);
			if (api && widgetIdRef.current !== undefined) {
				try {
					api.remove?.(widgetIdRef.current);
				} catch {
				}
				widgetIdRef.current = undefined;
			}
			hostEl.replaceChildren();
		};
	}, [available, emitToken, isExternal, loadError, provider, sitekey, theme]);

	useEffect(() => {
		if (provider !== 'mcaptcha' || !instanceUrl || !sitekey || typeof window === 'undefined') {
			return undefined;
		}
		let active = true;
		let targetHost = '';
		try {
			targetHost = new URL(instanceUrl).host;
		} catch {
			return undefined;
		}

		const createReceiver = bridge?.actions.createMcaptchaReceiver;
		if (createReceiver) {
			void createReceiver({
				siteKey: sitekey,
				instanceUrl,
				onToken: (token) => {
					if (active) emitToken(token);
				},
			}).then((handle) => {
				if (!active) {
					handle.destroy();
					return;
				}
				mcaptchaDestroyRef.current = handle.destroy;
			}).catch(() => {});
		}

		const onMessage = (message: MessageEvent) => {
			if (!active) return;
			const data = message.data as { token?: unknown } | null | undefined;
			if (!data || typeof data !== 'object' || typeof data.token !== 'string' || !data.token) {
				return;
			}
			try {
				if (new URL(message.origin).host === targetHost) {
					emitToken(data.token);
				}
			} catch {
			}
		};

		window.addEventListener('message', onMessage);
		return () => {
			active = false;
			window.removeEventListener('message', onMessage);
			mcaptchaDestroyRef.current?.();
			mcaptchaDestroyRef.current = null;
		};
	}, [bridge, emitToken, instanceUrl, mcaptchaMountVersion, provider, sitekey]);

	const mcaptchaIframeUrl = useMemo(
		() => (provider === 'mcaptcha' ? buildMcaptchaIframeUrl(instanceUrl, sitekey) : null),
		[instanceUrl, provider, sitekey],
	);

	const handleRetryLoad = useCallback(() => {
		if (isExternal && typeof window !== 'undefined') {
			window.document.getElementById(SCRIPT_CONFIGS[provider].scriptId)?.remove();
		}
		setLoadAttempt((prev) => prev + 1);
	}, [isExternal, provider]);

	const handleTestcaptchaSubmit = useCallback(() => {
		const ok = testcaptchaInput === 'ai-chan-kawaii';
		setTestcaptchaPassed(ok);
		emitToken(ok ? 'testcaptcha-passed' : null);
		if (!ok) {
			setTestcaptchaInput('');
		}
	}, [emitToken, testcaptchaInput]);

	const handleTestcaptchaKeyDown = useCallback((ev: KeyboardEvent<HTMLInputElement>) => {
		if (ev.key === 'Enter') {
			ev.preventDefault();
			ev.stopPropagation();
			handleTestcaptchaSubmit();
		}
	}, [handleTestcaptchaSubmit]);

	return h('div', {
		className: cx(styles.captchaRoot, className),
		'data-pakki-captcha': provider,
	},
	loadError && h('div', { className: styles.captchaErrorBox },
		h('div', null, pakkiI18n.ts._signup.captchaLoadFailed),
		h(PakkiButton, {
			inline: true,
			rounded: true,
			onClick: handleRetryLoad,
		}, h('i', { className: 'ti ti-refresh', 'aria-hidden': true }), ' ', pakkiI18n.ts.retry),
	),
	!loadError && !available && h('div', { className: styles.mutedText },
		h(PakkiLoading, { inline: true, em: true }),
		' ',
		pakkiI18n.ts.loading,
	),
	!loadError && provider === 'mcaptcha' && mcaptchaIframeUrl && h('iframe', {
		key: mcaptchaMountVersion,
		src: mcaptchaIframeUrl,
		title: 'mCaptcha',
		className: styles.mcaptchaFrame,
	}),
	!loadError && provider === 'testcaptcha' && h('div', { className: styles.testcaptchaBox },
		h('img', {
			src: '/client-assets/testcaptcha.png',
			alt: pakkiI18n.ts._pakki.testCaptchaAlt,
			className: styles.testcaptchaImg,
		}),
		testcaptchaPassed
			? h('div', { className: styles.statusSuccess, 'data-testid': 'testcaptcha-passed' }, pakkiI18n.ts._pakki.testCaptchaPassed)
			: h('div', { className: styles.testcaptchaControls },
				h('div', { className: styles.testcaptchaPrompt }, pakkiI18n.ts._pakki.testCaptchaPrompt),
				h('div', { className: styles.testcaptchaRow },
					h('input', {
						type: 'text',
						value: testcaptchaInput,
						className: styles.testcaptchaInput,
						'data-testid': 'testcaptcha-input',
						onChange: (ev) => setTestcaptchaInput(ev.target.value),
						onKeyDown: handleTestcaptchaKeyDown,
					}),
					h(PakkiButton, {
						small: true,
						inline: true,
						dataTestId: 'testcaptcha-submit',
						onClick: handleTestcaptchaSubmit,
					}, pakkiI18n.ts._pakki.submit),
				),
			),
	),
	!loadError && isExternal && h('div', {
		ref: containerRef,
		'data-testid': `captcha-${provider}`,
	}),
	);
});

export function PakkiCaptchaStack({
	config,
	tokens,
	onChange,
	resetKey = 0,
	className,
}: {
	config: PakkiCaptchaConfig;
	tokens: PakkiCaptchaTokens;
	onChange: (next: PakkiCaptchaTokens) => void;
	resetKey?: number;
	className?: string;
}) {
	const patch = useCallback((key: keyof PakkiCaptchaTokens, value: string | null) => {
		onChange({ ...tokens, [key]: value });
	}, [onChange, tokens]);

	return h('div', { className: cx(styles.formStack, className) },
		config.enableHcaptcha && h(PakkiCaptcha, {
			provider: 'hcaptcha',
			sitekey: config.hcaptchaSiteKey ?? null,
			value: tokens.hCaptchaResponse,
			resetKey,
			onChange: (v) => patch('hCaptchaResponse', v),
		}),
		config.enableMcaptcha && h(PakkiCaptcha, {
			provider: 'mcaptcha',
			sitekey: config.mcaptchaSiteKey ?? null,
			instanceUrl: config.mcaptchaInstanceUrl ?? null,
			value: tokens.mCaptchaResponse,
			resetKey,
			onChange: (v) => patch('mCaptchaResponse', v),
		}),
		config.enableRecaptcha && h(PakkiCaptcha, {
			provider: 'recaptcha',
			sitekey: config.recaptchaSiteKey ?? null,
			value: tokens.reCaptchaResponse,
			resetKey,
			onChange: (v) => patch('reCaptchaResponse', v),
		}),
		config.enableTurnstile && h(PakkiCaptcha, {
			provider: 'turnstile',
			sitekey: config.turnstileSiteKey ?? null,
			value: tokens.turnstileResponse,
			resetKey,
			onChange: (v) => patch('turnstileResponse', v),
		}),
		config.enableTestcaptcha && h(PakkiCaptcha, {
			provider: 'testcaptcha',
			sitekey: null,
			value: tokens.testcaptchaResponse,
			resetKey,
			onChange: (v) => patch('testcaptchaResponse', v),
		}),
	);
}
