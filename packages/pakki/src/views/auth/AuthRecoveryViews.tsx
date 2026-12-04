/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type FormEvent, type ReactElement } from 'react';
import { commitAuthenticatedSession, getSearchParams, tKey } from './auth-helpers.js';
import s from './auth.module.scss';
import { pakkiApi } from '@/core/api.js';
import { showToast } from '@/core/overlay.js';
import { navigateTo, updateDocumentTitle } from '@/core/router.js';
import { Button, Icon, Input, Spinner, SystemIcon } from '@/ui/index.js';

export function SignupCompleteView({ code: propCode }: { code?: string }): ReactElement {
	const code = propCode ?? getSearchParams().get('code') ?? '';
	const [status, setStatus] = useState<'pending' | 'approved' | 'error'>('pending');
	const [message, setMessage] = useState('Please check your email or wait for moderator approval to complete registration.');
	const [checking, setChecking] = useState(false);

	useEffect(() => {
		updateDocumentTitle(tKey('signup', 'Registration Pending'));
	}, []);

	async function checkPending(): Promise<void> {
		if (!code) return;
		setChecking(true);
		try {
			const res = await pakkiApi<{ pendingApproval?: boolean; i?: string }>('signup-pending', { code }, null);
			if (res.i) {
				await commitAuthenticatedSession(res.i);
				setStatus('approved');
				showToast('Account activated!', 'success');
				navigateTo('/', { mode: 'replace' });
				return;
			}
			setMessage(res.pendingApproval
				? 'Your registration is still pending moderator approval.'
				: 'Registration requires email confirmation.');
		} catch (err) {
			setStatus('error');
			setMessage(err instanceof Error ? err.message : 'Could not verify registration status.');
		} finally {
			setChecking(false);
		}
	}

	return (
		<div className={s.narrowPage}>
			<div className={s.card}>
				<div className={s.statusCenter}>
					<SystemIcon kind={status === 'error' ? 'error' : status === 'approved' ? 'success' : 'waiting'} size={48} />
					<h1 className={s.cardTitle}>{tKey('signupAlmostDone', 'Registration Submitted')}</h1>
					<p className={s.cardSubtitle}>{message}</p>
					<div className={s.ctaRow}>
						{code ? (
							<Button variant="primary" pill loading={checking} icon="refresh" onClick={() => { void checkPending(); }}>
								{tKey('checkStatus', 'Check status')}
							</Button>
						) : null}
						<Button variant="tonal" pill icon="login" onClick={() => navigateTo('/signin')}>
							{tKey('login', 'Go to Sign in')}
						</Button>
					</div>
				</div>
			</div>
		</div>
	);
}

export function VerifyEmailView({ code: propCode }: { code?: string }): ReactElement {
	const initialCode = propCode ?? getSearchParams().get('code') ?? '';
	const [code, setCode] = useState(initialCode);
	const [state, setState] = useState<'idle' | 'verifying' | 'verified' | 'error'>(initialCode ? 'verifying' : 'idle');
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		updateDocumentTitle(tKey('verifyEmail', 'Verify Email'));
	}, []);

	async function verify(targetCode: string): Promise<void> {
		if (!targetCode.trim()) return;
		setState('verifying');
		setError(null);
		try {
			await pakkiApi('verify-email', { code: targetCode.trim() }, null);
			setState('verified');
			showToast('Email verified!', 'success');
		} catch (err) {
			setState('error');
			setError(err instanceof Error ? err.message : 'Verification failed.');
		}
	}

	useEffect(() => {
		if (initialCode) {
			void verify(initialCode);
		}
	}, [initialCode]);

	return (
		<div className={s.narrowPage}>
			<div className={s.card}>
				<div className={s.statusCenter}>
					<SystemIcon
						kind={state === 'verified' ? 'success' : state === 'error' ? 'error' : state === 'verifying' ? 'waiting' : 'info'}
						size={48}
					/>
					<h1 className={s.cardTitle}>{tKey('verifyEmail', 'Email Verification')}</h1>
					{state === 'verifying' ? <Spinner /> : null}
					{state === 'verified' ? (
						<p className={s.cardSubtitle}>Your email address has been verified.</p>
					) : error ? (
						<div className={s.bannerError}>
							<Icon name="alert-circle" size={18} />
							<span>{error}</span>
						</div>
					) : null}
				</div>
				{state !== 'verified' ? (
					<form
						className={s.form}
						onSubmit={(ev) => {
							ev.preventDefault();
							void verify(code);
						}}
					>
						<Input
							label={tKey('code', 'Verification Code')}
							value={code}
							onChange={setCode}
							icon="key"
						/>
						<Button type="submit" variant="primary" pill full loading={state === 'verifying'} icon="check">
							{tKey('verify', 'Verify Email')}
						</Button>
					</form>
				) : (
					<Button variant="primary" pill full icon="login" onClick={() => navigateTo('/signin')}>
						{tKey('login', 'Sign in')}
					</Button>
				)}
			</div>
		</div>
	);
}

