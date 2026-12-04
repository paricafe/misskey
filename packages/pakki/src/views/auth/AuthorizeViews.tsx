/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import { getSearchParams, isSafeExternalUrl } from './auth-helpers.js';
import s from './auth.module.scss';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { navigateTo, updateDocumentTitle } from '@/core/router.js';
import { useSession } from '@/core/session.js';
import { Avatar } from '@/note/Primitives.js';
import { Button, Icon, Spinner, SystemIcon } from '@/ui/index.js';

export { InstallExtensionsView, LookupView, ShareView } from './QuickActionsViews.js';

function readMetaContent(name: string): string | null {
	const el = window.document.querySelector(`meta[name="${name}"]`);
	return el?.getAttribute('content') ?? null;
}

function consumeOAuthMeta(): {
	transactionId: string;
	appName: string;
	appLogo: string | null;
	scopes: string[];
} {
	const txEl = window.document.querySelector('meta[name="misskey:oauth:transaction-id"]');
	const transactionId = txEl?.getAttribute('content')?.trim() ?? '';
	txEl?.remove();
	const appName = readMetaContent('misskey:oauth:client-name')?.trim() || pk('外部应用', 'External Application', '外部アプリケーション');
	const appLogo = readMetaContent('misskey:oauth:client-logo')?.trim() ?? null;
	const scopeStr = readMetaContent('misskey:oauth:scope') ?? '';
	return {
		transactionId,
		appName,
		appLogo,
		scopes: scopeStr.split(/[\s,]+/).filter(Boolean),
	};
}

