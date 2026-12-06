/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { host as configHost } from '@@/js/config.js';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { pakkiAlert } from '../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiFolder } from '../../ui/PakkiFolder.js';
import { PakkiInfo } from '../../ui/PakkiInfo.js';
import { PakkiInput } from '../../ui/PakkiInput.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiSwitch } from '../../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../../ui/PakkiTextarea.js';
import { usePakkiInstanceMeta } from '../shared/use-pakki-instance-meta.js';
import {
	buildCaptchaRequestFields,
	createEmptyCaptchaTokens,
	extractApiErrorCode,
	getFirstSignupMissingReason,
	getPasswordRetypeState,
	getPasswordStrength,
	renderSafeInlineHtml,
	resolveAuthCaptchaConfig,
	resolveDisplayUnicodeHost,
	resolveSignupErrorText,
} from './auth-helpers.js';
import { PakkiCaptchaStack } from './PakkiCaptcha.js';
import styles from './pakki-auth.module.scss';
import type * as Misskey from 'misskey-js';
import type { FormEvent } from 'react';

export type PakkiSignupFlowProps = {
	autoSet?: boolean;
	redirectAfterLogin?: string;
	initialInvitationCode?: string;
	onCancelRules?: () => void;
	onSignup?: (res: Misskey.entities.SignupResponse) => void | Promise<void>;
	onEmailPending?: () => void;
	onApprovalPending?: () => void;
};

type UsernameAvailabilityState =
	| null
	| 'wait'
	| 'ok'
	| 'unavailable'
	| 'error'
	| 'invalid-format'
	| 'min-range'
	| 'max-range';

type EmailAvailabilityState =
	| null
	| 'wait'
	| 'ok'
	| 'unavailable:used'
	| 'unavailable:format'
	| 'unavailable:disposable'
	| 'unavailable:banned'
	| 'unavailable:mx'
	| 'unavailable:smtp'
	| 'unavailable'
	| 'error';

const EMAIL_UNAVAILABLE_REASON_SET = new Set(['used', 'format', 'disposable', 'banned', 'mx', 'smtp']);

