/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { pakkiApiWithDialog } from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiFormSlot } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiRadios } from '../../../ui/PakkiRadios.js';
import { PakkiCaptcha } from '../../auth/PakkiCaptcha.js';
import { PakkiSearchMarker } from '../../settings/shell/PakkiSearchMarker.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { usePakkiForm } from '../shared/usePakkiForm.js';
import {
	AdminFormFooter,
	extractAdminApiErrorMessage,
	renderInlineStrongAndBreaks,
	useRefreshInstanceMeta,
} from './admin-config-helpers.js';
import styles from './pakki-admin-config.module.scss';
import type { PakkiApiDialogCustomErrors } from '../../../overlays/PakkiOverlayHost.js';
import type * as Misskey from 'misskey-js';

type CaptchaProvider = Misskey.entities.AdminCaptchaCurrentResponse['provider'];

function getCaptchaSaveErrors(): PakkiApiDialogCustomErrors {
	return {
		'0f4fe2f1-2c15-4d6e-b714-efbfcde231cd': {
			title: pakkiI18n.ts._captcha._error._requestFailed.title,
			text: pakkiI18n.ts._captcha._error._requestFailed.text,
		},
		'c41c067f-24f3-4150-84b2-b5a3ae8c2214': {
			title: pakkiI18n.ts._captcha._error._verificationFailed.title,
			text: pakkiI18n.ts._captcha._error._verificationFailed.text,
		},
		'f868d509-e257-42a9-99c1-42614b031a97': {
			title: pakkiI18n.ts._captcha._error._unknown.title,
			text: pakkiI18n.ts._captcha._error._unknown.text,
		},
	};
}