export function OAuthAuthorizeView(): ReactElement {
	const { account } = useSession();
	const [{ transactionId, appName, appLogo, scopes }] = useState(() => consumeOAuthMeta());
	const [busy, setBusy] = useState(false);
	const [denied, setDenied] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		updateDocumentTitle(pk(`授权 ${appName}`, `Authorize ${appName}`, `${appName} を認証`));
	}, [appName]);

	function submitOAuthForm(cancel: boolean): void {
		if (!account?.token || !transactionId) return;
		const form = window.document.createElement('form');
		form.method = 'POST';
		form.action = '/oauth/decision';
		form.acceptCharset = 'utf-8';
		const fields: Record<string, string> = {
			login_token: account.token,
			transaction_id: transactionId,
		};
		if (cancel) fields.cancel = 'cancel';
		for (const [k, v] of Object.entries(fields)) {
			const input = window.document.createElement('input');
			input.type = 'hidden';
			input.name = k;
			input.value = v;
			form.appendChild(input);
		}
		window.document.body.appendChild(form);
		form.submit();
	}

	function handleAccept(): void {
		if (!account) {
			navigateTo('/signin');
			return;
		}
		if (!transactionId) {
			setError(pk('缺少服务端 OAuth 授权元数据。', 'Server OAuth authorization metadata is missing.', 'サーバーの OAuth 認証メタデータが不足しています。'));
			return;
		}
		setBusy(true);
		submitOAuthForm(false);
	}

	function handleDeny(): void {
		if (transactionId && account?.token) {
			setBusy(true);
			submitOAuthForm(true);
			return;
		}
		setDenied(true);
	}

	return (
		<div className={s.narrowPage}>
			<div className={s.card}>
				<div className={s.appHeader}>
					{appLogo && isSafeExternalUrl(appLogo) ? (
						<img className={s.appIcon} src={appLogo} alt={appName} />
					) : (
						<div className={s.appIcon} />
					)}
					<div>
						<h1 className={s.cardTitle}>{appName}</h1>
						<p className={s.cardSubtitle}>{pk('OAuth 2.0 授权请求', 'OAuth 2.0 Authorization Request', 'OAuth 2.0 認証リクエスト')}</p>
					</div>
				</div>

				{account ? (
					<div className={s.inlineRow}>
						<Avatar user={account} className={s.miniAvatar} />
						<span>{pk('当前登录账户：', 'Signing in as ', 'ログイン中のアカウント：')}<strong>@{account.username}</strong></span>
					</div>
				) : null}

				{error ? (
					<div className={s.bannerError}>
						<Icon name="alert-circle" size={18} />
						<span>{error}</span>
					</div>
				) : null}

				{denied ? (
					<div className={s.statusCenter}>
						<SystemIcon kind="info" size={44} />
						<p className={s.cardSubtitle}>{pk('已取消授权。', 'Authorization was cancelled.', '認証はキャンセルされました。')}</p>
						<Button variant="primary" pill onClick={() => navigateTo('/')}>{i18n.ts.home}</Button>
					</div>
				) : !transactionId ? (
					<div className={s.statusCenter}>
						<SystemIcon kind="error" size={44} />
						<p className={s.cardSubtitle}>
							{pk('缺少服务端 OAuth 授权元数据，请刷新授权页面后继续。', 'Server OAuth authorization metadata is missing. Reload the authorization page to continue.', 'サーバーの OAuth 認証メタデータが不足しています。続行するには認証ページを再読み込みしてください。')}
						</p>
						<div className={s.ctaRow}>
							<Button variant="primary" pill icon="refresh" onClick={() => window.location.reload()}>
								{pk('刷新授权页面', 'Reload Authorization Page', '認証ページを再読み込み')}
							</Button>
							<Button variant="default" pill onClick={() => navigateTo('/')}>{i18n.ts.home}</Button>
						</div>
					</div>
				) : (
					<>
						{scopes.length > 0 ? (
							<div>
								<p className={s.cardSubtitle}>{i18n.ts._auth.permissionAsk}</p>
								<ul className={s.scopeList}>
									{scopes.map((sc) => (
										<li key={sc} className={s.scopeChip}>
											<Icon name="shield-check" size={14} />
											<span>{sc}</span>
										</li>
									))}
								</ul>
							</div>
						) : null}

						<div className={s.ctaRow}>
							{!account ? (
								<Button variant="primary" pill icon="login" onClick={() => navigateTo('/signin')}>
									{i18n.ts.login}
								</Button>
							) : (
								<Button variant="primary" pill loading={busy} icon="check" onClick={handleAccept}>
									{i18n.ts.accept}
								</Button>
							)}
							<Button variant="default" pill disabled={busy} icon="x" onClick={handleDeny}>
								{i18n.ts.reject}
							</Button>
						</div>
					</>
				)}
			</div>
		</div>
	);
}