export function PakkiSignupFlow({
	autoSet = true,
	redirectAfterLogin = '/',
	initialInvitationCode = '',
	onCancelRules,
	onSignup,
	onEmailPending,
	onApprovalPending,
}: PakkiSignupFlowProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const { meta } = usePakkiInstanceMeta();
	const metaDetailed = meta as Partial<Misskey.entities.MetaDetailed> | null;

	const disableRegistration = (snapshot?.allowSignup === false) || Boolean(metaDetailed?.disableRegistration);
	const approvalRequiredForSignup = metaDetailed?.approvalRequiredForSignup ?? snapshot?.approvalRequiredForSignup ?? false;
	const emailRequiredForSignup = metaDetailed?.emailRequiredForSignup ?? snapshot?.emailRequiredForSignup ?? false;
	const enableEmail = metaDetailed?.enableEmail ?? snapshot?.enableEmail ?? false;
	const federation = metaDetailed?.federation ?? snapshot?.federation ?? 'all';
	const serverRules = metaDetailed?.serverRules ?? snapshot?.serverRules ?? [];
	const tosUrl = metaDetailed?.tosUrl ?? snapshot?.tosUrl ?? null;
	const privacyPolicyUrl = metaDetailed?.privacyPolicyUrl ?? snapshot?.privacyPolicyUrl ?? null;

	const availableServerRules = serverRules.length > 0;
	const availableTos = tosUrl != null && tosUrl !== '';
	const availablePrivacyPolicy = privacyPolicyUrl != null && privacyPolicyUrl !== '';

	const [acceptedRules, setAcceptedRules] = useState(false);
	const [agreeServerRules, setAgreeServerRules] = useState(false);
	const [agreeTosAndPrivacyPolicy, setAgreeTosAndPrivacyPolicy] = useState(false);
	const [agreeOnboardingNote, setAgreeOnboardingNote] = useState(false);

	const [invitationCode, setInvitationCode] = useState(initialInvitationCode);
	const prevInitialInviteRef = useRef(initialInvitationCode);
	useEffect(() => {
		if (prevInitialInviteRef.current !== initialInvitationCode) {
			prevInitialInviteRef.current = initialInvitationCode;
			if (initialInvitationCode) {
				setInvitationCode(initialInvitationCode);
			}
		}
	}, [initialInvitationCode]);

	const [username, setUsername] = useState('');
	const [usernameState, setUsernameState] = useState<UsernameAvailabilityState>(null);
	const [email, setEmail] = useState('');
	const [emailState, setEmailState] = useState<EmailAvailabilityState>(null);
	const [password, setPassword] = useState('');
	const [retypedPassword, setRetypedPassword] = useState('');
	const [reason, setReason] = useState('');
	const [captchaTokens, setCaptchaTokens] = useState(createEmptyCaptchaTokens);
	const [captchaResetKey, setCaptchaResetKey] = useState(0);
	const [submitting, setSubmitting] = useState(false);

	const usernameTimerRef = useRef<number | null>(null);
	const usernameAbortRef = useRef<AbortController | null>(null);
	const emailTimerRef = useRef<number | null>(null);
	const emailAbortRef = useRef<AbortController | null>(null);

	useEffect(() => () => {
		if (usernameTimerRef.current != null) window.clearTimeout(usernameTimerRef.current);
		if (emailTimerRef.current != null) window.clearTimeout(emailTimerRef.current);
		usernameAbortRef.current?.abort();
		emailAbortRef.current?.abort();
	}, []);

	const unicodeHost = useMemo(
		() => resolveDisplayUnicodeHost(snapshot?.localHost ?? configHost, bridge),
		[bridge, snapshot?.localHost],
	);
	const captchaConfig = useMemo(
		() => resolveAuthCaptchaConfig(snapshot, metaDetailed),
		[metaDetailed, snapshot],
	);

	const showEmailInput = emailRequiredForSignup || (approvalRequiredForSignup && enableEmail);
	const passwordStrength = useMemo(() => getPasswordStrength(password), [password]);
	const passwordRetypeState = useMemo(() => getPasswordRetypeState(password, retypedPassword), [password, retypedPassword]);

	const allRulesAgreed = (!availableServerRules || agreeServerRules)
		&& ((!availableTos && !availablePrivacyPolicy) || agreeTosAndPrivacyPolicy)
		&& agreeOnboardingNote;

	const tosPrivacyLabel = availableTos && availablePrivacyPolicy
		? pakkiI18n.ts.tosAndPrivacyPolicy
		: availableTos
			? pakkiI18n.ts.termsOfService
			: pakkiI18n.ts.privacyPolicy;

	const missingReasonKey = useMemo(() => getFirstSignupMissingReason({
		disableRegistration,
		invitationCode,
		usernameState,
		showEmailInput,
		emailRequiredForSignup,
		email,
		emailState,
		password,
		retypedPassword,
		approvalRequiredForSignup,
		reason,
		captchaConfig,
		captchaTokens,
	}), [
		approvalRequiredForSignup,
		captchaConfig,
		captchaTokens,
		disableRegistration,
		email,
		emailRequiredForSignup,
		emailState,
		invitationCode,
		password,
		reason,
		retypedPassword,
		showEmailInput,
		usernameState,
	]);

	const submitBlockReason = missingReasonKey ? pakkiI18n.ts._signup._missing[missingReasonKey] : null;
	const submitDisabled = submitting || missingReasonKey !== null;

	const handleUsernameChange = useCallback((next: string) => {
		setUsername(next);
		if (usernameTimerRef.current != null) {
			window.clearTimeout(usernameTimerRef.current);
			usernameTimerRef.current = null;
		}
		usernameAbortRef.current?.abort();
		usernameAbortRef.current = null;

		if (next === '') {
			setUsernameState(null);
			return;
		}
		if (!/^[a-zA-Z0-9_]+$/.test(next)) {
			setUsernameState('invalid-format');
			return;
		}
		if (next.length < 1) {
			setUsernameState('min-range');
			return;
		}
		if (next.length > 20) {
			setUsernameState('max-range');
			return;
		}

		setUsernameState('wait');
		usernameTimerRef.current = window.setTimeout(() => {
			usernameTimerRef.current = null;
			const controller = new AbortController();
			usernameAbortRef.current = controller;
			pakkiApi<{ available: boolean }>('username/available', { username: next }, controller.signal)
				.then((result) => {
					if (controller.signal.aborted) return;
					setUsernameState(result.available ? 'ok' : 'unavailable');
				})
				.catch((err) => {
					if (controller.signal.aborted) return;
					if (!(err instanceof Error && err.name === 'AbortError')) {
						setUsernameState('error');
					}
				});
		}, 250);
	}, []);

	const handleEmailChange = useCallback((next: string) => {
		setEmail(next);
		if (emailTimerRef.current != null) {
			window.clearTimeout(emailTimerRef.current);
			emailTimerRef.current = null;
		}
		emailAbortRef.current?.abort();
		emailAbortRef.current = null;

		if (next.trim() === '') {
			setEmailState(null);
			return;
		}

		setEmailState('wait');
		emailTimerRef.current = window.setTimeout(() => {
			emailTimerRef.current = null;
			const controller = new AbortController();
			emailAbortRef.current = controller;
			pakkiApi<{ available: boolean; reason?: string }>(
				'email-address/available',
				{ emailAddress: next },
				controller.signal,
			)
				.then((result) => {
					if (controller.signal.aborted) return;
					if (result.available) {
						setEmailState('ok');
					} else if (result.reason && EMAIL_UNAVAILABLE_REASON_SET.has(result.reason)) {
						setEmailState(`unavailable:${result.reason}` as EmailAvailabilityState);
					} else {
						setEmailState('unavailable');
					}
				})
				.catch((err) => {
					if (controller.signal.aborted) return;
					if (!(err instanceof Error && err.name === 'AbortError')) {
						setEmailState('error');
					}
				});
		}, 250);
	}, []);

	const handleSubmit = useCallback(async (ev: FormEvent<HTMLFormElement>) => {
		ev.preventDefault();
		if (submitDisabled || password === '' || password !== retypedPassword) return;
		setSubmitting(true);

		const trimmedEmail = email.trim();
		const payload: Record<string, unknown> = {
			username,
			password,
			...(trimmedEmail !== '' ? { emailAddress: trimmedEmail } : {}),
			invitationCode: invitationCode.trim(),
			reason,
			...buildCaptchaRequestFields(captchaTokens),
		};

		try {
			const res = await pakkiApi<Misskey.entities.SignupResponse | undefined>('signup', payload);
			if (approvalRequiredForSignup && !emailRequiredForSignup) {
				await pakkiAlert({
					type: 'success',
					title: pakkiI18n.ts._signup.almostThere,
					text: pakkiI18n.ts._signup.approvalPending,
				});
				onApprovalPending?.();
			} else if (res == null || emailRequiredForSignup) {
				await pakkiAlert({
					type: 'success',
					title: pakkiI18n.ts._signup.almostThere,
					text: pakkiI18n.tsx._signup.emailSent({ email: trimmedEmail }),
				});
				onEmailPending?.();
			} else {
				await onSignup?.(res);
				if (autoSet && res.token) {
					await bridge?.actions.loginWithToken?.(res.token, redirectAfterLogin);
				}
			}
		} catch (err) {
			setCaptchaTokens(createEmptyCaptchaTokens());
			setCaptchaResetKey((k) => k + 1);
			const code = extractApiErrorCode(err);
			await pakkiAlert({
				type: 'error',
				text: resolveSignupErrorText(code, pakkiI18n.ts._signup._errors, pakkiI18n.ts.somethingHappened),
			});
		} finally {
			setSubmitting(false);
		}
	}, [
		approvalRequiredForSignup,
		autoSet,
		bridge,
		captchaTokens,
		email,
		emailRequiredForSignup,
		invitationCode,
		onApprovalPending,
		onEmailPending,
		onSignup,
		password,
		reason,
		redirectAfterLogin,
		retypedPassword,
		submitDisabled,
		username,
	]);

	if (!acceptedRules) {
		return h('div', { 'data-pakki-signup-step': 'rules' },
			h('div', { className: styles.cardBanner },
				h('i', { className: 'ti ti-checklist', 'aria-hidden': true }),
				h('span', { className: styles.cardBannerTitle }, pakkiI18n.ts.signup),
			),
			h('div', { className: styles.cardBody },
				(disableRegistration || federation !== 'all') && h('div', { className: styles.formStack },
					disableRegistration && h(PakkiInfo, { warn: true }, pakkiI18n.ts.invitationRequiredToRegister),
					federation === 'specified' && h(PakkiInfo, { warn: true }, pakkiI18n.ts.federationSpecified),
					federation === 'none' && h(PakkiInfo, { warn: true }, pakkiI18n.ts.federationDisabled),
				),
				h('div', { className: styles.centerText },
					h('div', null, pakkiI18n.ts.pleaseConfirmBelowBeforeSignup),
					h('div', { style: { fontWeight: 700, marginTop: '6px' } }, pakkiI18n.ts.beSureToReadThisAsItIsImportant),
				),
				availableServerRules && h(PakkiFolder, {
					defaultOpen: true,
					label: pakkiI18n.ts.serverRules,
					suffix: agreeServerRules ? h('i', { className: cx('ti ti-check', styles.statusSuccess), 'aria-hidden': true }) : undefined,
				},
				h('ol', { className: styles.rulesList },
					serverRules.map((item, idx) => h('li', { key: idx, className: styles.ruleItem },
						h('div', { className: styles.ruleBody }, renderSafeInlineHtml(item)),
					)),
				),
				h(PakkiSwitch, {
					checked: agreeServerRules,
					onChange: setAgreeServerRules,
					label: pakkiI18n.ts.agree,
					className: undefined,
				}),
				),
				(availableTos || availablePrivacyPolicy) && h(PakkiFolder, {
					defaultOpen: true,
					label: tosPrivacyLabel,
					suffix: agreeTosAndPrivacyPolicy ? h('i', { className: cx('ti ti-check', styles.statusSuccess), 'aria-hidden': true }) : undefined,
				},
				h('div', { className: styles.formStack },
					availableTos && h('a', {
						href: tosUrl ?? undefined,
						className: '_link',
						target: '_blank',
						rel: 'noopener noreferrer',
					}, pakkiI18n.ts.termsOfService, ' ', h('i', { className: 'ti ti-external-link', 'aria-hidden': true })),
					availablePrivacyPolicy && h('a', {
						href: privacyPolicyUrl ?? undefined,
						className: '_link',
						target: '_blank',
						rel: 'noopener noreferrer',
					}, pakkiI18n.ts.privacyPolicy, ' ', h('i', { className: 'ti ti-external-link', 'aria-hidden': true })),
					h(PakkiSwitch, {
						checked: agreeTosAndPrivacyPolicy,
						onChange: setAgreeTosAndPrivacyPolicy,
						label: pakkiI18n.ts.agree,
					}),
				),
				),
				h(PakkiFolder, {
					defaultOpen: true,
					label: pakkiI18n.ts.basicNotesBeforeCreateAccount,
					suffix: agreeOnboardingNote ? h('i', { className: cx('ti ti-check', styles.statusSuccess), 'aria-hidden': true }) : undefined,
				},
				h('div', { className: styles.formStack },
					h('a', {
						href: 'https://misskey-hub.net/docs/for-users/onboarding/warning/',
						className: '_link',
						target: '_blank',
						rel: 'noopener noreferrer',
					}, pakkiI18n.ts.basicNotesBeforeCreateAccount, ' ', h('i', { className: 'ti ti-external-link', 'aria-hidden': true })),
					h('div', { 'data-testid': 'signup-rules-notes-agree' },
						h(PakkiSwitch, {
							checked: agreeOnboardingNote,
							onChange: setAgreeOnboardingNote,
							label: pakkiI18n.ts.agree,
						}),
					),
				),
				),
				!allRulesAgreed && h('div', { className: cx(styles.centerText, styles.mutedText) }, pakkiI18n.ts.pleaseAgreeAllToContinue),
				h('div', { className: styles.centerRow },
					onCancelRules && h(PakkiButton, {
						inline: true,
						rounded: true,
						onClick: onCancelRules,
					}, pakkiI18n.ts.cancel),
					h(PakkiButton, {
						inline: true,
						primary: true,
						rounded: true,
						gradate: true,
						disabled: !allRulesAgreed,
						dataTestId: 'signup-rules-continue',
						onClick: () => setAcceptedRules(true),
					}, pakkiI18n.ts.continue, ' ', h('i', { className: 'ti ti-arrow-right', 'aria-hidden': true })),
				),
			),
		);
	}

	const renderUsernameCaption = () => {
		let statusNode = null;
		if (usernameState === 'wait') {
			statusNode = h('span', { className: styles.statusWait }, h(PakkiLoading, { inline: true, em: true }), ' ', pakkiI18n.ts.checking);
		} else if (usernameState === 'ok') {
			statusNode = h('span', { className: styles.statusSuccess }, h('i', { className: 'ti ti-check ti-fw', 'aria-hidden': true }), ' ', pakkiI18n.ts.available);
		} else if (usernameState === 'unavailable') {
			statusNode = h('span', { className: styles.statusError }, h('i', { className: 'ti ti-alert-triangle ti-fw', 'aria-hidden': true }), ' ', pakkiI18n.ts.unavailable);
		} else if (usernameState === 'error') {
			statusNode = h('span', { className: styles.statusError }, h('i', { className: 'ti ti-alert-triangle ti-fw', 'aria-hidden': true }), ' ', pakkiI18n.ts.error);
		} else if (usernameState === 'invalid-format') {
			statusNode = h('span', { className: styles.statusError }, h('i', { className: 'ti ti-alert-triangle ti-fw', 'aria-hidden': true }), ' ', pakkiI18n.ts.usernameInvalidFormat);
		} else if (usernameState === 'min-range') {
			statusNode = h('span', { className: styles.statusError }, h('i', { className: 'ti ti-alert-triangle ti-fw', 'aria-hidden': true }), ' ', pakkiI18n.ts.tooShort);
		} else if (usernameState === 'max-range') {
			statusNode = h('span', { className: styles.statusError }, h('i', { className: 'ti ti-alert-triangle ti-fw', 'aria-hidden': true }), ' ', pakkiI18n.ts.tooLong);
		}
		return h('div', null,
			h('div', null, h('i', { className: 'ti ti-alert-triangle ti-fw', 'aria-hidden': true }), ' ', pakkiI18n.ts.cannotBeChangedLater),
			statusNode,
		);
	};

	const renderEmailCaption = () => {
		if (emailState === 'wait') {
			return h('span', { className: styles.statusWait }, h(PakkiLoading, { inline: true, em: true }), ' ', pakkiI18n.ts.checking);
		}
		if (emailState === 'ok') {
			return h('span', { className: styles.statusSuccess }, h('i', { className: 'ti ti-check ti-fw', 'aria-hidden': true }), ' ', pakkiI18n.ts.available);
		}
		if (emailState?.startsWith('unavailable:')) {
			const reasonKey = emailState.slice('unavailable:'.length) as keyof typeof pakkiI18n.ts._emailUnavailable;
			return h('span', { className: styles.statusError }, h('i', { className: 'ti ti-alert-triangle ti-fw', 'aria-hidden': true }), ' ', pakkiI18n.ts._emailUnavailable[reasonKey]);
		}
		if (emailState === 'unavailable') {
			return h('span', { className: styles.statusError }, h('i', { className: 'ti ti-alert-triangle ti-fw', 'aria-hidden': true }), ' ', pakkiI18n.ts.unavailable);
		}
		if (emailState === 'error') {
			return h('span', { className: styles.statusError }, h('i', { className: 'ti ti-alert-triangle ti-fw', 'aria-hidden': true }), ' ', pakkiI18n.ts.error);
		}
		return undefined;
	};

	return h('div', { 'data-pakki-signup-step': 'form' },
		h('div', { className: styles.cardBanner },
			h('i', { className: 'ti ti-user-edit', 'aria-hidden': true }),
			h('span', { className: styles.cardBannerTitle }, pakkiI18n.ts.signup),
		),
		h('div', { className: styles.cardBody },
			h('form', {
				className: styles.formStack,
				autoComplete: 'new-password',
				onSubmit: handleSubmit,
			},
			disableRegistration && h(PakkiInput, {
				value: invitationCode,
				onChange: (next) => setInvitationCode(String(next ?? '')),
				type: 'text',
				spellcheck: false,
				autocapitalize: 'none',
				required: true,
				label: pakkiI18n.ts.invitationCode,
				prefix: h('i', { className: 'ti ti-key', 'aria-hidden': true }),
				name: 'invitationCode',
				ariaLabel: pakkiI18n.ts.invitationCode,
			}),
			h(PakkiInput, {
				value: username,
				onChange: (next) => handleUsernameChange(String(next ?? '')),
				type: 'text',
				pattern: '^[a-zA-Z0-9_]{1,20}$',
				spellcheck: false,
				autocapitalize: 'none',
				autocomplete: 'username',
				required: true,
				label: pakkiI18n.ts.username,
				prefix: '@',
				suffix: unicodeHost ? `@${unicodeHost}` : undefined,
				caption: renderUsernameCaption(),
				name: 'username',
				ariaLabel: pakkiI18n.ts.username,
			}),
			showEmailInput && h(PakkiInput, {
				value: email,
				onChange: (next) => handleEmailChange(String(next ?? '')),
				type: 'email',
				spellcheck: false,
				autocapitalize: 'none',
				autocomplete: 'email',
				required: emailRequiredForSignup,
				label: h('span', null,
					pakkiI18n.ts.emailAddress,
					!emailRequiredForSignup && h('span', { className: styles.optionalTag }, `(${pakkiI18n.ts.optional})`),
				),
				prefix: h('i', { className: 'ti ti-mail', 'aria-hidden': true }),
				caption: renderEmailCaption(),
				name: 'email',
				ariaLabel: pakkiI18n.ts.emailAddress,
			}),
			h(PakkiInput, {
				value: password,
				onChange: (next) => setPassword(String(next ?? '')),
				type: 'password',
				autocomplete: 'new-password',
				withPasswordToggle: true,
				required: true,
				label: pakkiI18n.ts.password,
				prefix: h('i', { className: 'ti ti-lock', 'aria-hidden': true }),
				caption: passwordStrength === 'low'
					? h('div', null,
						h('div', { className: styles.statusError }, h('i', { className: 'ti ti-alert-triangle ti-fw', 'aria-hidden': true }), ' ', pakkiI18n.ts.weakPassword),
						h('div', { className: styles.mutedText }, pakkiI18n.ts._signup.passwordGuidance),
					)
					: passwordStrength === 'medium'
						? h('span', { className: styles.statusWarn }, h('i', { className: 'ti ti-check ti-fw', 'aria-hidden': true }), ' ', pakkiI18n.ts.normalPassword)
						: passwordStrength === 'high'
							? h('span', { className: styles.statusSuccess }, h('i', { className: 'ti ti-check ti-fw', 'aria-hidden': true }), ' ', pakkiI18n.ts.strongPassword)
							: undefined,
				name: 'password',
				ariaLabel: pakkiI18n.ts.password,
			}),
			h(PakkiInput, {
				value: retypedPassword,
				onChange: (next) => setRetypedPassword(String(next ?? '')),
				type: 'password',
				autocomplete: 'new-password',
				withPasswordToggle: true,
				required: true,
				label: `${pakkiI18n.ts.password} (${pakkiI18n.ts.retype})`,
				prefix: h('i', { className: 'ti ti-lock', 'aria-hidden': true }),
				caption: passwordRetypeState === 'match'
					? h('span', { className: styles.statusSuccess }, h('i', { className: 'ti ti-check ti-fw', 'aria-hidden': true }), ' ', pakkiI18n.ts.passwordMatched)
					: passwordRetypeState === 'not-match'
						? h('span', { className: styles.statusError }, h('i', { className: 'ti ti-alert-triangle ti-fw', 'aria-hidden': true }), ' ', pakkiI18n.ts.passwordNotMatched)
						: undefined,
				name: 'retypedPassword',
				ariaLabel: `${pakkiI18n.ts.password} (${pakkiI18n.ts.retype})`,
			}),
			approvalRequiredForSignup && h(PakkiTextarea, {
				value: reason,
				onChange: setReason,
				maxlength: 1000,
				spellcheck: false,
				required: true,
				label: pakkiI18n.ts.registerReason,
				caption: h('span', {
					className: cx(styles.tabularNums, reason.length > 1000 && styles.statusError),
				},
				`${reason.length} / 1000`,
				reason.length > 1000 ? ` · ${pakkiI18n.ts._signup.reasonTooLong}` : '',
				),
				name: 'reason',
				ariaLabel: pakkiI18n.ts.registerReason,
			}),
			h(PakkiCaptchaStack, {
				config: captchaConfig,
				tokens: captchaTokens,
				resetKey: captchaResetKey,
				onChange: setCaptchaTokens,
			}),
			submitDisabled && !submitting && submitBlockReason && h('div', { className: styles.blockHint },
				h('i', { className: 'ti ti-info-circle ti-fw', 'aria-hidden': true }),
				' ',
				submitBlockReason,
			),
			h('div', { className: styles.centerRow },
				h(PakkiButton, {
					inline: true,
					rounded: true,
					onClick: () => setAcceptedRules(false),
				}, h('i', { className: 'ti ti-arrow-left', 'aria-hidden': true }), ' ', pakkiI18n.ts._signup.backToRules),
				h(PakkiButton, {
					type: 'submit',
					large: true,
					gradate: true,
					rounded: true,
					disabled: submitDisabled,
					dataTestId: 'signup-submit',
				}, submitting ? h(PakkiLoading, { inline: true, em: true, colored: false }) : pakkiI18n.ts.start),
			),
			),
		),
	);
}