export function ResetPasswordView({ token: propToken }: { token?: string }): ReactElement {
	const initialToken = propToken ?? getSearchParams().get('token') ?? '';
	const [step, setStep] = useState<'request' | 'confirm'>(initialToken ? 'confirm' : 'request');
	const [username, setUsername] = useState('');
	const [email, setEmail] = useState('');
	const [token, setToken] = useState(initialToken);
	const [password, setPassword] = useState('');
	const [confirmPassword, setConfirmPassword] = useState('');
	const [busy, setBusy] = useState(false);
	const [doneMsg, setDoneMsg] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		updateDocumentTitle(tKey('resetPassword', 'Reset Password'));
	}, []);

	async function handleRequest(ev: FormEvent): Promise<void> {
		ev.preventDefault();
		setBusy(true);
		setError(null);
		try {
			await pakkiApi('request-reset-password', {
				username: username.trim(),
				email: email.trim(),
			}, null);
			setDoneMsg('If the account matches, a reset email has been dispatched.');
			setStep('confirm');
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Failed to request password reset.');
		} finally {
			setBusy(false);
		}
	}

	async function handleReset(ev: FormEvent): Promise<void> {
		ev.preventDefault();
		if (password !== confirmPassword) {
			setError('Passwords do not match.');
			return;
		}
		setBusy(true);
		setError(null);
		try {
			await pakkiApi('reset-password', {
				token: token.trim(),
				password,
			}, null);
			showToast('Password updated. Please sign in.', 'success');
			navigateTo('/signin', { mode: 'replace' });
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Failed to reset password.');
		} finally {
			setBusy(false);
		}
	}

	return (
		<div className={s.narrowPage}>
			<div className={s.card}>
				<div className={s.cardHeader}>
					<Icon name="key" size={24} />
					<div>
						<h1 className={s.cardTitle}>{tKey('resetPassword', 'Reset Password')}</h1>
						<p className={s.cardSubtitle}>
							{step === 'request' ? 'Request a password reset email' : 'Enter your reset token and new password'}
						</p>
					</div>
				</div>

				{doneMsg ? (
					<div className={s.bannerInfo}>
						<Icon name="info-circle" size={18} />
						<span>{doneMsg}</span>
					</div>
				) : null}

				{error ? (
					<div className={s.bannerError}>
						<Icon name="alert-circle" size={18} />
						<span>{error}</span>
					</div>
				) : null}

				{step === 'request' ? (
					<form className={s.form} onSubmit={(ev) => { void handleRequest(ev); }}>
						<Input label={tKey('username', 'Username')} value={username} onChange={setUsername} icon="user" />
						<Input label={tKey('email', 'Email')} type="email" value={email} onChange={setEmail} icon="mail" />
						<Button type="submit" variant="primary" pill full loading={busy} icon="send">
							{tKey('send', 'Send reset link')}
						</Button>
					</form>
				) : (
					<form className={s.form} onSubmit={(ev) => { void handleReset(ev); }}>
						<Input label="Reset Token" value={token} onChange={setToken} icon="key" />
						<Input label={tKey('newPassword', 'New Password')} type="password" value={password} onChange={setPassword} icon="lock" />
						<Input label={tKey('retypePassword', 'Confirm Password')} type="password" value={confirmPassword} onChange={setConfirmPassword} icon="lock" />
						<Button type="submit" variant="primary" pill full loading={busy} icon="check">
							{tKey('save', 'Update Password')}
						</Button>
					</form>
				)}

				<div className={s.linksRow}>
					<button
						type="button"
						className={s.linkBtn}
						onClick={() => setStep(step === 'request' ? 'confirm' : 'request')}
					>
						{step === 'request' ? 'Already have a token?' : 'Request a new token'}
					</button>
					<button type="button" className={s.linkBtn} onClick={() => navigateTo('/signin')}>
						{tKey('login', 'Back to Sign in')}
					</button>
				</div>
			</div>
		</div>
	);
}