export function MiAuthView({ session: propSession }: { session?: string }): ReactElement {
	const { account } = useSession();
	const params = getSearchParams();
	const sessionId = propSession ?? params.get('session') ?? '';
	const appName = params.get('name') ?? pk('应用程序', 'Application', 'アプリケーション');
	const appIcon = params.get('icon');
	const callback = params.get('callback');
	const permissionStr = params.get('permission') ?? '';
	const permissions = permissionStr.split(',').map((v) => v.trim()).filter(Boolean);

	const [busy, setBusy] = useState(false);
	const [approvedToken, setApprovedToken] = useState<string | null>(null);
	const [denied, setDenied] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		updateDocumentTitle(`MiAuth · ${appName}`);
	}, [appName]);

	async function handleApprove(): Promise<void> {
		if (!account) {
			navigateTo('/signin');
			return;
		}
		if (!sessionId) {
			setError(pk('缺少 MiAuth 会话 ID。', 'Missing MiAuth session ID.', 'MiAuth セッション ID がありません。'));
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const res = await pakkiApi<{ token: string }>('miauth/gen-token', {
				session: sessionId,
				name: appName,
				iconUrl: appIcon || undefined,
				permission: permissions,
			});
			if (callback && isSafeExternalUrl(callback)) {
				const cb = new URL(callback);
				cb.searchParams.set('session', sessionId);
				window.location.assign(cb.toString());
				return;
			}
			setApprovedToken(res.token);
			showToast(i18n.ts._auth.accepted, 'success');
		} catch (err) {
			setError(err instanceof Error ? err.message : pk('MiAuth 授权失败。', 'MiAuth approval failed.', 'MiAuth の認証に失敗しました。'));
		} finally {
			setBusy(false);
		}
	}

	return (
		<div className={s.narrowPage}>
			<div className={s.card}>
				<div className={s.appHeader}>
					{appIcon && isSafeExternalUrl(appIcon) ? (
						<img className={s.appIcon} src={appIcon} alt={appName} />
					) : (
						<div className={s.appIcon} />
					)}
					<div>
						<h1 className={s.cardTitle}>{appName}</h1>
						<p className={s.cardSubtitle}>{pk('MiAuth 访问请求', 'MiAuth Access Request', 'MiAuth アクセスリクエスト')}</p>
					</div>
				</div>

				{account ? (
					<div className={s.inlineRow}>
						<Avatar user={account} className={s.miniAvatar} />
						<span>{i18n.ts.account}: <strong>@{account.username}</strong></span>
					</div>
				) : null}

				{error ? (
					<div className={s.bannerError}>
						<Icon name="alert-circle" size={18} />
						<span>{error}</span>
					</div>
				) : null}

				{denied ? (
					<div className={s.statusCenter}>
						<SystemIcon kind="info" size={44} />
						<p className={s.cardSubtitle}>{i18n.ts._auth.denied}</p>
						<Button variant="primary" pill onClick={() => navigateTo('/')}>{i18n.ts.home}</Button>
					</div>
				) : approvedToken ? (
					<div className={s.statusCenter}>
						<SystemIcon kind="success" size={44} />
						<h2 className={s.cardTitle}>{i18n.ts._auth.accepted}</h2>
						<p className={s.cardSubtitle}>{pk(`您现在可以返回 ${appName}。`, `You may return to ${appName}.`, `${appName} に戻ることができます。`)}</p>
						<Button variant="primary" pill onClick={() => navigateTo('/')}>{i18n.ts.home}</Button>
					</div>
				) : (
					<>
						{permissions.length > 0 ? (
							<ul className={s.scopeList}>
								{permissions.map((perm) => (
									<li key={perm} className={s.scopeChip}>
										<Icon name="key" size={14} />
										<span>{perm}</span>
									</li>
								))}
							</ul>
						) : (
							<p className={s.cardSubtitle}>{pk('此应用仅请求基础身份验证。', 'This app only requests basic identity verification.', 'このアプリは基本的な本人確認のみを要求しています。')}</p>
						)}
						<div className={s.ctaRow}>
							{!account ? (
								<Button variant="primary" pill icon="login" onClick={() => navigateTo('/signin')}>
									{i18n.ts.login}
								</Button>
							) : (
								<Button variant="primary" pill loading={busy} icon="check" onClick={() => { void handleApprove(); }}>
									{i18n.ts.accept}
								</Button>
							)}
							<Button variant="default" pill disabled={busy} icon="x" onClick={() => setDenied(true)}>
								{i18n.ts.reject}
							</Button>
						</div>
					</>
				)}
			</div>
		</div>
	);
}

type LegacySessionInfo = {
	token: string;
	app: {
		id: string;
		name: string;
		description: string;
		iconUrl: string | null;
		callbackUrl: string | null;
		permission: string[];
	};
};

