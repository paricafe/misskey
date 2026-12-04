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
			message: 'Enter your current password to generate a new TOTP secret.',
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
			showToast('Enter the 6-digit verification code', 'info');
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
			'Disabling two-factor authentication removes TOTP protection and registered security keys requirement.',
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
			showToast('Two-factor authentication disabled', 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusy(false);
		}
	};

	const registerPasskey = async () => {
		if (!me.twoFactorEnabled) {
			showToast('Enable TOTP two-factor authentication first before adding Passkeys.', 'info');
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
					title: 'Confirm Security Key Registration',
					message: 'Re-enter your password and fresh TOTP code to save this key.',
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
			showToast('Passkey registered', 'success');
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
		const ok = await confirmDialog(`Remove security key "${name}"?`, tr(i18n.ts._2fa.removeKey, 'Remove Key'));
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
			showToast('Security key removed', 'success');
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
						{me.twoFactorEnabled ? tr(i18n.ts.enabled, 'Enabled') : 'Disabled'}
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
							<KeyValueRow label="Secret" value={totpSetup.secret} monospace />
							<div className={styles.row}>
								<Button size="sm" icon="copy" onClick={() => copyTextWithToast(totpSetup.secret, 'Secret copied')}>
									Copy Secret
								</Button>
								<Button size="sm" icon="copy" onClick={() => copyTextWithToast(totpSetup.url, 'URI copied')}>
									Copy otpauth URI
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
								<Button size="sm" icon="copy" onClick={() => copyTextWithToast(backupCodes.join('\n'), 'Backup codes copied')}>
									Copy All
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
				title="Passkeys & Security Keys"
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
							Enable Authenticator 2FA above before adding hardware security keys or passkeys.
						</InfoBanner>
					)}
					<Switch
						label="Allow passwordless sign-in with Passkey"
						checked={Boolean(me.usePasswordLessLogin)}
						disabled={busy || (!me.usePasswordLessLogin && keys.length === 0)}
						onChange={(next) => void togglePasswordless(next)}
					/>
					{keys.length === 0 ? (
						<span className={styles.mutedText}>No security keys or passkeys registered yet.</span>
					) : (
						keys.map((key) => (
							<div key={key.id} className={styles.listCard}>
								<div className={styles.listRow}>
									<div className={styles.listRowMeta}>
										<span className={styles.listRowTitle}>{key.name}</span>
										<span className={styles.listRowSub}>
											Last used: <TimeText time={key.lastUsed} mode="detail" />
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
