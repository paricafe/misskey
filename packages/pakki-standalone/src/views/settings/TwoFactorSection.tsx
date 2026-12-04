/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useMemo, useState } from 'react';
import { qrcode } from 'etiket/qr';
import { startRegistration } from '@simplewebauthn/browser';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { confirmDialog, promptDialog, showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { getInstance, patchAccount, refreshCurrentAccount, useSession } from '@/core/session.js';
import { TimeText } from '@/note/Primitives.js';
import { Button, Input, SectionCard, Switch, requestAuthChallenge } from '@/ui/index.js';
import { InfoBanner, KeyValueRow, StatusBadge, copyTextWithToast, downloadTextFile, normalizeApiError } from '@/views/settings/helpers.js';
import styles from '@/views/settings/settings.module.scss';
import widgetStyles from '@/views/settings/settings-widgets.module.scss';

type TotpSetupPayload = {
	url: string;
	secret: string;
	label: string;
	issuer: string;
};

export const TwoFactorSection = memo(() => {
	const { account: me } = useSession();
	const instance = getInstance();
	const [busy, setBusy] = useState(false);
	const [totpSetup, setTotpSetup] = useState<TotpSetupPayload | null>(null);
	const [otpToken, setOtpToken] = useState('');
	const [backupCodes, setBackupCodes] = useState<string[] | null>(null);

	const qrSvg = useMemo(() => {
		if (!totpSetup?.url) return '';
		return qrcode(totpSetup.url, {
			size: 210,
			margin: 2,
			color: '#000000',
			background: '#ffffff',
		});
	}, [totpSetup?.url]);

	if (!me) return null;

	const keys = me.securityKeysList ?? [];

	const beginTotpSetup = async (isRenewal = false) => {
		if (isRenewal) {
			const confirmed = await confirmDialog(
				tr(i18n.ts._2fa.renewTOTPConfirm, 'Renewing TOTP replaces your existing secret and backup codes.'),
				tr(i18n.ts._2fa.renewTOTP, 'Renew 2FA Secret'),
			);
			if (!confirmed) return;
		}
		const auth = await requestAuthChallenge({
			title: tr(i18n.ts.setupOf2fa, 'Setup Two-Factor Authentication'),
			message: pk('请输入当前密码以生成新的 TOTP 密钥。', 'Enter your current password to generate a new TOTP secret.', '新しい TOTP シークレットを生成するため、現在のパスワードを入力してください。'),
		});
		if (auth.canceled) return;
		setBusy(true);
		try {
			const res = await pakkiApi<TotpSetupPayload>('i/2fa/register', {
				password: auth.result.password,
				token: auth.result.token,
			});
			setTotpSetup(res);
			setBackupCodes(null);
			setOtpToken('');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusy(false);
		}
	};

	const completeTotpSetup = async () => {
		const cleaned = otpToken.replace(/\s+/g, '');
		if (!cleaned) {
			showToast(pk('请输入 6 位验证码', 'Enter the 6-digit verification code', '6桁の確認コードを入力してください'), 'info');
			return;
		}
		setBusy(true);
		try {
			const res = await pakkiApi<{ backupCodes: string[] }>('i/2fa/done', { token: cleaned });
			setBackupCodes(res.backupCodes ?? []);
			setTotpSetup(null);
			setOtpToken('');
			await refreshCurrentAccount();
			showToast(tr(i18n.ts._2fa.setupCompleted, '2FA enabled! Save your backup codes.'), 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusy(false);
		}
	};

	const disableTotp = async () => {
		const confirmed = await confirmDialog(
			pk('关闭两步验证将移除 TOTP 保护，并取消已注册安全密钥的验证要求。', 'Disabling two-factor authentication removes TOTP protection and registered security keys requirement.', '二要素認証を無効にすると、TOTP 保護と登録済みセキュリティキーによる認証が解除されます。'),
			tr(i18n.ts.unregister, 'Disable 2FA'),
		);
		if (!confirmed) return;
		const auth = await requestAuthChallenge({
			title: tr(i18n.ts['2fa'], 'Disable Two-Factor Authentication'),
		});
		if (auth.canceled) return;
		setBusy(true);
		try {
			await pakkiApi('i/2fa/unregister', {
				password: auth.result.password,
				token: auth.result.token,
			});
			patchAccount({ twoFactorEnabled: false });
			setTotpSetup(null);
			setBackupCodes(null);
			await refreshCurrentAccount();
			showToast(pk('已关闭两步验证', 'Two-factor authentication disabled', '二要素認証を無効にしました'), 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusy(false);
		}
	};

	const registerPasskey = async () => {
		if (!me.twoFactorEnabled) {
			showToast(i18n.ts._2fa.registerTOTPBeforeKey, 'info');
			return;
		}
		const auth = await requestAuthChallenge({
			title: tr(i18n.ts._2fa.registerSecurityKey, 'Register Passkey / Security Key'),
		});
		if (auth.canceled) return;
		setBusy(true);
		try {
			const optionsJSON = await pakkiApi<Record<string, unknown>>('i/2fa/register-key', {
				password: auth.result.password,
				token: auth.result.token,
			});
			const keyName = await promptDialog({
				title: tr(i18n.ts._2fa.registerSecurityKey, 'Security Key Name'),
				text: tr(i18n.ts._2fa.securityKeyName, 'Enter a label for this key (e.g. Touch ID, YubiKey):'),
				defaultValue: 'Passkey',
			});
			if (!keyName || !keyName.trim()) return;
			const credential = await startRegistration({ optionsJSON: optionsJSON as never });
			try {
				await pakkiApi('i/2fa/key-done', {
					password: auth.result.password,
					token: auth.result.token,
					name: keyName.trim().slice(0, 30),
					credential,
				});
			} catch {
				const retryAuth = await requestAuthChallenge({
					title: pk('确认注册安全密钥', 'Confirm Security Key Registration', 'セキュリティキーの登録を確認'),
					message: pk('请重新输入密码和最新 TOTP 验证码以保存此密钥。', 'Re-enter your password and fresh TOTP code to save this key.', 'このキーを保存するため、パスワードと最新の確認コードを再入力してください。'),
				});
				if (retryAuth.canceled) return;
				await pakkiApi('i/2fa/key-done', {
					password: retryAuth.result.password,
					token: retryAuth.result.token,
					name: keyName.trim().slice(0, 30),
					credential,
				});
			}
			await refreshCurrentAccount();
			showToast(pk('Passkey 已注册', 'Passkey registered', 'パスキーを登録しました'), 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusy(false);
		}
	};

	const renamePasskey = async (keyId: string, currentName: string) => {
		const nextName = await promptDialog({
			title: tr(i18n.ts.rename, 'Rename Security Key'),
			defaultValue: currentName,
		});
		if (!nextName || !nextName.trim()) return;
		setBusy(true);
		try {
			await pakkiApi('i/2fa/update-key', {
				credentialId: keyId,
				name: nextName.trim().slice(0, 30),
			});
			await refreshCurrentAccount();
			showToast(tr(i18n.ts.saved, 'Saved'), 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusy(false);
		}
	};

	const removePasskey = async (keyId: string, name: string) => {
		const ok = await confirmDialog(i18n.tsx._2fa.removeKeyConfirm({ name }), tr(i18n.ts._2fa.removeKey, 'Remove Key'));
		if (!ok) return;
		const auth = await requestAuthChallenge({ title: tr(i18n.ts._2fa.removeKey, 'Remove Security Key') });
		if (auth.canceled) return;
		setBusy(true);
		try {
			await pakkiApi('i/2fa/remove-key', {
				password: auth.result.password,
				token: auth.result.token,
				credentialId: keyId,
			});
			await refreshCurrentAccount();
			showToast(pk('已移除安全密钥', 'Security key removed', 'セキュリティキーを削除しました'), 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusy(false);
		}
	};

	const togglePasswordless = async (value: boolean) => {
		setBusy(true);
		try {
			await pakkiApi('i/2fa/password-less', { value });
			patchAccount({ usePasswordLessLogin: value });
			showToast(tr(i18n.ts.saved, 'Saved'), 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className={styles.stack}>
			<SectionCard
				title={tr(i18n.ts['2fa'], 'Authenticator App (TOTP)')}
				icon="shield-lock"
				actions={(
					<StatusBadge tone={me.twoFactorEnabled ? 'success' : 'warn'}>
						{me.twoFactorEnabled ? i18n.ts.enabled : i18n.ts.disabled}
					</StatusBadge>
				)}
			>
				<div className={styles.stack}>
					<div className={styles.row}>
						{!me.twoFactorEnabled ? (
							<Button variant="primary" icon="qrcode" loading={busy} onClick={() => void beginTotpSetup(false)}>
								{tr(i18n.ts.setupOf2fa, 'Enable 2FA')}
							</Button>
						) : (
							<>
								<Button variant="tonal" icon="refresh" loading={busy} onClick={() => void beginTotpSetup(true)}>
									{tr(i18n.ts._2fa.renewTOTP, 'Renew Secret')}
								</Button>
								<Button variant="danger" icon="shield-off" loading={busy} onClick={() => void disableTotp()}>
									{tr(i18n.ts.unregister, 'Disable 2FA')}
								</Button>
							</>
						)}
					</div>

					{totpSetup && (
						<div className={styles.listCard}>
							<span className={styles.mutedText}>
								{tr(i18n.ts._2fa.step2, 'Scan this QR code in your authenticator app, then enter the 6-digit code below.')}
							</span>
							{qrSvg && <div className={widgetStyles.qrWrap} dangerouslySetInnerHTML={{ __html: qrSvg }} />}
							<KeyValueRow label={pk('密钥', 'Secret', 'シークレット')} value={totpSetup.secret} monospace />
							<div className={styles.row}>
								<Button size="sm" icon="copy" onClick={() => copyTextWithToast(totpSetup.secret, pk('已复制密钥', 'Secret copied', 'シークレットをコピーしました'))}>
									{pk('复制密钥', 'Copy Secret', 'シークレットをコピー')}
								</Button>
								<Button size="sm" icon="copy" onClick={() => copyTextWithToast(totpSetup.url, pk('已复制 URI', 'URI copied', 'URI をコピーしました'))}>
									{pk('复制 otpauth URI', 'Copy otpauth URI', 'otpauth URI をコピー')}
								</Button>
							</div>
							<Input
								label={tr(i18n.ts._2fa.step3Title, 'Verification Code')}
								value={otpToken}
								onChange={setOtpToken}
								inputMode="numeric"
								autoComplete="one-time-code"
								onEnter={() => void completeTotpSetup()}
							/>
							<div className={styles.row}>
								<Button variant="primary" icon="check" loading={busy} onClick={() => void completeTotpSetup()}>
									{tr(i18n.ts.continue, 'Verify & Enable')}
								</Button>
								<Button onClick={() => setTotpSetup(null)}>{tr(i18n.ts.cancel, 'Cancel')}</Button>
							</div>
						</div>
					)}

					{backupCodes && backupCodes.length > 0 && (
						<div className={styles.listCard}>
							<InfoBanner tone="warn">
								{tr(i18n.ts._2fa.backupCodesDescription, 'Store these one-time backup codes safely. They will not be shown again.')}
							</InfoBanner>
							<div className={widgetStyles.backupCodeGrid}>
								{backupCodes.map((code) => (
									<code key={code} className={widgetStyles.backupCodeItem}>{code}</code>
								))}
							</div>
							<div className={styles.row}>
								<Button size="sm" icon="copy" onClick={() => copyTextWithToast(backupCodes.join('\n'), pk('已复制备用代码', 'Backup codes copied', 'バックアップコードをコピーしました'))}>
									{pk('全部复制', 'Copy All', 'すべてコピー')}
								</Button>
								<Button
									size="sm"
									variant="primary"
									icon="download"
									onClick={() => downloadTextFile(`${me.username}-${instance.uri ?? 'misskey'}-2fa-backup-codes.txt`, backupCodes.join('\n'), 'text/plain')}
								>
									{tr(i18n.ts.download, 'Download TXT')}
								</Button>
							</div>
						</div>
					)}
				</div>
			</SectionCard>

			<SectionCard
				title={i18n.ts.securityKeyAndPasskey}
				icon="key"
				actions={(
					<Button size="sm" variant="primary" icon="plus" loading={busy} onClick={() => void registerPasskey()}>
						{tr(i18n.ts._2fa.registerSecurityKey, 'Add Passkey')}
					</Button>
				)}
			>
				<div className={styles.stack}>
					{!me.twoFactorEnabled && (
						<InfoBanner tone="default">
							{i18n.ts._2fa.registerTOTPBeforeKey}
						</InfoBanner>
					)}
					<Switch
						label={i18n.ts.passwordLessLoginDescription}
						checked={Boolean(me.usePasswordLessLogin)}
						disabled={busy || (!me.usePasswordLessLogin && keys.length === 0)}
						onChange={(next) => void togglePasswordless(next)}
					/>
					{keys.length === 0 ? (
						<span className={styles.mutedText}>
							{pk('尚未注册任何安全密钥或 Passkey。', 'No security keys or passkeys registered yet.', 'セキュリティキーやパスキーはまだ登録されていません。')}
						</span>
					) : (
						keys.map((key) => (
							<div key={key.id} className={styles.listCard}>
								<div className={styles.listRow}>
									<div className={styles.listRowMeta}>
										<span className={styles.listRowTitle}>{key.name}</span>
										<span className={styles.listRowSub}>
											{i18n.ts.lastUsedDate}: <TimeText time={key.lastUsed} mode="detail" />
										</span>
									</div>
									<div className={styles.row}>
										<Button size="sm" icon="pencil" disabled={busy} onClick={() => void renamePasskey(key.id, key.name)}>
											{tr(i18n.ts.rename, 'Rename')}
										</Button>
										<Button size="sm" variant="danger" icon="trash" disabled={busy} onClick={() => void removePasskey(key.id, key.name)}>
											{tr(i18n.ts.remove, 'Remove')}
										</Button>
									</div>
								</div>
							</div>
						))
					)}
				</div>
			</SectionCard>
		</div>
	);
});
