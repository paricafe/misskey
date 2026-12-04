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
} from './auth-helpers.js';
import { CaptchaBox, resolveActiveCaptcha } from './CaptchaBox.js';
import s from './auth.module.scss';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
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
		updateDocumentTitle(mode === 'add' ? i18n.ts.addAccount : i18n.ts.login);
	}, [mode]);

	async function completeWithToken(token: string): Promise<void> {
		await commitAuthenticatedSession(token);
		showToast(pk('已登录', 'Signed in', 'ログインしました'), 'success');
		navigateTo(mode === 'add' ? '/settings/accounts' : '/', { mode: 'replace' });
	}

	async function handleSubmit(ev: FormEvent): Promise<void> {
		ev.preventDefault();
		if (!username.trim()) {
			setError(i18n.ts.enterUsername);
			return;
		}
		if (needsCaptcha && activeCaptcha && !captchaToken) {
			setError(i18n.ts._captcha.verify);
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
						setError(pk(
							`需要完成额外的验证步骤：${nextRes.next}`,
							`Additional step required: ${nextRes.next}`,
							`追加の認証ステップが必要です：${nextRes.next}`,
						));
					}
				} else {
					setError(pk(
						'服务器未返回通行密钥验证参数。',
						'Passkey authentication options were not provided.',
						'パスキー認証オプションが提供されませんでした。',
					));
				}
			} else if (res.next === 'captcha') {
				setNeedsCaptcha(true);
				setCaptchaToken(null);
				setError(null);
			} else {
				setError(pk(
					`需要完成额外的验证步骤：${res.next}`,
					`Additional step required: ${res.next}`,
					`追加の認証ステップが必要です：${res.next}`,
				));
			}
		} catch (err) {
			const msg = err instanceof Error ? err.message : i18n.ts.loginFailed;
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
				throw new Error(initJson.error?.message || pk('无法启动通行密钥验证。', 'Unable to start passkey authentication.', 'パスキー認証を開始できませんでした。'));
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
				throw new Error(verifyJson.error?.message || pk('通行密钥验证失败。', 'Passkey verification failed.', 'パスキーの検証に失敗しました。'));
			}
			await completeWithToken(verifyJson.signinResponse.i);
		} catch (err) {
			setError(err instanceof Error ? err.message : pk('通行密钥登录失败。', 'Passkey authentication failed.', 'パスキー認証に失敗しました。'));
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
							{mode === 'add' ? i18n.ts.addAccount : i18n.ts.login}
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
						label={i18n.ts.username}
						value={username}
						onChange={setUsername}
						placeholder={i18n.ts.enterUsername}
						icon="user"
						disabled={busy}
						autoFocus
					/>
					<Input
						label={i18n.ts.password}
						type="password"
						value={password}
						onChange={setPassword}
						icon="lock"
						disabled={busy}
					/>
					{needsTotp ? (
						<Input
							label={pk('双重认证验证码', '2FA Verification Code', '二要素認証コード')}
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
						{needsTotp ? pk('验证并登录', 'Verify & Sign in', '認証してログイン') : i18n.ts.login}
					</Button>
				</form>

				<div className={s.dividerRow}>
					<span className={s.dividerLine} />
					<span>{i18n.ts.or}</span>
					<span className={s.dividerLine} />
				</div>

				<Button variant="tonal" pill full icon="key" disabled={busy} onClick={() => { void handlePasskeySignin(); }}>
					{i18n.ts.signinWithPasskey}
				</Button>

				<div className={s.linksRow}>
					<button type="button" className={s.linkBtn} onClick={() => navigateTo('/reset-password')}>
						{i18n.ts.forgotPassword}
					</button>
					<button type="button" className={s.linkBtn} onClick={() => navigateTo('/signup')}>
						{i18n.ts.signup}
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
		updateDocumentTitle(i18n.ts.signup);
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
			setError(i18n.ts.enterUsername);
			return;
		}
		if (availability === 'taken') {
			setError(pk('该用户名已被占用。', 'That username is already taken.', 'そのユーザー名はすでに使用されています。'));
			return;
		}
		if (password.length < 1) {
			setError(pk('请输入密码。', 'Password is required.', 'パスワードを入力してください。'));
			return;
		}
		if (password !== confirmPassword) {
			setError(i18n.ts.retypedNotMatch);
			return;
		}
		if (instance.emailRequiredForSignup && !email.trim()) {
			setError(pk('此服务器注册时必须填写电子邮件地址。', 'Email address is required on this server.', 'このサーバーでは登録にメールアドレスが必須です。'));
			return;
		}
		if (instance.disableRegistration && !inviteCode.trim()) {
			setError(pk('需要输入邀请码。', 'An invitation code is required.', '招待コードが必要です。'));
			return;
		}
		if (!acceptTos) {
			setError(pk('请先阅读并同意服务条款。', 'Please agree to the Terms of Service.', '利用規約に同意してください。'));
			return;
		}
		if (activeCaptcha && !captchaToken) {
			setError(i18n.ts._captcha.verify);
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
				throw new Error(typeof errObj?.message === 'string'
					? errObj.message
					: pk(`注册失败 (${res.status})`, `Signup failed (${res.status})`, `登録に失敗しました (${res.status})`));
			}
			const token = typeof data.i === 'string' ? data.i : typeof data.token === 'string' ? data.token : null;
			if (token) {
				await commitAuthenticatedSession(token);
				showToast(pk('账户已创建！', 'Account created!', 'アカウントを作成しました！'), 'success');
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
			setError(err instanceof Error ? err.message : pk('注册失败。', 'Signup failed.', '登録に失敗しました。'));
		} finally {
			setBusy(false);
		}
	}

	const availabilityText = availability === 'available'
		? i18n.ts.available
		: availability === 'taken'
			? i18n.ts.unavailable
			: availability === 'checking'
				? i18n.ts.checking
				: undefined;

	return (
		<div className={s.narrowPage}>
			<div className={s.card}>
				<div className={s.cardHeader}>
					<Icon name="user-plus" size={24} />
					<div>
						<h1 className={s.cardTitle}>{i18n.ts.signup}</h1>
						<p className={s.cardSubtitle}>{instance.name || window.location.host}</p>
					</div>
				</div>

				{instance.disableRegistration ? (
					<div className={s.bannerInfo}>
						<Icon name="ticket" size={18} />
						<span>{i18n.ts.invitationRequiredToRegister}</span>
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
							label={i18n.ts.invitationCode}
							value={inviteCode}
							onChange={setInviteCode}
							icon="ticket"
							disabled={busy}
						/>
					) : null}

					<Input
						label={i18n.ts.username}
						value={username}
						onChange={setUsername}
						placeholder={i18n.ts.enterUsername}
						icon="user"
						caption={availabilityText}
						error={availability === 'taken' ? i18n.ts.unavailable : undefined}
						disabled={busy}
					/>

					<Input
						label={instance.emailRequiredForSignup
							? i18n.ts.emailAddress
							: `${i18n.ts.emailAddress} (${i18n.ts.optional})`}
						type="email"
						value={email}
						onChange={setEmail}
						placeholder={pk('例如：you@example.com', 'you@example.com', '例：you@example.com')}
						icon="mail"
						disabled={busy}
					/>

					<Input
						label={i18n.ts.password}
						type="password"
						value={password}
						onChange={setPassword}
						icon="lock"
						disabled={busy}
					/>
					<Input
						label={pk('确认密码', 'Confirm Password', 'パスワード（再入力）')}
						type="password"
						value={confirmPassword}
						onChange={setConfirmPassword}
						icon="lock"
						error={confirmPassword && password !== confirmPassword ? i18n.ts.passwordNotMatched : undefined}
						disabled={busy}
					/>

					<Input
						label={pk('申请说明 / 注册理由（可选）', 'Note / Reason (optional)', '参加理由（任意）')}
						value={reason}
						onChange={setReason}
						placeholder={pk('请简述加入此服务器的理由', 'Why are you joining?', 'このサーバーに参加したい理由を入力')}
						disabled={busy}
					/>

					<Switch
						checked={acceptTos}
						onChange={setAcceptTos}
						label={i18n.tsx.agreeTo({ 0: `${i18n.ts.termsOfService} / ${i18n.ts.serverRules}` })}
					/>

					{activeCaptcha ? (
						<CaptchaBox key={captchaRevision} config={activeCaptcha} onToken={setCaptchaToken} />
					) : null}

					<Button type="submit" variant="primary" pill full loading={busy} icon="check">
						{i18n.ts.createAccount}
					</Button>
				</form>

				<div className={s.linksRow}>
					<button type="button" className={s.linkBtn} onClick={() => navigateTo('/signin')}>
						{pk('已有账户？立即登录', 'Already have an account? Sign in', 'すでにアカウントをお持ちですか？ログイン')}
					</button>
					{instance.tosUrl ? (
						<a href={instance.tosUrl} target="_blank" rel="noopener noreferrer" className={s.linkBtn}>
							{i18n.ts.termsOfService}
						</a>
					) : null}
				</div>
			</div>
		</div>
	);
}
