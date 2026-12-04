/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type FormEvent, type ReactElement } from 'react';
import { startAuthentication } from '@simplewebauthn/browser';
import {
	commitAuthenticatedSession,
	getSearchParams,
	postSigninFlow,
	tKey,
} from './auth-helpers.js';
import { CaptchaBox, resolveActiveCaptcha } from './CaptchaBox.js';
import s from './auth.module.scss';
import { pakkiApi } from '@/core/api.js';
import { showToast } from '@/core/overlay.js';
import { navigateTo, updateDocumentTitle } from '@/core/router.js';
import { useSession } from '@/core/session.js';
import { Button, Icon, Input, Switch } from '@/ui/index.js';

export { ResetPasswordView, SignupCompleteView, VerifyEmailView } from './AuthRecoveryViews.js';

export function SigninView({ mode = 'signin' }: { mode?: 'signin' | 'add' }): ReactElement {
	const { instance } = useSession();
	const activeCaptcha = resolveActiveCaptcha(instance);
	const [username, setUsername] = useState('');
	const [password, setPassword] = useState('');
	const [totp, setTotp] = useState('');
	const [needsTotp, setNeedsTotp] = useState(false);
	const [needsCaptcha, setNeedsCaptcha] = useState(false);
	const [captchaToken, setCaptchaToken] = useState<string | null>(null);
	const [captchaRevision, setCaptchaRevision] = useState(0);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		updateDocumentTitle(mode === 'add' ? tKey('addAccount', 'Add account') : tKey('login', 'Sign in'));
	}, [mode]);

	async function completeWithToken(token: string): Promise<void> {
		await commitAuthenticatedSession(token);
		showToast(tKey('signedIn', 'Signed in'), 'success');
		navigateTo(mode === 'add' ? '/settings/accounts' : '/', { mode: 'replace' });
	}

	async function handleSubmit(ev: FormEvent): Promise<void> {
		ev.preventDefault();
		if (!username.trim()) {
			setError('Please enter your username.');
			return;
		}
		if (needsCaptcha && activeCaptcha && !captchaToken) {
			setError('Please complete the captcha verification.');
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const payload: Record<string, unknown> = {
				username: username.trim(),
				password,
			};
			if (needsTotp && totp.trim()) {
				payload.token = totp.trim();
			}
			if (needsCaptcha && activeCaptcha && captchaToken) {
				payload[activeCaptcha.field] = captchaToken;
			}
			const res = await postSigninFlow(payload);
			if (res.finished) {
				await completeWithToken(res.i);
				return;
			}
			if (res.next === 'totp') {
				setNeedsTotp(true);
				setError(null);
			} else if (res.next === 'passkey') {
				if (res.authRequest) {
					const credential = await startAuthentication({
						optionsJSON: res.authRequest as Parameters<typeof startAuthentication>[0]['optionsJSON'],
					});
					const nextRes = await postSigninFlow({ ...payload, credential });
					if (nextRes.finished) {
						await completeWithToken(nextRes.i);
						return;
					}
					if (nextRes.next === 'totp') {
						setNeedsTotp(true);
						setError(null);
					} else if (nextRes.next === 'captcha') {
						setNeedsCaptcha(true);
						setCaptchaToken(null);
						setError(null);
					} else {
						setError(`Additional step required: ${nextRes.next}`);
					}
				} else {
					setError('Passkey authentication options were not provided.');
				}
			} else if (res.next === 'captcha') {
				setNeedsCaptcha(true);
				setCaptchaToken(null);
				setError(null);
			} else {
				setError(`Additional step required: ${res.next}`);
			}
		} catch (err) {
			const msg = err instanceof Error ? err.message : 'Sign in failed.';
			if (!needsCaptcha && activeCaptcha && /captcha/i.test(msg)) {
				setNeedsCaptcha(true);
				setCaptchaToken(null);
			} else if (needsCaptcha) {
				setCaptchaToken(null);
				setCaptchaRevision((n) => n + 1);
			}
			setError(msg);
		} finally {
			setBusy(false);
		}
	}

	async function handlePasskeySignin(): Promise<void> {
		setBusy(true);
		setError(null);
		try {
			const initRes = await window.fetch('/api/signin-with-passkey', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({}),
				credentials: 'omit',
			});
			const initJson = await initRes.json() as {
				option?: Parameters<typeof startAuthentication>[0]['optionsJSON'];
				context?: unknown;
				error?: { message?: string };
			};
			if (!initRes.ok || !initJson.option) {
				throw new Error(initJson.error?.message || 'Unable to start passkey authentication.');
			}
			const credential = await startAuthentication({ optionsJSON: initJson.option });
			const verifyRes = await window.fetch('/api/signin-with-passkey', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					credential,
					context: initJson.context,
				}),
				credentials: 'omit',
			});
			const verifyJson = await verifyRes.json() as {
				signinResponse?: { finished?: boolean; i?: string };
				error?: { message?: string };
			};
			if (!verifyRes.ok || !verifyJson.signinResponse?.finished || !verifyJson.signinResponse.i) {
				throw new Error(verifyJson.error?.message || 'Passkey verification failed.');
			}
			await completeWithToken(verifyJson.signinResponse.i);
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Passkey authentication failed.');
		} finally {
			setBusy(false);
		}
	}

	return (
		<div className={s.narrowPage}>
			<div className={s.card}>
				<div className={s.cardHeader}>
					<Icon name={mode === 'add' ? 'user-plus' : 'login'} size={24} />
					<div>
						<h1 className={s.cardTitle}>
							{mode === 'add' ? tKey('addAccount', 'Add account') : tKey('login', 'Sign in')}
						</h1>
						<p className={s.cardSubtitle}>{instance.name || window.location.host}</p>
					</div>
				</div>

				{error ? (
					<div className={s.bannerError}>
						<Icon name="alert-circle" size={18} />
						<span>{error}</span>
					</div>
				) : null}

				<form className={s.form} onSubmit={(ev) => { void handleSubmit(ev); }}>
					<Input
						label={tKey('username', 'Username')}
						value={username}
						onChange={setUsername}
						placeholder="alice"
						icon="user"
						disabled={busy}
						autoFocus
					/>
					<Input
						label={tKey('password', 'Password')}
						type="password"
						value={password}
						onChange={setPassword}
						icon="lock"
						disabled={busy}
					/>
					{needsTotp ? (
						<Input
							label={tKey('twoFactorCode', '2FA Verification Code')}
							value={totp}
							onChange={setTotp}
							placeholder="123456"
							icon="key"
							disabled={busy}
							autoFocus
						/>
					) : null}
					{needsCaptcha && activeCaptcha ? (
						<CaptchaBox key={captchaRevision} config={activeCaptcha} onToken={setCaptchaToken} />
					) : null}
					<Button type="submit" variant="primary" pill full loading={busy} icon="login">
						{needsTotp ? tKey('verify', 'Verify & Sign in') : tKey('login', 'Sign in')}
					</Button>
				</form>

				<div className={s.dividerRow}>
					<span className={s.dividerLine} />
					<span>{tKey('or', 'or')}</span>
					<span className={s.dividerLine} />
				</div>

				<Button variant="tonal" pill full icon="key" disabled={busy} onClick={() => { void handlePasskeySignin(); }}>
					{tKey('signinWithPasskey', 'Sign in with Passkey')}
				</Button>

				<div className={s.linksRow}>
					<button type="button" className={s.linkBtn} onClick={() => navigateTo('/reset-password')}>
						{tKey('forgotPassword', 'Forgot password?')}
					</button>
					<button type="button" className={s.linkBtn} onClick={() => navigateTo('/signup')}>
						{tKey('signup', 'Create account')}
					</button>
				</div>
			</div>
		</div>
	);
}

