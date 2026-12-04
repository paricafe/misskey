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
			showToast('Enter a new password', 'info');
			return;
		}
		if (newPassword !== confirmPassword) {
			showToast(tr(i18n.ts.passwordNotMatched, 'Passwords do not match'), 'error');
			return;
		}
		const auth = await requestAuthChallenge({
			title: tr(i18n.ts.changePassword, 'Change Password'),
			message: 'Enter your current password to confirm the change.',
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
			showToast(tr(i18n.ts.passwordChanged, 'Password updated'), 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setSavingPassword(false);
		}
	};

	const regenerateToken = async () => {
		const ok = await confirmDialog(
			'Regenerating your account token invalidates all existing Web sessions and signs you out immediately.',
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
							label={tr(i18n.ts.retypePassword, 'Confirm Password')}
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
					<span className={styles.mutedText}>{tr(i18n.ts.noData, 'No recent sign-ins recorded.')}</span>
				) : (
					<div className={styles.stackSm}>
						{history.map((item) => {
							const ua = typeof item.headers?.['user-agent'] === 'string' ? item.headers['user-agent'] : '';
							return (
								<div key={item.id} className={styles.listCard}>
									<div className={styles.rowBetween}>
										<StatusBadge tone={item.success ? 'success' : 'error'}>
											{item.success ? 'Succeeded' : 'Failed'}
										</StatusBadge>
										<span className={styles.mutedText}>
											<TimeText time={item.createdAt} mode="detail" />
										</span>
									</div>
									<div className={styles.listRowMeta}>
										<span className={styles.listRowTitle}>{item.ip || 'Unknown IP'}</span>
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
						Regenerating your account token signs out all active browser sessions on this account.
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
