/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type * as Misskey from 'misskey-js';
import { host as configHost } from '@@/js/config.js';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { useOptionalPakkiSettingsBridge } from '../../core/settings-context.js';
import { PakkiMfm } from '../../mfm/PakkiMfm.js';
import { pakkiAlert, pakkiInputText } from '../../overlays/PakkiOverlayHost.js';
import { Fragment, cx, h } from '../../shell/h.js';
import { PakkiAvatar } from '../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiInfo } from '../../ui/PakkiInfo.js';
import { PakkiInput } from '../../ui/PakkiInput.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { query } from '../shared/route-url.js';
import { usePakkiInstanceMeta } from '../shared/use-pakki-instance-meta.js';
import {
	buildCaptchaRequestFields,
	createEmptyCaptchaTokens,
	extractApiErrorId,
	extractDomainHost,
	hasMissingRequiredCaptcha,
	resolveAuthCaptchaConfig,
	resolveDisplayUnicodeHost,
} from './auth-helpers.js';
import { PakkiCaptchaStack } from './PakkiCaptcha.js';
import { PakkiForgotPasswordModal } from './PakkiForgotPasswordForm.js';
import styles from './pakki-auth.module.scss';

export type PakkiOpenOnRemoteOptions =
	| { type: 'web'; path: string }
	| { type: 'lookup'; url: string }
	| { type: 'share'; params: Record<string, string> };

export type PakkiSigninFormProps = {
	autoSet?: boolean;
	message?: string;
	openOnRemote?: PakkiOpenOnRemoteOptions;
	initialUsername?: string;
	showSignupLink?: boolean;
	onLogin?: (res: Misskey.entities.SigninFlowResponse & { finished: true }) => void | Promise<void>;
	onSignupClick?: () => void;
	className?: string;
};

type SigninStep = 'input' | 'password' | 'totp' | 'passkey';

const SIGNIN_ERROR_KEY_BY_ID: Record<string, string> = {
	'6cc579cc-885d-43d8-95c2-b8c7fc963280': 'noSuchUser',
	'932c904e-9460-45b7-9ce6-7ed33be7eb2c': 'incorrectPassword',
	'5d1c0b3e-8f2a-4c6d-9e7b-3a4f1b2c8d90': 'registerHasNotBeenApprovedYet',
	'22d05606-fbcf-421a-a2db-b32610dcfd1b': 'rateLimitExceeded',
	'cdf1235b-ac71-46d4-a3a6-84ccce48df6f': 'incorrectTotp',
	'36b96a7d-b547-412d-aeed-2d611cdc8cdc': 'unknownWebAuthnKey',
	'93b86c4b-72f9-40eb-9815-798928603d1e': 'passkeyVerificationFailed',
	'b18c89a7-5b5e-4cec-bb5b-0419f332d430': 'passkeyVerificationFailed',
	'2d84773e-f7b7-4d0b-8f72-bb69b584c912': 'passkeyVerificationSucceededButPasswordlessLoginDisabled',
};

const SUSPENDED_ERROR_ID = 'e03a5f46-d309-4865-9b69-56282d94e1eb';

const WELCOME_NAME_TOKEN = '__PAKKI_WELCOME_NAME__';

function renderWelcomeBackMessage(nameNode: ReactNode): ReactNode {
	const rendered = pakkiI18n.tsx.welcomeBackWithName({ name: WELCOME_NAME_TOKEN });
	const idx = rendered.indexOf(WELCOME_NAME_TOKEN);
	if (idx < 0) return h(Fragment, null, rendered, ' ', nameNode);
	return h(Fragment, null, rendered.slice(0, idx), nameNode, rendered.slice(idx + WELCOME_NAME_TOKEN.length));
}

function openRemoteUrl(options: PakkiOpenOnRemoteOptions, targetHost?: string): void {
	if (options.type === 'share') {
		const params = query(options.params);
		const url = targetHost
			? `https://${targetHost}/share?${params}`
			: `https://misskey-hub.net/share/?${params}`;
		window.open(url, '_blank', 'noopener');
		return;
	}
	const path = options.type === 'lookup'
		? `/authorize-follow?acct=${encodeURIComponent(options.url)}`
		: options.path;
	const url = targetHost
		? `https://${targetHost}${path}`
		: `https://misskey-hub.net/mi-web/?path=${encodeURIComponent(path)}`;
	window.open(url, '_blank', 'noopener');
}

