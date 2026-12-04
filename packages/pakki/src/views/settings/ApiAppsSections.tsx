/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useState } from 'react';
import * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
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
		const name = tokenName.trim() || pk('Pakki 个人令牌', 'Pakki Personal Token', 'Pakki 個人トークン');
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
			showToast(pk('已生成访问令牌', 'Access token generated', 'アクセストークンを発行しました'), 'success');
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
			showToast(pk('已将会话兑换为访问令牌', 'Session exchanged for access token', 'セッションをアクセストークンに交換しました'), 'success');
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
							{pk('API 控制台', 'API Console', 'API コンソール')}
						</Button>
						<Button size="sm" icon="apps" onClick={() => navigateTo('/settings/apps')}>
							{i18n.ts.manageAccessTokens}{appCount != null ? ` (${appCount})` : ''}
						</Button>
					</div>
				)}
			>
				<div className={styles.stack}>
					<Input
						label={pk('令牌名称', 'Token Label', 'トークン名')}
						value={tokenName}
						onChange={setTokenName}
						placeholder={pk('例如：CLI 脚本、备份机器人', 'e.g. CLI Script, Backup Bot', '例: CLI スクリプト、バックアップ Bot')}
					/>
					<div className={styles.row}>
						<Button size="sm" onClick={() => setSelectedPerms(allPerms.filter((p) => p.startsWith('read:')))}>
							{pk('仅只读', 'Read-only', '読み取り専用')}
						</Button>
						<Button size="sm" onClick={() => setSelectedPerms(allPerms)}>
							{pk(`全选 (${allPerms.length})`, `Select All (${allPerms.length})`, `すべて選択 (${allPerms.length})`)}
						</Button>
						<Button size="sm" onClick={() => setSelectedPerms([])}>
							{pk('清空', 'Clear', 'クリア')}
						</Button>
					</div>
					<Folder title={pk(`权限（已选 ${selectedPerms.length} 项）`, `Permissions (${selectedPerms.length} selected)`, `権限（${selectedPerms.length}件選択中）`)} icon="shield-lock">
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
								<Button size="sm" icon="copy" onClick={() => copyTextWithToast(generatedToken, i18n.ts.copiedToClipboard)}>
									{tr(i18n.ts.copy, 'Copy Token')}
								</Button>
							)}
						>
							<div className={styles.stackSm}>
								<strong>{pk('请立即复制此令牌——关闭后将不再显示：', 'Copy this token now — it will not be shown again:', 'このトークンは再表示されないため、今すぐコピーしてください:')}</strong>
								<code className="_monospace">{generatedToken}</code>
							</div>
						</InfoBanner>
					)}
				</div>
			</SectionCard>

			<Folder title={pk('旧版认证会话兑换 (auth/session/userkey)', 'Legacy Auth Session Exchange (auth/session/userkey)', '旧認証セッション交換 (auth/session/userkey)')} icon="plug">
				<div className={styles.stack}>
					<Input label={pk('应用密钥 (App Secret)', 'App Secret', 'アプリシークレット')} value={legacyAppSecret} onChange={setLegacyAppSecret} />
					<Input label={pk('会话令牌 (Session Token)', 'Session Token', 'セッショントークン')} value={legacySessionToken} onChange={setLegacySessionToken} />
					<div className={styles.row}>
						<Button
							variant="tonal"
							loading={exchanging}
							disabled={!legacyAppSecret.trim() || !legacySessionToken.trim()}
							onClick={() => void exchangeUserkey()}
						>
							{pk('兑换 Userkey', 'Exchange Userkey', 'Userkey を交換')}
						</Button>
					</div>
					{exchangedToken && (
						<KeyValueRow label={i18n.ts.accessToken} value={exchangedToken} monospace />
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
		const ok = await confirmDialog(
			pk(
				`确定撤销令牌“${item.name || item.id}”吗？使用它的应用将停止工作。`,
				`Revoke token "${item.name || item.id}"? Applications using it will stop working.`,
				`トークン「${item.name || item.id}」を無効化しますか？使用中のアプリは動作しなくなります。`,
			),
			pk('撤销令牌', 'Revoke Token', 'トークンを無効化'),
		);
		if (!ok) return;
		setBusyId(item.id);
		try {
			await pakkiApi('i/revoke-token', { tokenId: item.id });
			setTokens((prev) => prev.filter((t) => t.id !== item.id));
			showToast(pk('已撤销令牌', 'Token revoked', 'トークンを無効化しました'), 'success');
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
					{ key: 'oauth', label: pk('已授权应用', 'Authorized Apps', '認可済みアプリ'), icon: 'apps', badge: oauthApps.length },
				]}
			/>

			<SectionCard
				title={tab === 'tokens' ? tr(i18n.ts.installedApps, 'Access Tokens') : pk('已授权 OAuth 应用', 'Authorized OAuth Apps', '認可済み OAuth アプリ')}
				icon={tab === 'tokens' ? 'key' : 'apps'}
				actions={(
					<div className={styles.row}>
						<Button size="sm" icon="refresh" onClick={() => void loadApps()}>
							{tr(i18n.ts.reload, 'Refresh')}
						</Button>
						<Button size="sm" variant="tonal" icon="plus" onClick={() => navigateTo('/settings/api')}>
							{pk('新建令牌', 'New Token', '新規トークン')}
						</Button>
					</div>
				)}
			>
				{loading ? (
					<CenterLoading />
				) : tab === 'tokens' ? (
					tokens.length === 0 ? (
						<span className={styles.mutedText}>
							{pk('尚未颁发任何访问令牌。', 'No issued access tokens.', '発行済みのアクセストークンはありません。')}
						</span>
					) : (
						<div className={styles.stack}>
							{tokens.map((item) => (
								<div key={item.id} className={styles.listCard}>
									<div className={styles.rowBetween}>
										<div className={styles.row}>
											<strong>{item.name || pk('未命名令牌', 'Unnamed Token', '名称未設定トークン')}</strong>
											<StatusBadge>{pk(`${item.permission.length} 项权限`, `${item.permission.length} scopes`, `${item.permission.length} 件の権限`)}</StatusBadge>
										</div>
										<Button
											size="sm"
											variant="danger"
											icon="trash"
											loading={busyId === item.id}
											onClick={() => void revokeToken(item)}
										>
											{pk('撤销', 'Revoke', '無効化')}
										</Button>
									</div>
									{item.description && <span className={styles.mutedText}>{item.description}</span>}
									<KeyValueRow label={tr(i18n.ts.installedDate, 'Created')} value={<TimeText time={item.createdAt} mode="detail" />} />
									{item.lastUsedAt && (
										<KeyValueRow label={tr(i18n.ts.lastUsedDate, 'Last used')} value={<TimeText time={item.lastUsedAt} mode="detail" />} />
									)}
									<Folder title={tr(i18n.ts.permission, 'Permissions')} summary={`${item.permission.length}`}>
										<span className={styles.mutedText}>{item.permission.join(', ') || i18n.ts.none}</span>
									</Folder>
								</div>
							))}
						</div>
					)
				) : oauthApps.length === 0 ? (
					<span className={styles.mutedText}>
						{pk('未找到已授权的 OAuth 应用。', 'No authorized OAuth apps found.', '認可済みの OAuth アプリはありません。')}
					</span>
				) : (
					<div className={styles.stack}>
						{oauthApps.map((app) => (
							<div key={app.id} className={styles.listCard}>
								<div className={styles.rowBetween}>
									<strong>{app.name}</strong>
									<StatusBadge tone={app.isAuthorized !== false ? 'success' : 'neutral'}>
										{app.isAuthorized !== false ? pk('已授权', 'Authorized', '認可済み') : pk('待处理', 'Pending', '保留中')}
									</StatusBadge>
								</div>
								{app.callbackUrl && <KeyValueRow label={pk('回调 URL', 'Callback URL', 'コールバック URL')} value={app.callbackUrl} monospace />}
								<Folder title={tr(i18n.ts.permission, 'Scopes')} summary={`${app.permission.length}`}>
									<span className={styles.mutedText}>{app.permission.join(', ') || i18n.ts.none}</span>
								</Folder>
							</div>
						))}
					</div>
				)}
			</SectionCard>
		</div>
	);
});
