/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type FormEvent, type ReactElement } from 'react';
import { commitAuthenticatedSession, getSearchParams } from './auth-helpers.js';
import s from './auth.module.scss';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { navigateTo, updateDocumentTitle } from '@/core/router.js';
import { Button, Icon, Input, Spinner, SystemIcon } from '@/ui/index.js';

export function SignupCompleteView({ code: propCode }: { code?: string }): ReactElement {
	const code = propCode ?? getSearchParams().get('code') ?? '';
	const [status, setStatus] = useState<'pending' | 'approved' | 'error'>('pending');
	const [message, setMessage] = useState(() => pk(
		'请查收验证邮件，或等待管理员审核以完成注册。',
		'Please check your email or wait for moderator approval to complete registration.',
		'確認メールをご確認いただくか、管理者の承認をお待ちください。',
	));
	const [checking, setChecking] = useState(false);

	useEffect(() => {
		updateDocumentTitle(i18n.ts.signup);
	}, []);

	async function checkPending(): Promise<void> {
		if (!code) return;
		setChecking(true);
		try {
			const res = await pakkiApi<{ pendingApproval?: boolean; i?: string }>('signup-pending', { code }, null);
			if (res.i) {
				await commitAuthenticatedSession(res.i);
				setStatus('approved');
				showToast(pk('账户已激活！', 'Account activated!', 'アカウントが有効化されました！'), 'success');
				navigateTo('/', { mode: 'replace' });
				return;
			}
			setMessage(res.pendingApproval
				? pk('您的注册仍在等待管理员审核。', 'Your registration is still pending moderator approval.', '登録は管理者の承認待ちです。')
				: pk('需要验证电子邮件才能完成注册。', 'Registration requires email confirmation.', '登録を完了するにはメール認証が必要です。'));
		} catch (err) {
			setStatus('error');
			setMessage(err instanceof Error ? err.message : pk('无法确认注册状态。', 'Could not verify registration status.', '登録状態を確認できませんでした。'));
		} finally {
			setChecking(false);
		}
	}

	return (
		<div className={s.narrowPage}>
			<div className={s.card}>
				<div className={s.statusCenter}>
					<SystemIcon kind={status === 'error' ? 'error' : status === 'approved' ? 'success' : 'waiting'} size={48} />
					<h1 className={s.cardTitle}>{i18n.ts._signup.almostThere}</h1>
					<p className={s.cardSubtitle}>{message}</p>
					<div className={s.ctaRow}>
						{code ? (
							<Button variant="primary" pill loading={checking} icon="refresh" onClick={() => { void checkPending(); }}>
								{pk('检查状态', 'Check status', '状態を確認')}
							</Button>
						) : null}
						<Button variant="tonal" pill icon="login" onClick={() => navigateTo('/signin')}>
							{i18n.ts.login}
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
		updateDocumentTitle(pk('验证邮箱', 'Verify Email', 'メールアドレスの確認'));
	}, []);

	async function verify(targetCode: string): Promise<void> {
		if (!targetCode.trim()) return;
		setState('verifying');
		setError(null);
		try {
			await pakkiApi('verify-email', { code: targetCode.trim() }, null);
			setState('verified');
			showToast(i18n.ts.emailVerified, 'success');
		} catch (err) {
			setState('error');
			setError(err instanceof Error ? err.message : i18n.ts.emailVerificationFailedError);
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
					<h1 className={s.cardTitle}>{pk('邮箱验证', 'Email Verification', 'メールアドレスの確認')}</h1>
					{state === 'verifying' ? <Spinner /> : null}
					{state === 'verified' ? (
						<p className={s.cardSubtitle}>{i18n.ts.emailVerified}</p>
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
							label={i18n.ts.code}
							value={code}
							onChange={setCode}
							icon="key"
						/>
						<Button type="submit" variant="primary" pill full loading={state === 'verifying'} icon="check">
							{pk('验证邮箱', 'Verify Email', 'メールアドレスを確認')}
						</Button>
					</form>
				) : (
					<Button variant="primary" pill full icon="login" onClick={() => navigateTo('/signin')}>
						{i18n.ts.login}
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
		updateDocumentTitle(i18n.ts.resetPassword);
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
			setDoneMsg(pk(
				'如果账户信息匹配，我们已向您的邮箱发送了重置邮件。',
				'If the account matches, a reset email has been dispatched.',
				'アカウント情報が一致する場合、パスワードリセット用のメールを送信しました。',
			));
			setStep('confirm');
		} catch (err) {
			setError(err instanceof Error ? err.message : pk('请求重置密码失败。', 'Failed to request password reset.', 'パスワードリセットのリクエストに失敗しました。'));
		} finally {
			setBusy(false);
		}
	}

	async function handleReset(ev: FormEvent): Promise<void> {
		ev.preventDefault();
		if (password !== confirmPassword) {
			setError(i18n.ts.retypedNotMatch);
			return;
		}
		setBusy(true);
		setError(null);
		try {
			await pakkiApi('reset-password', {
				token: token.trim(),
				password,
			}, null);
			showToast(pk('密码已更新，请重新登录。', 'Password updated. Please sign in.', 'パスワードを更新しました。ログインしてください。'), 'success');
			navigateTo('/signin', { mode: 'replace' });
		} catch (err) {
			setError(err instanceof Error ? err.message : pk('重置密码失败。', 'Failed to reset password.', 'パスワードのリセットに失敗しました。'));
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
						<h1 className={s.cardTitle}>{i18n.ts.resetPassword}</h1>
						<p className={s.cardSubtitle}>
							{step === 'request'
								? pk('请求发送密码重置邮件', 'Request a password reset email', 'パスワードリセット用メールを送信')
								: pk('输入重置令牌和新密码', 'Enter your reset token and new password', 'リセットトークンと新しいパスワードを入力')}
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
						<Input label={i18n.ts.username} value={username} onChange={setUsername} icon="user" />
						<Input label={i18n.ts.email} type="email" value={email} onChange={setEmail} icon="mail" />
						<Button type="submit" variant="primary" pill full loading={busy} icon="send">
							{i18n.ts.send}
						</Button>
					</form>
				) : (
					<form className={s.form} onSubmit={(ev) => { void handleReset(ev); }}>
						<Input label={pk('重置令牌', 'Reset Token', 'リセットトークン')} value={token} onChange={setToken} icon="key" />
						<Input label={i18n.ts.newPassword} type="password" value={password} onChange={setPassword} icon="lock" />
						<Input label={i18n.ts.newPasswordRetype} type="password" value={confirmPassword} onChange={setConfirmPassword} icon="lock" />
						<Button type="submit" variant="primary" pill full loading={busy} icon="check">
							{i18n.ts.save}
						</Button>
					</form>
				)}

				<div className={s.linksRow}>
					<button
						type="button"
						className={s.linkBtn}
						onClick={() => setStep(step === 'request' ? 'confirm' : 'request')}
					>
						{step === 'request'
							? pk('已有重置令牌？', 'Already have a token?', 'すでにトークンをお持ちですか？')
							: pk('重新获取重置令牌', 'Request a new token', '新しいトークンをリクエスト')}
					</button>
					<button type="button" className={s.linkBtn} onClick={() => navigateTo('/signin')}>
						{i18n.ts.login}
					</button>
				</div>
			</div>
		</div>
	);
}