function BotProtectionForm({ current }: { current: Misskey.entities.AdminCaptchaCurrentResponse }) {
	const refreshInstanceMeta = useRefreshInstanceMeta();
	const [captchaResult, setCaptchaResult] = useState<string | null>(null);
	const [captchaResetCounter, setCaptchaResetCounter] = useState(0);

	const onSave = useCallback(async (state: {
		provider: CaptchaProvider;
		hcaptchaSiteKey: string | null;
		hcaptchaSecretKey: string | null;
		mcaptchaSiteKey: string | null;
		mcaptchaSecretKey: string | null;
		mcaptchaInstanceUrl: string | null;
		recaptchaSiteKey: string | null;
		recaptchaSecretKey: string | null;
		turnstileSiteKey: string | null;
		turnstileSecretKey: string | null;
	}) => {
		const { provider } = state;
		if (provider === 'none') {
			await pakkiApiWithDialog('admin/captcha/save', {
				provider,
			}, getCaptchaSaveErrors());
		} else {
			const sitekey = provider === 'hcaptcha'
				? state.hcaptchaSiteKey
				: provider === 'mcaptcha'
					? state.mcaptchaSiteKey
					: provider === 'recaptcha'
						? state.recaptchaSiteKey
						: provider === 'turnstile'
							? state.turnstileSiteKey
							: null;
			const secret = provider === 'hcaptcha'
				? state.hcaptchaSecretKey
				: provider === 'mcaptcha'
					? state.mcaptchaSecretKey
					: provider === 'recaptcha'
						? state.recaptchaSecretKey
						: provider === 'turnstile'
							? state.turnstileSecretKey
							: null;
			await pakkiApiWithDialog('admin/captcha/save', {
				provider,
				sitekey,
				secret,
				instanceUrl: state.mcaptchaInstanceUrl,
				captchaResult,
			}, getCaptchaSaveErrors());
		}
		await refreshInstanceMeta();
	}, [captchaResult, refreshInstanceMeta]);

	const form = usePakkiForm({
		provider: current.provider ?? 'none',
		hcaptchaSiteKey: current.hcaptcha?.siteKey ?? null,
		hcaptchaSecretKey: current.hcaptcha?.secretKey ?? null,
		mcaptchaSiteKey: current.mcaptcha?.siteKey ?? null,
		mcaptchaSecretKey: current.mcaptcha?.secretKey ?? null,
		mcaptchaInstanceUrl: current.mcaptcha?.instanceUrl ?? null,
		recaptchaSiteKey: current.recaptcha?.siteKey ?? null,
		recaptchaSecretKey: current.recaptcha?.secretKey ?? null,
		turnstileSiteKey: current.turnstile?.siteKey ?? null,
		turnstileSecretKey: current.turnstile?.secretKey ?? null,
	}, onSave);

	const valuesSig = JSON.stringify(form.values);
	const prevValuesSigRef = useRef(valuesSig);
	useEffect(() => {
		if (prevValuesSigRef.current !== valuesSig) {
			prevValuesSigRef.current = valuesSig;
			setCaptchaResult(null);
			setCaptchaResetCounter((n) => n + 1);
		}
	}, [valuesSig]);

	const { provider } = form.values;
	const canSaving = provider === 'none' || Boolean(captchaResult);

	const savedProvider = form.saved.provider;
	const folderSuffix = savedProvider === 'hcaptcha'
		? 'hCaptcha'
		: savedProvider === 'mcaptcha'
			? 'mCaptcha'
			: savedProvider === 'recaptcha'
				? 'reCAPTCHA'
				: savedProvider === 'turnstile'
					? 'Turnstile'
					: savedProvider === 'testcaptcha'
						? pakkiI18n.ts._pakki.adminTestCaptcha
						: `${pakkiI18n.ts.none} (${pakkiI18n.ts.notRecommended})`;

	return h(PakkiFolder, {
		icon: h('i', { className: 'ti ti-shield', 'aria-hidden': true }),
		label: pakkiI18n.ts.botProtection,
		suffix: folderSuffix,
		footer: form.hasModified ? h(AdminFormFooter, { form, canSaving }) : undefined,
	},
	h('div', { className: '_gaps_m', 'data-pakki-bot-protection': 'true' },
		h(PakkiRadios<CaptchaProvider>, {
			value: provider,
			options: [
				{ value: 'none', label: `${pakkiI18n.ts.none} (${pakkiI18n.ts.notRecommended})` },
				{ value: 'hcaptcha', label: 'hCaptcha' },
				{ value: 'mcaptcha', label: 'mCaptcha' },
				{ value: 'recaptcha', label: 'reCAPTCHA' },
				{ value: 'turnstile', label: 'Turnstile' },
				{ value: 'testcaptcha', label: pakkiI18n.ts._pakki.adminTestCaptcha },
			],
			onChange: (next) => form.setField('provider', next),
		}),
		provider === 'hcaptcha' && [
			h(PakkiInput, {
				key: 'hc-site',
				debounce: true,
				value: form.values.hcaptchaSiteKey,
				prefix: h('i', { className: 'ti ti-key', 'aria-hidden': true }),
				label: pakkiI18n.ts.hcaptchaSiteKey,
				onChange: (next) => form.setField('hcaptchaSiteKey', String(next ?? '')),
			}),
			h(PakkiInput, {
				key: 'hc-secret',
				debounce: true,
				value: form.values.hcaptchaSecretKey,
				prefix: h('i', { className: 'ti ti-key', 'aria-hidden': true }),
				label: pakkiI18n.ts.hcaptchaSecretKey,
				onChange: (next) => form.setField('hcaptchaSecretKey', String(next ?? '')),
			}),
			form.values.hcaptchaSiteKey && h(PakkiFormSlot, {
				key: 'hc-verify',
				label: pakkiI18n.ts._captcha.verify,
			},
			h(PakkiCaptcha, {
				key: `hcaptcha:${form.values.hcaptchaSiteKey}:${captchaResetCounter}`,
				provider: 'hcaptcha',
				sitekey: form.values.hcaptchaSiteKey,
				value: captchaResult,
				resetKey: captchaResetCounter,
				onChange: setCaptchaResult,
			}),
			),
			h(PakkiInfo, { key: 'hc-info' },
				h('div', { className: styles.captchaInfoMsg },
					h('div', null, pakkiI18n.ts._captcha.testSiteKeyMessage),
					h('div', null,
						h('span', null, 'ref: '),
						h('a', {
							href: 'https://docs.hcaptcha.com/#integration-testing-test-keys',
							target: '_blank',
							rel: 'noopener noreferrer',
							className: '_link',
						}, 'hCaptcha Developer Guide'),
					),
				),
			),
		],
		provider === 'mcaptcha' && [
			h(PakkiInput, {
				key: 'mc-site',
				debounce: true,
				value: form.values.mcaptchaSiteKey,
				prefix: h('i', { className: 'ti ti-key', 'aria-hidden': true }),
				label: pakkiI18n.ts.mcaptchaSiteKey,
				onChange: (next) => form.setField('mcaptchaSiteKey', String(next ?? '')),
			}),
			h(PakkiInput, {
				key: 'mc-secret',
				debounce: true,
				value: form.values.mcaptchaSecretKey,
				prefix: h('i', { className: 'ti ti-key', 'aria-hidden': true }),
				label: pakkiI18n.ts.mcaptchaSecretKey,
				onChange: (next) => form.setField('mcaptchaSecretKey', String(next ?? '')),
			}),
			h(PakkiInput, {
				key: 'mc-url',
				debounce: true,
				value: form.values.mcaptchaInstanceUrl,
				prefix: h('i', { className: 'ti ti-link', 'aria-hidden': true }),
				label: pakkiI18n.ts.mcaptchaInstanceUrl,
				onChange: (next) => form.setField('mcaptchaInstanceUrl', String(next ?? '')),
			}),
			form.values.mcaptchaSiteKey && form.values.mcaptchaInstanceUrl && h(PakkiFormSlot, {
				key: 'mc-verify',
				label: pakkiI18n.ts._captcha.verify,
			},
			h(PakkiCaptcha, {
				key: `mcaptcha:${form.values.mcaptchaSiteKey}:${form.values.mcaptchaInstanceUrl}:${captchaResetCounter}`,
				provider: 'mcaptcha',
				sitekey: form.values.mcaptchaSiteKey,
				instanceUrl: form.values.mcaptchaInstanceUrl,
				value: captchaResult,
				resetKey: captchaResetCounter,
				onChange: setCaptchaResult,
			}),
			),
		],
		provider === 'recaptcha' && [
			h(PakkiInput, {
				key: 'rc-site',
				debounce: true,
				value: form.values.recaptchaSiteKey,
				prefix: h('i', { className: 'ti ti-key', 'aria-hidden': true }),
				label: pakkiI18n.ts.recaptchaSiteKey,
				onChange: (next) => form.setField('recaptchaSiteKey', String(next ?? '')),
			}),
			h(PakkiInput, {
				key: 'rc-secret',
				debounce: true,
				value: form.values.recaptchaSecretKey,
				prefix: h('i', { className: 'ti ti-key', 'aria-hidden': true }),
				label: pakkiI18n.ts.recaptchaSecretKey,
				onChange: (next) => form.setField('recaptchaSecretKey', String(next ?? '')),
			}),
			form.values.recaptchaSiteKey && h(PakkiFormSlot, {
				key: 'rc-verify',
				label: pakkiI18n.ts._captcha.verify,
			},
			h(PakkiCaptcha, {
				key: `recaptcha:${form.values.recaptchaSiteKey}:${captchaResetCounter}`,
				provider: 'recaptcha',
				sitekey: form.values.recaptchaSiteKey,
				value: captchaResult,
				resetKey: captchaResetCounter,
				onChange: setCaptchaResult,
			}),
			),
			h(PakkiInfo, { key: 'rc-info' },
				h('div', { className: styles.captchaInfoMsg },
					h('div', null, pakkiI18n.ts._captcha.testSiteKeyMessage),
					h('div', null,
						h('span', null, 'ref: '),
						h('a', {
							href: 'https://developers.google.com/recaptcha/docs/faq?hl=ja#id-like-to-run-automated-tests-with-recaptcha.-what-should-i-do',
							target: '_blank',
							rel: 'noopener noreferrer',
							className: '_link',
						}, 'reCAPTCHA FAQ'),
					),
				),
			),
		],
		provider === 'turnstile' && [
			h(PakkiInput, {
				key: 'ts-site',
				debounce: true,
				value: form.values.turnstileSiteKey,
				prefix: h('i', { className: 'ti ti-key', 'aria-hidden': true }),
				label: pakkiI18n.ts.turnstileSiteKey,
				onChange: (next) => form.setField('turnstileSiteKey', String(next ?? '')),
			}),
			h(PakkiInput, {
				key: 'ts-secret',
				debounce: true,
				value: form.values.turnstileSecretKey,
				prefix: h('i', { className: 'ti ti-key', 'aria-hidden': true }),
				label: pakkiI18n.ts.turnstileSecretKey,
				onChange: (next) => form.setField('turnstileSecretKey', String(next ?? '')),
			}),
			form.values.turnstileSiteKey && h(PakkiFormSlot, {
				key: 'ts-verify',
				label: pakkiI18n.ts._captcha.verify,
			},
			h(PakkiCaptcha, {
				key: `turnstile:${form.values.turnstileSiteKey}:${captchaResetCounter}`,
				provider: 'turnstile',
				sitekey: form.values.turnstileSiteKey,
				value: captchaResult,
				resetKey: captchaResetCounter,
				onChange: setCaptchaResult,
			}),
			),
			h(PakkiInfo, { key: 'ts-info' },
				h('div', { className: styles.captchaInfoMsg },
					h('div', null, pakkiI18n.ts._captcha.testSiteKeyMessage),
					h('div', null,
						h('span', null, 'ref: '),
						h('a', {
							href: 'https://developers.cloudflare.com/turnstile/troubleshooting/testing/',
							target: '_blank',
							rel: 'noopener noreferrer',
							className: '_link',
						}, pakkiI18n.ts._pakki.adminCloudflareDocs),
					),
				),
			),
		],
		provider === 'testcaptcha' && [
			h(PakkiInfo, { key: 'test-warn', warn: true },
				renderInlineStrongAndBreaks(pakkiI18n.ts.testCaptchaWarning),
			),
			h(PakkiFormSlot, {
				key: 'test-verify',
				label: pakkiI18n.ts._captcha.verify,
			},
			h(PakkiCaptcha, {
				key: `testcaptcha:${captchaResetCounter}`,
				provider: 'testcaptcha',
				sitekey: null,
				value: captchaResult,
				resetKey: captchaResetCounter,
				onChange: setCaptchaResult,
			}),
			),
		],
	),
	);
}

export function PakkiBotProtectionSection() {
	const [current, setCurrent] = useState<Misskey.entities.AdminCaptchaCurrentResponse | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<Error | null>(null);
	const [reloadSeq, setReloadSeq] = useState(0);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		setError(null);
		void pakkiApi<Misskey.entities.AdminCaptchaCurrentResponse>('admin/captcha/current', {})
			.then((res) => {
				if (cancelled) return;
				setCurrent(res);
				setLoading(false);
			})
			.catch((err) => {
				if (cancelled) return;
				setError(err instanceof Error ? err : new Error(extractAdminApiErrorMessage(err)));
				setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [reloadSeq]);

	return h(PakkiSearchMarker, {
		markerId: 'botProtection',
		keywords: ['bot', 'protection', 'captcha', 'hcaptcha', 'mcaptcha', 'recaptcha', 'turnstile'],
	},
	loading
		? h(PakkiLoading)
		: error || !current
			? h(PakkiResult, { type: 'error', text: error?.message },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					onClick: () => setReloadSeq((n) => n + 1),
				}, pakkiI18n.ts.retry),
			)
			: h(BotProtectionForm, { key: reloadSeq, current }),
	);
}