export function LegacyAuthView({ token: propToken }: { token?: string }): ReactElement {
	const { account } = useSession();
	const token = propToken ?? getSearchParams().get('token') ?? '';
	const [sessionInfo, setSessionInfo] = useState<LegacySessionInfo | null>(null);
	const [loading, setLoading] = useState(Boolean(token));
	const [busy, setBusy] = useState(false);
	const [state, setState] = useState<'prompt' | 'accepted' | 'denied'>('prompt');
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		updateDocumentTitle(i18n.ts._auth.shareAccessTitle);
	}, []);

	useEffect(() => {
		if (!token) {
			setLoading(false);
			return;
		}
		let cancelled = false;
		pakkiApi<LegacySessionInfo>('auth/session/show', { token }, null)
			.then((res) => {
				if (!cancelled) setSessionInfo(res);
			})
			.catch((err) => {
				if (!cancelled) setError(err instanceof Error ? err.message : pk('无效的会话令牌。', 'Invalid session token.', '無効なセッショントークンです。'));
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [token]);

	async function handleAccept(): Promise<void> {
		if (!account) {
			navigateTo('/signin');
			return;
		}
		setBusy(true);
		setError(null);
		try {
			await pakkiApi('auth/accept', { token });
			const callbackUrl = sessionInfo?.app.callbackUrl;
			if (callbackUrl && isSafeExternalUrl(callbackUrl)) {
				const cb = new URL(callbackUrl);
				cb.searchParams.set('token', token);
				window.location.assign(cb.toString());
				return;
			}
			setState('accepted');
		} catch (err) {
			setError(err instanceof Error ? err.message : pk('授权失败。', 'Failed to authorize.', '認証に失敗しました。'));
		} finally {
			setBusy(false);
		}
	}

	return (
		<div className={s.narrowPage}>
			<div className={s.card}>
				{loading ? (
					<div className={s.statusCenter}><Spinner /></div>
				) : state === 'accepted' ? (
					<div className={s.statusCenter}>
						<SystemIcon kind="success" size={44} />
						<h1 className={s.cardTitle}>{i18n.ts._auth.accepted}</h1>
						<p className={s.cardSubtitle}>{i18n.ts._auth.pleaseGoBack}</p>
						<Button variant="primary" pill onClick={() => navigateTo('/')}>{i18n.ts.home}</Button>
					</div>
				) : state === 'denied' ? (
					<div className={s.statusCenter}>
						<SystemIcon kind="info" size={44} />
						<h1 className={s.cardTitle}>{i18n.ts._auth.denied}</h1>
						<Button variant="primary" pill onClick={() => navigateTo('/')}>{i18n.ts.home}</Button>
					</div>
				) : sessionInfo ? (
					<>
						<div className={s.appHeader}>
							{sessionInfo.app.iconUrl && isSafeExternalUrl(sessionInfo.app.iconUrl) ? (
								<img className={s.appIcon} src={sessionInfo.app.iconUrl} alt={sessionInfo.app.name} />
							) : (
								<div className={s.appIcon} />
							)}
							<div>
								<h1 className={s.cardTitle}>{sessionInfo.app.name}</h1>
								<p className={s.cardSubtitle}>{sessionInfo.app.description}</p>
							</div>
						</div>
						{error ? (
							<div className={s.bannerError}>
								<Icon name="alert-circle" size={18} />
								<span>{error}</span>
							</div>
						) : null}
						<ul className={s.scopeList}>
							{sessionInfo.app.permission.map((perm) => (
								<li key={perm} className={s.scopeChip}>
									<Icon name="shield-check" size={14} />
									<span>{perm}</span>
								</li>
							))}
						</ul>
						<div className={s.ctaRow}>
							{!account ? (
								<Button variant="primary" pill icon="login" onClick={() => navigateTo('/signin')}>
									{i18n.ts.login}
								</Button>
							) : (
								<Button variant="primary" pill loading={busy} icon="check" onClick={() => { void handleAccept(); }}>
									{i18n.ts.accept}
								</Button>
							)}
							<Button variant="default" pill disabled={busy} icon="x" onClick={() => setState('denied')}>
								{i18n.ts.reject}
							</Button>
						</div>
					</>
				) : (
					<div className={s.statusCenter}>
						<SystemIcon kind="error" size={44} />
						<p className={s.cardSubtitle}>{error ?? pk('缺少授权令牌。', 'Missing authorization token.', '認証トークンがありません。')}</p>
						<Button variant="primary" pill onClick={() => navigateTo('/')}>{i18n.ts.home}</Button>
					</div>
				)}
			</div>
		</div>
	);
}
