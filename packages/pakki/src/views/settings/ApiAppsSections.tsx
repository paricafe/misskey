/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useState } from 'react';
import * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { navigateTo } from '@/core/router.js';
import { useSession } from '@/core/session.js';
import { TimeText } from '@/note/Primitives.js';
import { Button, Checkbox, Folder, Input, SectionCard, Tabs } from '@/ui/index.js';
import { CenterLoading, InfoBanner, KeyValueRow, StatusBadge, copyTextWithToast, normalizeApiError } from '@/views/settings/helpers.js';
import styles from '@/views/settings/settings.module.scss';

type IssuedTokenApp = {
	id: string;
	name?: string;
	createdAt: string;
	lastUsedAt?: string;
	permission: string[];
	iconUrl?: string | null;
	description?: string | null;
};

type AuthorizedOAuthApp = {
	id: string;
	name: string;
	callbackUrl: string | null;
	permission: string[];
	isAuthorized?: boolean;
};

export const ApiSection = memo(() => {
	const { account: me } = useSession();
	const [tokenName, setTokenName] = useState('');
	const [selectedPerms, setSelectedPerms] = useState<string[]>([
		'read:account',
		'write:notes',
		'read:notifications',
	]);
	const [generatedToken, setGeneratedToken] = useState<string | null>(null);
	const [generating, setGenerating] = useState(false);
	const [appCount, setAppCount] = useState<number | null>(null);

	const [legacyAppSecret, setLegacyAppSecret] = useState('');
	const [legacySessionToken, setLegacySessionToken] = useState('');
	const [exchangedToken, setExchangedToken] = useState<string | null>(null);
	const [exchanging, setExchanging] = useState(false);

	useEffect(() => {
		if (!me) return;
		let alive = true;
		void pakkiApi<IssuedTokenApp[]>('i/apps', { sort: '+lastUsedAt' })
			.then((res) => { if (alive && Array.isArray(res)) setAppCount(res.length); })
			.catch(() => {});
		return () => { alive = false; };
	}, [me?.id]);

	if (!me) return null;

	const allPerms = [...Misskey.permissions];

	const togglePerm = (perm: string, checked: boolean) => {
		setSelectedPerms((prev) => (
			checked ? Array.from(new Set([...prev, perm])) : prev.filter((p) => p !== perm)
		));
	};

	const generateToken = async () => {
		const name = tokenName.trim() || 'Pakki Personal Token';
		setGenerating(true);
		try {
			const res = await pakkiApi<{ token: string }>('miauth/gen-token', {
				session: null,
				name,
				permission: selectedPerms,
			});
			setGeneratedToken(res.token);
			setTokenName('');
			setAppCount((c) => (c == null ? null : c + 1));
			showToast('Access token generated', 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setGenerating(false);
		}
	};

	const exchangeUserkey = async () => {
		if (!legacyAppSecret.trim() || !legacySessionToken.trim()) return;
		setExchanging(true);
		try {
			const res = await pakkiApi<{ accessToken: string }>('auth/session/userkey', {
				appSecret: legacyAppSecret.trim(),
				token: legacySessionToken.trim(),
			});
			setExchangedToken(res.accessToken);
			showToast('Session exchanged for access token', 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setExchanging(false);
		}
	};

	return (
		<div className={styles.stack}>
			<SectionCard
				title={tr(i18n.ts._settings.api, 'Access Tokens & API Tools')}
				icon="key"
				actions={(
					<div className={styles.row}>
						<Button size="sm" variant="tonal" icon="terminal-2" onClick={() => navigateTo('/api-console')}>
							API Console
						</Button>
						<Button size="sm" icon="apps" onClick={() => navigateTo('/settings/apps')}>
							Manage Apps{appCount != null ? ` (${appCount})` : ''}
						</Button>
					</div>
				)}
			>
				<div className={styles.stack}>
					<Input
						label="Token Label"
						value={tokenName}
						onChange={setTokenName}
						placeholder="e.g. CLI Script, Backup Bot"
					/>
					<div className={styles.row}>
						<Button size="sm" onClick={() => setSelectedPerms(allPerms.filter((p) => p.startsWith('read:')))}>
							Read-only
						</Button>
						<Button size="sm" onClick={() => setSelectedPerms(allPerms)}>
							Select All ({allPerms.length})
						</Button>
						<Button size="sm" onClick={() => setSelectedPerms([])}>
							Clear
						</Button>
					</div>
					<Folder title={`Permissions (${selectedPerms.length} selected)`} icon="shield-lock">
						<div className={styles.splitGrid}>
							{allPerms.map((perm) => (
								<Checkbox
									key={perm}
									label={perm}
									checked={selectedPerms.includes(perm)}
									onChange={(checked) => togglePerm(perm, checked)}
								/>
							))}
						</div>
					</Folder>
					<div className={styles.row}>
						<Button
							variant="primary"
							icon="key"
							loading={generating}
							disabled={selectedPerms.length === 0}
							onClick={() => void generateToken()}
						>
							{tr(i18n.ts.generateAccessToken, 'Generate Access Token')}
						</Button>
					</div>

					{generatedToken && (
						<InfoBanner
							tone="success"
							actions={(
								<Button size="sm" icon="copy" onClick={() => copyTextWithToast(generatedToken, 'Token copied')}>
									{tr(i18n.ts.copy, 'Copy Token')}
								</Button>
							)}
						>
							<div className={styles.stackSm}>
								<strong>Copy this token now — it will not be shown again:</strong>
								<code className="_monospace">{generatedToken}</code>
							</div>
						</InfoBanner>
					)}
				</div>
			</SectionCard>

			<Folder title="Legacy Auth Session Exchange (auth/session/userkey)" icon="plug">
				<div className={styles.stack}>
					<Input label="App Secret" value={legacyAppSecret} onChange={setLegacyAppSecret} />
					<Input label="Session Token" value={legacySessionToken} onChange={setLegacySessionToken} />
					<div className={styles.row}>
						<Button
							variant="tonal"
							loading={exchanging}
							disabled={!legacyAppSecret.trim() || !legacySessionToken.trim()}
							onClick={() => void exchangeUserkey()}
						>
							Exchange Userkey
						</Button>
					</div>
					{exchangedToken && (
						<KeyValueRow label="Access Token" value={exchangedToken} monospace />
					)}
				</div>
			</Folder>
		</div>
	);
});

export const AppsSection = memo(() => {
	const { account: me } = useSession();
	const [tab, setTab] = useState<'tokens' | 'oauth'>('tokens');
	const [tokens, setTokens] = useState<IssuedTokenApp[]>([]);
	const [oauthApps, setOauthApps] = useState<AuthorizedOAuthApp[]>([]);
	const [loading, setLoading] = useState(true);
	const [busyId, setBusyId] = useState<string | null>(null);

	const loadApps = useCallback(async () => {
		setLoading(true);
		try {
			const [tokenList, authList] = await Promise.all([
				pakkiApi<IssuedTokenApp[]>('i/apps', { sort: '-lastUsedAt' }),
				pakkiApi<AuthorizedOAuthApp[]>('i/authorized-apps', { limit: 100, offset: 0, sort: 'desc' }),
			]);
			setTokens(Array.isArray(tokenList) ? tokenList : []);
			setOauthApps(Array.isArray(authList) ? authList : []);
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		if (!me) return;
		void loadApps();
	}, [me?.id, loadApps]);

	if (!me) return null;

	const revokeToken = async (item: IssuedTokenApp) => {
		const ok = await confirmDialog(`Revoke token "${item.name || item.id}"? Applications using it will stop working.`, 'Revoke Token');
		if (!ok) return;
		setBusyId(item.id);
		try {
			await pakkiApi('i/revoke-token', { tokenId: item.id });
			setTokens((prev) => prev.filter((t) => t.id !== item.id));
			showToast('Token revoked', 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusyId(null);
		}
	};

	return (
		<div className={styles.stack}>
			<Tabs<'tokens' | 'oauth'>
				value={tab}
				onChange={setTab}
				items={[
					{ key: 'tokens', label: tr(i18n.ts.installedApps, 'Access Tokens'), icon: 'key', badge: tokens.length },
					{ key: 'oauth', label: 'Authorized Apps', icon: 'apps', badge: oauthApps.length },
				]}
			/>

			<SectionCard
				title={tab === 'tokens' ? tr(i18n.ts.installedApps, 'Access Tokens') : 'Authorized OAuth Apps'}
				icon={tab === 'tokens' ? 'key' : 'apps'}
				actions={(
					<div className={styles.row}>
						<Button size="sm" icon="refresh" onClick={() => void loadApps()}>
							{tr(i18n.ts.reload, 'Refresh')}
						</Button>
						<Button size="sm" variant="tonal" icon="plus" onClick={() => navigateTo('/settings/api')}>
							New Token
						</Button>
					</div>
				)}
			>
				{loading ? (
					<CenterLoading />
				) : tab === 'tokens' ? (
					tokens.length === 0 ? (
						<span className={styles.mutedText}>{tr(i18n.ts.noData, 'No issued access tokens.')}</span>
					) : (
						<div className={styles.stack}>
							{tokens.map((item) => (
								<div key={item.id} className={styles.listCard}>
									<div className={styles.rowBetween}>
										<div className={styles.row}>
											<strong>{item.name || 'Unnamed Token'}</strong>
											<StatusBadge>{item.permission.length} scopes</StatusBadge>
										</div>
										<Button
											size="sm"
											variant="danger"
											icon="trash"
											loading={busyId === item.id}
											onClick={() => void revokeToken(item)}
										>
											Revoke
										</Button>
									</div>
									{item.description && <span className={styles.mutedText}>{item.description}</span>}
									<KeyValueRow label={tr(i18n.ts.installedDate, 'Created')} value={<TimeText time={item.createdAt} mode="detail" />} />
									{item.lastUsedAt && (
										<KeyValueRow label={tr(i18n.ts.lastUsedDate, 'Last used')} value={<TimeText time={item.lastUsedAt} mode="detail" />} />
									)}
									<Folder title={tr(i18n.ts.permission, 'Permissions')} summary={`${item.permission.length}`}>
										<span className={styles.mutedText}>{item.permission.join(', ') || 'None'}</span>
									</Folder>
								</div>
							))}
						</div>
					)
				) : oauthApps.length === 0 ? (
					<span className={styles.mutedText}>{tr(i18n.ts.noData, 'No authorized OAuth apps found.')}</span>
				) : (
					<div className={styles.stack}>
						{oauthApps.map((app) => (
							<div key={app.id} className={styles.listCard}>
								<div className={styles.rowBetween}>
									<strong>{app.name}</strong>
									<StatusBadge tone={app.isAuthorized !== false ? 'success' : 'neutral'}>
										{app.isAuthorized !== false ? 'Authorized' : 'Pending'}
									</StatusBadge>
								</div>
								{app.callbackUrl && <KeyValueRow label="Callback URL" value={app.callbackUrl} monospace />}
								<Folder title={tr(i18n.ts.permission, 'Scopes')} summary={`${app.permission.length}`}>
									<span className={styles.mutedText}>{app.permission.join(', ') || 'None'}</span>
								</Folder>
							</div>
						))}
					</div>
				)}
			</SectionCard>
		</div>
	);
});