export function SignupView({ inviteCode: propInviteCode }: { inviteCode?: string }): ReactElement {
	const { instance } = useSession();
	const activeCaptcha = resolveActiveCaptcha(instance);
	const params = getSearchParams();
	const [username, setUsername] = useState('');
	const [availability, setAvailability] = useState<'idle' | 'checking' | 'available' | 'taken'>('idle');
	const [password, setPassword] = useState('');
	const [confirmPassword, setConfirmPassword] = useState('');
	const [email, setEmail] = useState('');
	const [inviteCode, setInviteCode] = useState(propInviteCode ?? params.get('code') ?? params.get('invite') ?? '');
	const [reason, setReason] = useState('');
	const [acceptTos, setAcceptTos] = useState(false);
	const [captchaToken, setCaptchaToken] = useState<string | null>(null);
	const [captchaRevision, setCaptchaRevision] = useState(0);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		updateDocumentTitle(tKey('signup', 'Create account'));
	}, []);

	useEffect(() => {
		const trimmed = username.trim();
		if (!trimmed) {
			setAvailability('idle');
			return;
		}
		setAvailability('checking');
		const timer = window.setTimeout(() => {
			pakkiApi<{ available: boolean }>('username/available', { username: trimmed }, null)
				.then((res) => setAvailability(res.available ? 'available' : 'taken'))
				.catch(() => setAvailability('idle'));
		}, 350);
		return () => window.clearTimeout(timer);
	}, [username]);

	async function handleSignup(ev: FormEvent): Promise<void> {
		ev.preventDefault();
		if (!username.trim()) {
			setError('Username is required.');
			return;
		}
		if (availability === 'taken') {
			setError('That username is already taken.');
			return;
		}
		if (password.length < 1) {
			setError('Password is required.');
			return;
		}
		if (password !== confirmPassword) {
			setError('Passwords do not match.');
			return;
		}
		if (instance.emailRequiredForSignup && !email.trim()) {
			setError('Email address is required on this server.');
			return;
		}
		if (instance.disableRegistration && !inviteCode.trim()) {
			setError('An invitation code is required.');
			return;
		}
		if (!acceptTos) {
			setError('Please agree to the Terms of Service.');
			return;
		}
		if (activeCaptcha && !captchaToken) {
			setError('Please complete the captcha verification.');
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const payload: Record<string, unknown> = {
				username: username.trim(),
				password,
			};
			if (email.trim()) payload.emailAddress = email.trim();
			if (inviteCode.trim()) payload.invitationCode = inviteCode.trim();
			if (reason.trim()) payload.reason = reason.trim();
			if (activeCaptcha && captchaToken) {
				payload[activeCaptcha.field] = captchaToken;
			}

			const res = await window.fetch('/api/signup', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(payload),
				credentials: 'omit',
			});
			if (res.status === 204) {
				navigateTo('/signup-complete', { mode: 'replace' });
				return;
			}
			const data = await res.json().catch(() => ({})) as Record<string, unknown>;
			if (!res.ok) {
				const errObj = data?.error as { message?: unknown } | undefined;
				throw new Error(typeof errObj?.message === 'string' ? errObj.message : `Signup failed (${res.status})`);
			}
			const token = typeof data.i === 'string' ? data.i : typeof data.token === 'string' ? data.token : null;
			if (token) {
				await commitAuthenticatedSession(token);
				showToast(tKey('accountCreated', 'Account created!'), 'success');
				navigateTo('/', { mode: 'replace' });
				return;
			}
			const pendingCode = typeof data.code === 'string' ? data.code : '';
			navigateTo(pendingCode ? `/signup-complete?code=${encodeURIComponent(pendingCode)}` : '/signup-complete', {
				mode: 'replace',
			});
		} catch (err) {
			if (activeCaptcha) {
				setCaptchaToken(null);
				setCaptchaRevision((n) => n + 1);
			}
			setError(err instanceof Error ? err.message : 'Signup failed.');
		} finally {
			setBusy(false);
		}
	}

	const availabilityText = availability === 'available'
		? 'Username is available.'
		: availability === 'taken'
			? 'Username is already taken.'
			: availability === 'checking'
				? 'Checking availability...'
				: undefined;

	return (
		<div className={s.narrowPage}>
			<div className={s.card}>
				<div className={s.cardHeader}>
					<Icon name="user-plus" size={24} />
					<div>
						<h1 className={s.cardTitle}>{tKey('signup', 'Create account')}</h1>
						<p className={s.cardSubtitle}>{instance.name || window.location.host}</p>
					</div>
				</div>

				{instance.disableRegistration ? (
					<div className={s.bannerInfo}>
						<Icon name="ticket" size={18} />
						<span>Open registration is closed. Enter an invitation code to register.</span>
					</div>
				) : null}

				{error ? (
					<div className={s.bannerError}>
						<Icon name="alert-circle" size={18} />
						<span>{error}</span>
					</div>
				) : null}

				<form className={s.form} onSubmit={(ev) => { void handleSignup(ev); }}>
					{instance.disableRegistration || inviteCode ? (
						<Input
							label={tKey('inviteCode', 'Invitation Code')}
							value={inviteCode}
							onChange={setInviteCode}
							icon="ticket"
							disabled={busy}
						/>
					) : null}

					<Input
						label={tKey('username', 'Username')}
						value={username}
						onChange={setUsername}
						placeholder="alice"
						icon="user"
						caption={availabilityText}
						error={availability === 'taken' ? 'Username already taken' : undefined}
						disabled={busy}
					/>

					<Input
						label={instance.emailRequiredForSignup
							? tKey('emailAddress', 'Email Address')
							: `${tKey('emailAddress', 'Email Address')} (${tKey('optional', 'optional')})`}
						type="email"
						value={email}
						onChange={setEmail}
						placeholder="you@example.com"
						icon="mail"
						disabled={busy}
					/>

					<Input
						label={tKey('password', 'Password')}
						type="password"
						value={password}
						onChange={setPassword}
						icon="lock"
						disabled={busy}
					/>
					<Input
						label={tKey('retypePassword', 'Confirm Password')}
						type="password"
						value={confirmPassword}
						onChange={setConfirmPassword}
						icon="lock"
						error={confirmPassword && password !== confirmPassword ? 'Passwords do not match' : undefined}
						disabled={busy}
					/>

					<Input
						label="Note / Reason (optional)"
						value={reason}
						onChange={setReason}
						placeholder="Why are you joining?"
						disabled={busy}
					/>

					<Switch
						checked={acceptTos}
						onChange={setAcceptTos}
						label={tKey('agreeTo', 'I agree to the Terms of Service & Server Rules')}
					/>

					{activeCaptcha ? (
						<CaptchaBox key={captchaRevision} config={activeCaptcha} onToken={setCaptchaToken} />
					) : null}

					<Button type="submit" variant="primary" pill full loading={busy} icon="check">
						{tKey('createAccount', 'Create account')}
					</Button>
				</form>

				<div className={s.linksRow}>
					<button type="button" className={s.linkBtn} onClick={() => navigateTo('/signin')}>
						{tKey('alreadyHaveAccount', 'Already have an account? Sign in')}
					</button>
					{instance.tosUrl ? (
						<a href={instance.tosUrl} target="_blank" rel="noopener noreferrer" className={s.linkBtn}>
							{tKey('tos', 'Terms of Service')}
						</a>
					) : null}
				</div>
			</div>
		</div>
	);
}
