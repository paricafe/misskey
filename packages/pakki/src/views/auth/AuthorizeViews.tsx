/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import { getSearchParams, isSafeExternalUrl, tKey } from './auth-helpers.js';
import s from './auth.module.scss';
import { pakkiApi } from '@/core/api.js';
import { showToast } from '@/core/overlay.js';
import { navigateTo, updateDocumentTitle } from '@/core/router.js';
import { useSession } from '@/core/session.js';
import { Avatar } from '@/note/Primitives.js';
import { Button, Icon, Spinner, SystemIcon } from '@/ui/index.js';

export { InstallExtensionsView, LookupView, ShareView } from './QuickActionsViews.js';

function readMetaContent(name: string): string | null {
	const el = window.document.querySelector(`meta[name="${name}"]`);
	return el?.getAttribute('content') ?? null;
}

export function OAuthAuthorizeView(): ReactElement {
	const { account } = useSession();
	const params = getSearchParams();
	const transactionId = readMetaContent('misskey:oauth:transaction-id') ?? params.get('transaction_id') ?? '';
	const clientId = params.get('client_id') ?? '';
	const redirectUri = params.get('redirect_uri') ?? '';
	const stateParam = params.get('state') ?? '';
	const codeChallenge = params.get('code_challenge') ?? '';
	const responseType = params.get('response_type') ?? 'code';
	const appName = readMetaContent('misskey:oauth:client-name') ?? params.get('client_name') ?? (clientId || 'External Application');
	const appLogo = readMetaContent('misskey:oauth:client-logo');
	const scopeStr = readMetaContent('misskey:oauth:scope') ?? params.get('scope') ?? '';
	const scopes = scopeStr.split(/[\s,]+/).filter(Boolean);

	const [busy, setBusy] = useState(false);
	const [resultCode, setResultCode] = useState<string | null>(null);
	const [denied, setDenied] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		updateDocumentTitle(`Authorize ${appName}`);
	}, [appName]);

	function submitOAuthForm(cancel: boolean): void {
		if (!account?.token || !transactionId) return;
		const form = window.document.createElement('form');
		form.method = 'POST';
		form.action = '/oauth/decision';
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

	async function handleAccept(): Promise<void> {
		if (!account) {
			navigateTo('/signin');
			return;
		}
		if (transactionId) {
			setBusy(true);
			submitOAuthForm(false);
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const res = await pakkiApi<{ redirectTo?: string; code?: string }>('oauth-authorize', {
				clientId,
				redirectUri,
				scope: scopeStr,
				state: stateParam,
				codeChallenge,
				responseType,
				decision: 'allow',
			});
			if (res.redirectTo && isSafeExternalUrl(res.redirectTo)) {
				window.location.assign(res.redirectTo);
				return;
			}
			if (redirectUri && isSafeExternalUrl(redirectUri) && res.code) {
				const cb = new URL(redirectUri);
				cb.searchParams.set('code', res.code);
				if (stateParam) cb.searchParams.set('state', stateParam);
				window.location.assign(cb.toString());
				return;
			}
			if (res.code) {
				setResultCode(res.code);
				return;
			}
			showToast('Authorization granted.', 'success');
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Authorization failed.');
		} finally {
			setBusy(false);
		}
	}

	async function handleDeny(): Promise<void> {
		if (transactionId && account?.token) {
			submitOAuthForm(true);
			return;
		}
		setDenied(true);
		if (redirectUri && isSafeExternalUrl(redirectUri)) {
			const cb = new URL(redirectUri);
			cb.searchParams.set('error', 'access_denied');
			if (stateParam) cb.searchParams.set('state', stateParam);
			window.location.assign(cb.toString());
		}
	}

	return (
		<div className={s.narrowPage}>
			<div className={s.card}>
				<div className={s.appHeader}>
					{appLogo ? (
						<img className={s.appIcon} src={appLogo} alt={appName} />
					) : (
						<div className={s.appIcon} />
					)}
					<div>
						<h1 className={s.cardTitle}>{appName}</h1>
						<p className={s.cardSubtitle}>
							{redirectUri ? `Redirect: ${redirectUri}` : 'OAuth 2.0 Authorization Request'}
						</p>
					</div>
				</div>

				{account ? (
					<div className={s.inlineRow}>
						<Avatar user={account} className={s.miniAvatar} />
						<span>Signing in as <strong>@{account.username}</strong></span>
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
						<p className={s.cardSubtitle}>Authorization was cancelled.</p>
						<Button variant="primary" pill onClick={() => navigateTo('/')}>{tKey('home', 'Home')}</Button>
					</div>
				) : resultCode ? (
					<div className={s.statusCenter}>
						<SystemIcon kind="success" size={44} />
						<p className={s.cardSubtitle}>Authorization code generated:</p>
						<code>{resultCode}</code>
						<Button
							variant="tonal"
							pill
							icon="copy"
							onClick={() => {
								void window.navigator.clipboard?.writeText(resultCode);
								showToast('Copied!', 'success');
							}}
						>
							{tKey('copy', 'Copy Code')}
						</Button>
					</div>
				) : (
					<>
						{scopes.length > 0 ? (
							<div>
								<p className={s.cardSubtitle}>Requested permissions:</p>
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
									{tKey('login', 'Sign in to Authorize')}
								</Button>
							) : (
								<Button variant="primary" pill loading={busy} icon="check" onClick={() => { void handleAccept(); }}>
									{tKey('accept', 'Authorize')}
								</Button>
							)}
							<Button variant="default" pill disabled={busy} icon="x" onClick={() => { void handleDeny(); }}>
								{tKey('deny', 'Deny')}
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
	const appName = params.get('name') ?? 'Application';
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
			setError('Missing MiAuth session ID.');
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
			showToast('Application authorized!', 'success');
		} catch (err) {
			setError(err instanceof Error ? err.message : 'MiAuth approval failed.');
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
						<p className={s.cardSubtitle}>MiAuth Access Request</p>
					</div>
				</div>

				{account ? (
					<div className={s.inlineRow}>
						<Avatar user={account} className={s.miniAvatar} />
						<span>Account: <strong>@{account.username}</strong></span>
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
						<p className={s.cardSubtitle}>Access request denied.</p>
						<Button variant="primary" pill onClick={() => navigateTo('/')}>{tKey('home', 'Home')}</Button>
					</div>
				) : approvedToken ? (
					<div className={s.statusCenter}>
						<SystemIcon kind="success" size={44} />
						<h2 className={s.cardTitle}>Access Granted</h2>
						<p className={s.cardSubtitle}>You may return to {appName}.</p>
						<Button variant="primary" pill onClick={() => navigateTo('/')}>{tKey('home', 'Home')}</Button>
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
							<p className={s.cardSubtitle}>This app only requests basic identity verification.</p>
						)}
						<div className={s.ctaRow}>
							{!account ? (
								<Button variant="primary" pill icon="login" onClick={() => navigateTo('/signin')}>
									{tKey('login', 'Sign in')}
								</Button>
							) : (
								<Button variant="primary" pill loading={busy} icon="check" onClick={() => { void handleApprove(); }}>
									{tKey('accept', 'Allow Access')}
								</Button>
							)}
							<Button variant="default" pill disabled={busy} icon="x" onClick={() => setDenied(true)}>
								{tKey('deny', 'Deny')}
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
		updateDocumentTitle('Authorize Application');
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
				if (!cancelled) setError(err instanceof Error ? err.message : 'Invalid session token.');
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
			setError(err instanceof Error ? err.message : 'Failed to authorize.');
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
						<h1 className={s.cardTitle}>Authorized</h1>
						<p className={s.cardSubtitle}>Return to the application to continue.</p>
						<Button variant="primary" pill onClick={() => navigateTo('/')}>{tKey('home', 'Home')}</Button>
					</div>
				) : state === 'denied' ? (
					<div className={s.statusCenter}>
						<SystemIcon kind="info" size={44} />
						<h1 className={s.cardTitle}>Cancelled</h1>
						<Button variant="primary" pill onClick={() => navigateTo('/')}>{tKey('home', 'Home')}</Button>
					</div>
				) : sessionInfo ? (
					<>
						<div className={s.appHeader}>
							{sessionInfo.app.iconUrl ? (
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
									{tKey('login', 'Sign in')}
								</Button>
							) : (
								<Button variant="primary" pill loading={busy} icon="check" onClick={() => { void handleAccept(); }}>
									{tKey('accept', 'Authorize')}
								</Button>
							)}
							<Button variant="default" pill disabled={busy} icon="x" onClick={() => setState('denied')}>
								{tKey('deny', 'Deny')}
							</Button>
						</div>
					</>
				) : (
					<div className={s.statusCenter}>
						<SystemIcon kind="error" size={44} />
						<p className={s.cardSubtitle}>{error ?? 'Missing authorization token.'}</p>
						<Button variant="primary" pill onClick={() => navigateTo('/')}>{tKey('home', 'Home')}</Button>
					</div>
				)}
			</div>
		</div>
	);
}