function PakkiPasskeyStep({
	credentialRequest,
	passwordless,
	authenticate,
	onDone,
	onUseTotp,
}: {
	credentialRequest: unknown;
	passwordless: boolean;
	authenticate: (optionsJSON: unknown) => Promise<unknown>;
	onDone: (credential: unknown) => void;
	onUseTotp: () => void;
}) {
	const [querying, setQuerying] = useState(true);
	const onDoneRef = useRef(onDone);
	onDoneRef.current = onDone;
	const authenticateRef = useRef(authenticate);
	authenticateRef.current = authenticate;

	const runAuth = useCallback(async () => {
		setQuerying(true);
		try {
			const credential = await authenticateRef.current(credentialRequest);
			onDoneRef.current(credential);
		} catch {
		} finally {
			setQuerying(false);
		}
	}, [credentialRequest]);

	useEffect(() => {
		void runAuth();
	}, [runAuth]);

	return h('div', { className: styles.signinStep, 'data-testid': 'signin-page-passkey' },
		h('div', { className: styles.stepAvatarBadge }, h('i', { className: 'ti ti-fingerprint', 'aria-hidden': true })),
		h('div', { className: styles.stepTitle }, pakkiI18n.ts.useSecurityKey),
		h('div', { className: styles.centerRow },
			h(PakkiButton, {
				primary: true,
				large: true,
				rounded: true,
				disabled: querying,
				dataTestId: 'signin-passkey-retry',
				onClick: () => {
					void runAuth();
				},
			}, pakkiI18n.ts.retry),
			!passwordless && h(PakkiButton, {
				transparent: true,
				rounded: true,
				disabled: querying,
				dataTestId: 'signin-passkey-use-totp',
				onClick: onUseTotp,
			}, pakkiI18n.ts.useTotp),
		),
	);
}

