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
import { useSession } from '@/core/session.js';
import { TimeText } from '@/note/Primitives.js';
import { Button, Input, SectionCard, requestAuthChallenge } from '@/ui/index.js';
import { CenterLoading, InfoBanner, StatusBadge, normalizeApiError } from '@/views/settings/helpers.js';
import { TwoFactorSection } from '@/views/settings/TwoFactorSection.js';
import styles from '@/views/settings/settings.module.scss';

export const SecuritySection = memo(() => {
	const { account: me } = useSession();
	const [newPassword, setNewPassword] = useState('');
	const [confirmPassword, setConfirmPassword] = useState('');
	const [savingPassword, setSavingPassword] = useState(false);
	const [regenerating, setRegenerating] = useState(false);
	const [history, setHistory] = useState<Misskey.entities.Signin[]>([]);
	const [loadingHistory, setLoadingHistory] = useState(true);

	const loadHistory = useCallback(async () => {
		setLoadingHistory(true);
		try {
			const res = await pakkiApi<Misskey.entities.Signin[]>('i/signin-history', { limit: 20 });
			setHistory(Array.isArray(res) ? res : []);
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setLoadingHistory(false);
		}
	}, []);

	useEffect(() => {
		if (!me) return;
		void loadHistory();
	}, [me?.id, loadHistory]);

	if (!me) return null;

	const changePassword = async () => {
		if (!newPassword) {
			showToast(pk('请输入新密码', 'Enter a new password', '新しいパスワードを入力してください'), 'info');
			return;
		}
		if (newPassword !== confirmPassword) {
			showToast(tr(i18n.ts.passwordNotMatched, 'Passwords do not match'), 'error');
			return;
		}
		const auth = await requestAuthChallenge({
			title: tr(i18n.ts.changePassword, 'Change Password'),
			message: pk('请输入当前密码以确认修改。', 'Enter your current password to confirm the change.', '変更を確定するため現在のパスワードを入力してください。'),
		});
		if (auth.canceled) return;
		setSavingPassword(true);
		try {
			await pakkiApi('i/change-password', {
				currentPassword: auth.result.password,
				newPassword,
				token: auth.result.token,
			});
			setNewPassword('');
			setConfirmPassword('');
			showToast(pk('密码已更新', 'Password updated', 'パスワードを更新しました'), 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setSavingPassword(false);
		}
	};

	const regenerateToken = async () => {
		const ok = await confirmDialog(
			i18n.ts.regenerateLoginTokenDescription,
			tr(i18n.ts.regenerateLoginToken, 'Regenerate Session Token'),
		);
		if (!ok) return;
		const auth = await requestAuthChallenge({
			title: tr(i18n.ts.regenerateLoginToken, 'Regenerate Session Token'),
		});
		if (auth.canceled) return;
		setRegenerating(true);
		try {
			await pakkiApi('i/regenerate-token', { password: auth.result.password });
			await signoutPakki();
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
			setRegenerating(false);
		}
	};

	return (
		<div className={styles.stack}>
			<SectionCard title={tr(i18n.ts.changePassword, 'Password')} icon="lock">
				<div className={styles.stack}>
					<div className={styles.splitGrid}>
						<Input
							label={tr(i18n.ts.newPassword, 'New Password')}
							type="password"
							value={newPassword}
							onChange={setNewPassword}
						/>
						<Input
							label={i18n.ts.newPasswordRetype}
							type="password"
							value={confirmPassword}
							onChange={setConfirmPassword}
							onEnter={() => void changePassword()}
						/>
					</div>
					<div className={styles.row}>
						<Button variant="primary" icon="check" loading={savingPassword} onClick={() => void changePassword()}>
							{tr(i18n.ts.changePassword, 'Update Password')}
						</Button>
					</div>
				</div>
			</SectionCard>

			<TwoFactorSection />

			<SectionCard
				title={tr(i18n.ts.signinHistory, 'Sign-in History')}
				icon="history"
				actions={(
					<Button size="sm" icon="refresh" onClick={() => void loadHistory()}>
						{tr(i18n.ts.reload, 'Refresh')}
					</Button>
				)}
			>
				{loadingHistory ? (
					<CenterLoading />
				) : history.length === 0 ? (
					<span className={styles.mutedText}>
						{pk('暂无近期登录记录。', 'No recent sign-ins recorded.', '最近のログイン履歴はありません。')}
					</span>
				) : (
					<div className={styles.stackSm}>
						{history.map((item) => {
							const ua = typeof item.headers?.['user-agent'] === 'string' ? item.headers['user-agent'] : '';
							return (
								<div key={item.id} className={styles.listCard}>
									<div className={styles.rowBetween}>
										<StatusBadge tone={item.success ? 'success' : 'error'}>
											{item.success ? pk('成功', 'Succeeded', '成功') : pk('失败', 'Failed', '失敗')}
										</StatusBadge>
										<span className={styles.mutedText}>
											<TimeText time={item.createdAt} mode="detail" />
										</span>
									</div>
									<div className={styles.listRowMeta}>
										<span className={styles.listRowTitle}>{item.ip || pk('未知 IP', 'Unknown IP', '不明な IP')}</span>
										{ua && <span className={styles.listRowSub}>{ua}</span>}
									</div>
								</div>
							);
						})}
					</div>
				)}
			</SectionCard>

			<SectionCard title={tr(i18n.ts.regenerateLoginToken, 'Session Token')} icon="key">
				<div className={styles.stack}>
					<InfoBanner tone="warn">
						{i18n.ts.regenerateLoginTokenDescription}
					</InfoBanner>
					<div className={styles.row}>
						<Button variant="danger" icon="refresh" loading={regenerating} onClick={() => void regenerateToken()}>
							{tr(i18n.ts.regenerateLoginToken, 'Regenerate Token & Sign Out')}
						</Button>
					</div>
				</div>
			</SectionCard>
		</div>
	);
});
