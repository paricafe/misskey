/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { signoutPakki } from '@/core/account-ops.js';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { commitPref, usePref } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { loadStoredAccounts, patchAccount, switchStoredAccount, useSession } from '@/core/session.js';
import type { PakkiStoredAccount } from '@/core/types.js';
import { TimeText } from '@/note/Primitives.js';
import { Button, CodeEditor, Folder, Input, SectionCard, requestAuthChallenge } from '@/ui/index.js';
import { CenterLoading, InfoBanner, KeyValueRow, StatusBadge, normalizeApiError } from '@/views/settings/helpers.js';
import styles from '@/views/settings/settings.module.scss';

export const AccountsSection = memo(() => {
	const { account: me } = useSession();
	const storedEntries = usePref('accounts');
	const [accounts, setAccounts] = useState<PakkiStoredAccount[]>([]);
	const [loading, setLoading] = useState(true);
	const [busyId, setBusyId] = useState<string | null>(null);

	const refreshList = useCallback(async () => {
		setLoading(true);
		try {
			const list = await loadStoredAccounts();
			setAccounts(list);
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void refreshList();
	}, [me?.id, storedEntries.length, refreshList]);

	const handleSwitch = async (acc: PakkiStoredAccount) => {
		setBusyId(acc.id);
		try {
			await switchStoredAccount(acc.host, acc.id, acc.needsSignin, acc.username);
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
			setBusyId(null);
		}
	};

	const unlinkStored = async (acc: PakkiStoredAccount) => {
		if (acc.isCurrent) return;
		const ok = await confirmDialog(
			pk(`确定从快捷切换列表中移除已保存账号 @${acc.username} 吗？`, `Remove saved account @${acc.username} from quick switch list?`, `保存済みアカウント @${acc.username} をクイック切替リストから削除しますか？`),
			tr(i18n.ts.remove, 'Remove Account'),
		);
		if (!ok) return;
		commitPref(
			'accounts',
			storedEntries.filter(([, entry]) => entry.id !== acc.id),
		);
		await refreshList();
	};

	return (
		<div className={styles.stack}>
			<SectionCard
				title={tr(i18n.ts.accounts, 'Saved Accounts')}
				icon="users"
				actions={(
					<div className={styles.row}>
						<Button size="sm" icon="login" onClick={() => navigateTo('/signin?add=1')}>
							{i18n.ts.existingAccount}
						</Button>
						<Button size="sm" variant="primary" icon="user-plus" onClick={() => navigateTo('/signup')}>
							{i18n.ts.createAccount}
						</Button>
					</div>
				)}
			>
				{loading ? (
					<CenterLoading />
				) : accounts.length === 0 ? (
					<span className={styles.mutedText}>
						{pk('此浏览器尚未保存其他账号。', 'No additional accounts stored on this browser.', 'このブラウザに保存されている他のアカウントはありません。')}
					</span>
				) : (
					<div className={styles.stackSm}>
						{accounts.map((acc) => (
							<div key={`${acc.host}:${acc.id}`} className={styles.listCard}>
								<div className={styles.listRow}>
									{acc.avatarUrl && (
										<img src={acc.avatarUrl} alt={acc.username} className={styles.smallAvatar} style={{ borderRadius: '999px' }} />
									)}
									<div className={styles.listRowMeta}>
										<span className={styles.listRowTitle}>
											{acc.name || acc.username}
										</span>
										<span className={styles.listRowSub}>
											@{acc.username} · {acc.host}
										</span>
									</div>
									<div className={styles.row}>
										{acc.isCurrent ? (
											<StatusBadge tone="success">{pk('当前使用', 'Active', '使用中')}</StatusBadge>
										) : (
											<>
												<Button
													size="sm"
													variant="primary"
													loading={busyId === acc.id}
													onClick={() => void handleSwitch(acc)}
												>
													{acc.needsSignin ? i18n.ts.login : tr(i18n.ts.switch, 'Switch')}
												</Button>
												<Button
													size="sm"
													variant="danger"
													icon="trash"
													iconOnly
													onClick={() => void unlinkStored(acc)}
												/>
											</>
										)}
									</div>
								</div>
							</div>
						))}
					</div>
				)}
			</SectionCard>
		</div>
	);
});

export const AccountInfoSection = memo(() => {
	const { account: me } = useSession();
	const [aliasInput, setAliasInput] = useState('');
	const [moveTarget, setMoveTarget] = useState('');
	const [busy, setBusy] = useState(false);

	if (!me) return null;

	const aliases = me.alsoKnownAs ?? [];

	const saveAliases = async (next: string[]) => {
		setBusy(true);
		try {
			const updated = await pakkiApi<Misskey.entities.MeDetailed>('i/update', { alsoKnownAs: next });
			patchAccount(updated);
			showToast(tr(i18n.ts.saved, 'Saved'), 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusy(false);
		}
	};

	const addAlias = () => {
		const trimmed = aliasInput.trim();
		if (!trimmed) return;
		if (aliases.includes(trimmed)) {
			showToast(pk('该别名已存在', 'Alias already added', 'このエイリアスは既に追加されています'), 'info');
			return;
		}
		setAliasInput('');
		void saveAliases([...aliases, trimmed]);
	};

	const moveAccount = async () => {
		const target = moveTarget.trim();
		if (!target) return;
		const ok = await confirmDialog(
			i18n.tsx._accountMigration.migrationConfirm({ account: target }),
			tr(i18n.ts._accountMigration.moveTo, 'Migrate Account'),
		);
		if (!ok) return;
		setBusy(true);
		try {
			await pakkiApi('i/move', { moveToAccount: target });
			showToast(pk('账号迁移已开始', 'Account migration started', 'アカウントの移行を開始しました'), 'success');
			setMoveTarget('');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusy(false);
		}
	};

	const deleteAccount = async () => {
		const ok = await confirmDialog(
			i18n.ts.deleteAccountConfirm,
			tr(i18n.ts._accountDelete.accountDelete, 'Delete Account'),
		);
		if (!ok) return;
		const auth = await requestAuthChallenge({
			title: tr(i18n.ts._accountDelete.accountDelete, 'Confirm Account Deletion'),
			message: pk('请输入密码和两步验证码以确认永久删除账号。', 'Enter your password and 2FA code to schedule permanent deletion.', 'アカウントの完全削除を実行するため、パスワードと二要素認証コードを入力してください。'),
		});
		if (auth.canceled) return;
		setBusy(true);
		try {
			await pakkiApi('i/delete-account', {
				password: auth.result.password,
				token: auth.result.token,
			});
			await signoutPakki();
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
			setBusy(false);
		}
	};

	return (
		<div className={styles.stack}>
			<SectionCard title={tr(i18n.ts.accountInfo, 'Account Overview')} icon="id">
				<div className={styles.stack}>
					<KeyValueRow label={pk('用户 ID', 'User ID', 'ユーザーID')} value={me.id} monospace />
					<KeyValueRow label={i18n.ts.username} value={`@${me.username}`} monospace />
					<KeyValueRow label={tr(i18n.ts.registeredDate, 'Created')} value={<TimeText time={me.createdAt} mode="detail" />} />
					<KeyValueRow label={`${i18n.ts.notes} / ${i18n.ts.following} / ${i18n.ts.followers}`} value={`${me.notesCount} / ${me.followingCount} / ${me.followersCount}`} />
					<KeyValueRow label={i18n.ts.roles} value={me.roles.map((r) => r.name).join(', ') || i18n.ts.default} />
					<Folder title={pk('原始账号 JSON', 'Raw Account JSON', 'アカウント JSON（生データ）')} icon="code">
						<CodeEditor language="json" readOnly value={JSON.stringify(me, null, 2)} minHeight={220} />
					</Folder>
				</div>
			</SectionCard>

			<SectionCard title={tr(i18n.ts._accountMigration.moveFrom, 'Account Aliases (alsoKnownAs)')} icon="switch-horizontal">
				<div className={styles.stack}>
					<InfoBanner icon="info-circle">
						{i18n.ts._accountMigration.moveFromDescription}
					</InfoBanner>
					<div className={styles.row}>
						<div style={{ flex: 1, minWidth: 220 }}>
							<Input
								value={aliasInput}
								onChange={setAliasInput}
								placeholder={pk('@olduser@old.server 或 https://...', '@olduser@old.server or https://...', '@olduser@old.server または https://...')}
								onEnter={addAlias}
							/>
						</div>
						<Button variant="primary" icon="plus" disabled={busy || !aliasInput.trim()} onClick={addAlias}>
							{tr(i18n.ts.add, 'Add Alias')}
						</Button>
					</div>
					{aliases.length > 0 && (
						<div className={styles.stackSm}>
							{aliases.map((alias) => (
								<div key={alias} className={styles.listCard}>
									<div className={styles.listRow}>
										<span className={`${styles.listRowTitle} _monospace`}>{alias}</span>
										<Button
											size="sm"
											variant="danger"
											icon="trash"
											disabled={busy}
											onClick={() => void saveAliases(aliases.filter((a) => a !== alias))}
										/>
									</div>
								</div>
							))}
						</div>
					)}
				</div>
			</SectionCard>

			<SectionCard title={tr(i18n.ts._accountMigration.moveTo, 'Move to Another Account')} icon="arrow-up-right">
				<div className={styles.stack}>
					<Input
						label={tr(i18n.ts._accountMigration.moveToLabel, 'Destination handle (@user@host)')}
						value={moveTarget}
						onChange={setMoveTarget}
						placeholder="@newname@new.instance"
					/>
					<div className={styles.row}>
						<Button variant="danger" icon="switch-horizontal" loading={busy} disabled={!moveTarget.trim()} onClick={() => void moveAccount()}>
							{i18n.ts._accountMigration.startMigration}
						</Button>
					</div>
				</div>
			</SectionCard>

			<SectionCard title={tr(i18n.ts._accountDelete.accountDelete, 'Danger Zone')} icon="alert-triangle">
				<div className={styles.stack}>
					<InfoBanner tone="error">
						{pk('删除账号将安排永久清除你的账号、帖文和网盘文件。', 'Account deletion schedules permanent removal of your account, notes, and Drive files.', 'アカウントを削除すると、アカウント・ノート・ドライブファイルが完全に削除されます。')}
					</InfoBanner>
					<div className={styles.row}>
						<Button variant="danger" icon="trash" loading={busy} onClick={() => void deleteAccount()}>
							{tr(i18n.ts._accountDelete.accountDelete, 'Delete Account Permanently')}
						</Button>
					</div>
				</div>
			</SectionCard>
		</div>
	);
});