export function PakkiSigninForm({
	autoSet = false,
	message = '',
	openOnRemote,
	initialUsername = '',
	showSignupLink = false,
	onLogin,
	onSignupClick,
	className,
}: PakkiSigninFormProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const settings = useOptionalPakkiSettingsBridge();
	const { meta } = usePakkiInstanceMeta();

	const [step, setStep] = useState<SigninStep>('input');
	const [waiting, setWaiting] = useState(false);
	const [username, setUsername] = useState(initialUsername);
	const [submittedUsername, setSubmittedUsername] = useState(initialUsername);
	const [userInfo, setUserInfo] = useState<Misskey.entities.UserDetailed | null>(null);
	const [password, setPassword] = useState('');
	const [totpToken, setTotpToken] = useState('');
	const [isBackupCode, setIsBackupCode] = useState(false);
	const [needCaptcha, setNeedCaptcha] = useState(false);
	const [captchaTokens, setCaptchaTokens] = useState(createEmptyCaptchaTokens);
	const [captchaResetKey, setCaptchaResetKey] = useState(0);
	const [credentialRequest, setCredentialRequest] = useState<unknown>(null);
	const [passkeyContext, setPasskeyContext] = useState('');
	const [doingPasskeyFromInput, setDoingPasskeyFromInput] = useState(false);
	const [forgotPasswordOpen, setForgotPasswordOpen] = useState(false);

	const doingPasskeyFromInputRef = useRef(doingPasskeyFromInput);
	doingPasskeyFromInputRef.current = doingPasskeyFromInput;

	const unicodeHost = useMemo(
		() => resolveDisplayUnicodeHost(snapshot?.localHost ?? configHost, bridge),
		[bridge, snapshot?.localHost],
	);
	const captchaConfig = useMemo(
		() => resolveAuthCaptchaConfig(snapshot, meta as Partial<Misskey.entities.MetaDetailed> | null),
		[meta, snapshot],
	);

	const handleLoginSucceeded = useCallback(async (res: Misskey.entities.SigninFlowResponse & { finished: true }) => {
		await onLogin?.(res);
		if (autoSet) {
			await bridge?.actions.loginWithToken?.(res.i);
		}
	}, [autoSet, bridge, onLogin]);

	const handleSigninError = useCallback((err?: unknown) => {
		const id = extractApiErrorId(err);
		if (id === SUSPENDED_ERROR_ID) {
			if (bridge?.actions.showSuspendedDialog) {
				void bridge.actions.showSuspendedDialog();
			} else {
				void pakkiAlert({
					type: 'error',
					title: pakkiI18n.ts.yourAccountSuspendedTitle,
					text: pakkiI18n.ts.yourAccountSuspendedDescription,
				});
			}
		} else {
			const msgKey = id ? SIGNIN_ERROR_KEY_BY_ID[id] : undefined;
			const tsDict = pakkiI18n.ts as unknown as Record<string, string>;
			const text = msgKey
				? (tsDict[msgKey] ?? msgKey)
				: (err != null ? JSON.stringify(err) : pakkiI18n.ts.signinFailed);
			void pakkiAlert({
				type: 'error',
				title: pakkiI18n.ts.loginFailed,
				text,
			});
		}

		if (doingPasskeyFromInputRef.current) {
			setDoingPasskeyFromInput(false);
			setStep('input');
			setPassword('');
		}
		setCaptchaTokens(createEmptyCaptchaTokens());
		setCaptchaResetKey((k) => k + 1);
		setWaiting(false);
	}, [bridge]);

	const tryLogin = useCallback(async (req: Partial<Misskey.entities.SigninFlowRequest>) => {
		const targetUsername = req.username ?? userInfo?.username ?? submittedUsername;
		const payload: Record<string, unknown> = {
			username: targetUsername,
			...req,
		};

		try {
			const res = await pakkiApi<Misskey.entities.SigninFlowResponse>('signin-flow', payload);
			if (res.finished) {
				await handleLoginSucceeded(res);
				setWaiting(false);
				return;
			}
			switch (res.next) {
				case 'captcha':
					setNeedCaptcha(true);
					setStep('password');
					break;
				case 'password':
					setNeedCaptcha(false);
					setStep('password');
					break;
				case 'totp':
					setStep('totp');
					break;
				case 'passkey': {
					const webauthn = settings?.webauthn;
					if (webauthn?.isSupported() && webauthn.startAuthentication) {
						setCredentialRequest(res.authRequest);
						setStep('passkey');
					} else {
						setStep('totp');
					}
					break;
				}
			}
			if (doingPasskeyFromInputRef.current) {
				setDoingPasskeyFromInput(false);
				setStep('input');
				setPassword('');
			}
			setCaptchaTokens(createEmptyCaptchaTokens());
			setCaptchaResetKey((k) => k + 1);
			setWaiting(false);
		} catch (err) {
			handleSigninError(err);
		}
	}, [handleLoginSucceeded, handleSigninError, settings, submittedUsername, userInfo?.username]);

	const handleUsernameSubmit = useCallback(async (ev: FormEvent<HTMLFormElement>) => {
		ev.preventDefault();
		const trimmed = username.trim();
		if (!trimmed || waiting) return;
		setWaiting(true);
		setSubmittedUsername(trimmed);
		const fetched = await pakkiApi<Misskey.entities.UserDetailed>('users/show', {
			username: trimmed,
		}).catch(() => null);
		setUserInfo(fetched);
		await tryLogin({ username: trimmed });
	}, [tryLogin, username, waiting]);

	const handlePasswordSubmit = useCallback(async (ev: FormEvent<HTMLFormElement>) => {
		ev.preventDefault();
		if (waiting) return;
		setWaiting(true);
		const targetUser = userInfo?.username ?? submittedUsername;
		if (!targetUser) {
			await pakkiAlert({
				type: 'error',
				title: pakkiI18n.ts.noSuchUser,
				text: pakkiI18n.ts.signinFailed,
			});
			setWaiting(false);
			return;
		}
		await tryLogin({
			username: targetUser,
			password,
			...buildCaptchaRequestFields(captchaTokens),
		});
	}, [captchaTokens, password, submittedUsername, tryLogin, userInfo?.username, waiting]);

	const handleTotpSubmit = useCallback(async (ev: FormEvent<HTMLFormElement>) => {
		ev.preventDefault();
		if (waiting) return;
		setWaiting(true);
		const targetUser = userInfo?.username ?? submittedUsername;
		await tryLogin({
			username: targetUser,
			password,
			token: totpToken.trim(),
		});
	}, [password, submittedUsername, totpToken, tryLogin, userInfo?.username, waiting]);

	const handlePasskeyStart = useCallback(async () => {
		const webauthn = settings?.webauthn;
		if (!webauthn?.isSupported() || !webauthn.startAuthentication) {
			void pakkiAlert({
				type: 'error',
				title: pakkiI18n.ts.loginFailed,
				text: pakkiI18n.ts.passkeyVerificationFailed,
			});
			return;
		}
		setDoingPasskeyFromInput(true);
		setWaiting(true);
		try {
			const res = await pakkiApi<Misskey.entities.SigninWithPasskeyInitResponse>('signin-with-passkey', {});
			setPasskeyContext(res.context ?? '');
			setCredentialRequest(res.option);
			setStep('passkey');
			setWaiting(false);
		} catch (err) {
			handleSigninError(err);
		}
	}, [handleSigninError, settings]);

	const handlePasskeyDone = useCallback(async (credential: unknown) => {
		setWaiting(true);
		if (doingPasskeyFromInputRef.current) {
			try {
				const res = await pakkiApi<Misskey.entities.SigninWithPasskeyResponse>('signin-with-passkey', {
					credential,
					context: passkeyContext,
				});
				if (!res?.signinResponse) {
					handleSigninError();
					return;
				}
				await handleLoginSucceeded(res.signinResponse);
				setWaiting(false);
			} catch (err) {
				handleSigninError(err);
			}
			return;
		}
		const targetUser = userInfo?.username ?? submittedUsername;
		await tryLogin({
			username: targetUser,
			password,
			credential: credential as Misskey.entities.SigninFlowRequest['credential'],
		});
	}, [handleLoginSucceeded, handleSigninError, passkeyContext, password, submittedUsername, tryLogin, userInfo?.username]);

	const handleSpecifyRemoteHost = useCallback(async () => {
		if (!openOnRemote) return;
		const { canceled, result } = await pakkiInputText({
			title: pakkiI18n.ts.inputHostName,
			placeholder: 'misskey.example.com',
		});
		if (canceled) return;
		const targetHost = extractDomainHost(result ?? '');
		if (!targetHost) {
			void pakkiAlert({
				type: 'error',
				title: pakkiI18n.ts.invalidValue,
				text: pakkiI18n.ts.tryAgain,
			});
			return;
		}
		openRemoteUrl(openOnRemote, targetHost);
	}, [openOnRemote]);

	const captchaBlocked = needCaptcha && hasMissingRequiredCaptcha(captchaConfig, captchaTokens);
	const activeUserForHeader = userInfo ?? {
		username: submittedUsername,
		name: submittedUsername,
		host: null,
		avatarUrl: null,
	};

	return h('div', {
		className: cx(styles.signinRoot, className),
		'data-pakki-signin': step,
	},
	step === 'input' && h('div', { className: styles.signinStep, 'data-testid': 'signin-page-input' },
		h('div', { className: styles.stepAvatarBadge }, h('i', { className: 'ti ti-user', 'aria-hidden': true })),
		message && h(PakkiInfo, null, message),
		openOnRemote && h('div', { className: styles.formStack },
			h('div', { className: styles.centerRow },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					onClick: () => openRemoteUrl(openOnRemote),
				}, pakkiI18n.ts.continueOnRemote, ' ', h('i', { className: 'ti ti-external-link', 'aria-hidden': true })),
			),
			h('button', {
				type: 'button',
				className: cx('_button', styles.remoteTriggerBtn),
				onClick: () => {
					void handleSpecifyRemoteHost();
				},
			}, pakkiI18n.ts.specifyServerHost),
			h('div', { className: styles.orDivider }, pakkiI18n.ts.or),
		),
		h('form', { className: styles.formStack, onSubmit: handleUsernameSubmit },
			h(PakkiInput, {
				value: username,
				onChange: (next) => setUsername(String(next ?? '')),
				placeholder: pakkiI18n.ts.username,
				type: 'text',
				pattern: '^[a-zA-Z0-9_]+$',
				spellcheck: false,
				autocomplete: 'username webauthn',
				autofocus: true,
				required: true,
				prefix: '@',
				suffix: unicodeHost ? `@${unicodeHost}` : undefined,
				name: 'username',
				ariaLabel: pakkiI18n.ts.username,
			}),
			h('div', { className: styles.centerRow },
				h(PakkiButton, {
					type: 'submit',
					large: true,
					primary: true,
					rounded: true,
					dataTestId: 'signin-page-input-continue',
				}, pakkiI18n.ts.continue, ' ', h('i', { className: 'ti ti-arrow-right', 'aria-hidden': true })),
			),
		),
		h('div', { className: styles.orDivider }, pakkiI18n.ts.or),
		h('div', { className: styles.centerRow },
			h(PakkiButton, {
				large: true,
				rounded: true,
				primary: true,
				gradate: true,
				dataTestId: 'signin-passkey-button',
				onClick: () => {
					void handlePasskeyStart();
				},
			}, h('i', { className: 'ti ti-device-usb', 'aria-hidden': true }), ' ', pakkiI18n.ts.signinWithPasskey),
		),
		showSignupLink && !initialUsername && h('div', { className: styles.centerRow },
			h('span', { className: styles.mutedText }, pakkiI18n.ts._signup.noAccountYet),
			h('button', {
				type: 'button',
				className: '_textButton',
				onClick: () => onSignupClick?.(),
			}, pakkiI18n.ts.createAccount),
		),
	),
	step === 'password' && h('div', { className: styles.signinStep, 'data-testid': 'signin-page-password' },
		h(PakkiAvatar, {
			user: activeUserForHeader,
			className: styles.stepUserAvatar,
		}),
		h('div', { className: styles.stepTitle },
			renderWelcomeBackMessage(
				h(PakkiMfm, {
					text: userInfo?.name ?? userInfo?.username ?? submittedUsername,
					author: userInfo ?? undefined,
					plain: true,
				}),
			),
		),
		h('form', { className: styles.formStack, onSubmit: handlePasswordSubmit },
			h('input', {
				type: 'hidden',
				name: 'username',
				autoComplete: 'username',
				value: userInfo?.username ?? submittedUsername,
			}),
			h(PakkiInput, {
				value: password,
				onChange: (next) => setPassword(String(next ?? '')),
				placeholder: pakkiI18n.ts.password,
				type: 'password',
				autocomplete: 'current-password webauthn',
				withPasswordToggle: true,
				required: true,
				autofocus: true,
				prefix: h('i', { className: 'ti ti-lock', 'aria-hidden': true }),
				caption: h('button', {
					type: 'button',
					className: '_textButton',
					'data-testid': 'signin-forgot-password',
					onClick: () => setForgotPasswordOpen(true),
				}, pakkiI18n.ts.forgotPassword),
				ariaLabel: pakkiI18n.ts.password,
			}),
			needCaptcha && h(PakkiCaptchaStack, {
				config: captchaConfig,
				tokens: captchaTokens,
				resetKey: captchaResetKey,
				onChange: setCaptchaTokens,
			}),
			h('div', { className: styles.centerRow },
				h(PakkiButton, {
					type: 'submit',
					large: true,
					primary: true,
					rounded: true,
					disabled: captchaBlocked,
					dataTestId: 'signin-page-password-continue',
				}, pakkiI18n.ts.continue, ' ', h('i', { className: 'ti ti-arrow-right', 'aria-hidden': true })),
			),
		),
	),
	step === 'totp' && h('div', { className: styles.signinStep, 'data-testid': 'signin-page-totp' },
		h('div', { className: styles.stepAvatarBadge }, h('i', { className: 'ti ti-key', 'aria-hidden': true })),
		h('div', { className: styles.stepTitle }, pakkiI18n.ts['2fa']),
		h('form', { className: styles.formStack, onSubmit: handleTotpSubmit },
			h(PakkiInput, {
				value: totpToken,
				onChange: (next) => setTotpToken(String(next ?? '')),
				type: 'text',
				pattern: isBackupCode ? '^[A-Z0-9]{32}$' : '^[0-9]{6}$',
				autocomplete: 'one-time-code',
				required: true,
				autofocus: true,
				spellcheck: false,
				inputmode: isBackupCode ? undefined : 'numeric',
				label: `${pakkiI18n.ts.token} (${pakkiI18n.ts['2fa']})`,
				prefix: h('i', { className: isBackupCode ? 'ti ti-key' : 'ti ti-123', 'aria-hidden': true }),
				caption: h('button', {
					type: 'button',
					className: '_textButton',
					'data-testid': 'signin-totp-toggle-backup',
					onClick: () => setIsBackupCode((prev) => !prev),
				}, isBackupCode ? pakkiI18n.ts.useTotp : pakkiI18n.ts.useBackupCode),
			}),
			h('div', { className: styles.centerRow },
				h(PakkiButton, {
					type: 'submit',
					large: true,
					primary: true,
					rounded: true,
					dataTestId: 'signin-page-totp-continue',
				}, pakkiI18n.ts.continue, ' ', h('i', { className: 'ti ti-arrow-right', 'aria-hidden': true })),
			),
		),
	),
	step === 'passkey' && h(PakkiPasskeyStep, {
		credentialRequest,
		passwordless: doingPasskeyFromInput,
		authenticate: (opts) => settings?.webauthn.startAuthentication
			? settings.webauthn.startAuthentication(opts)
			: Promise.reject(new Error('WebAuthn unavailable')),
		onDone: (cred) => {
			void handlePasskeyDone(cred);
		},
		onUseTotp: () => setStep('totp'),
	}),
	waiting && h('div', { className: styles.waitingOverlay, 'data-testid': 'signin-waiting' },
		h(PakkiLoading),
	),
	forgotPasswordOpen && h(PakkiForgotPasswordModal, {
		onClose: () => setForgotPasswordOpen(false),
	}),
	);
}
