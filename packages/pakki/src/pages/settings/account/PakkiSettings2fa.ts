/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { pakkiI18n, renderPakkiTsxWithSlots } from '../../../core/runtime.js';
import { usePakkiAccountDetails, usePakkiSettingsBridge } from '../../../core/settings-context.js';
import { PakkiTime } from '../../../mfm/PakkiMfmLeafNodes.js';
import { PakkiModalWindow } from '../../../overlays/PakkiModalWindow.js';
import {
	pakkiAlert,
	pakkiApiWithDialog,
	pakkiConfirm,
	pakkiInputText,
	pakkiPromiseDialog,
} from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiFormSection, PakkiKeyValue } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import styles from './pakki-settings-account.module.scss';
import type * as Misskey from 'misskey-js';

export type PakkiSettings2faProps = {
	first?: boolean;
};

type SecurityKeyItem = NonNullable<Misskey.entities.MeDetailedOnly['securityKeysList']>[number];

type TotpWizardState = {
	data: Misskey.entities.I2faRegisterResponse;
	page: 0 | 1 | 2;
	token: string;
	qrSvg: string | null;
	backupCodes: string[];
	submitting: boolean;
};

function sanitizeSvgIntoHost(host: HTMLElement, rawSvg: string): void {
	host.innerHTML = '';
	if (!rawSvg) return;
	if (typeof window !== 'undefined' && typeof window.DOMParser === 'function') {
		try {
			const parsed = new window.DOMParser().parseFromString(rawSvg, 'image/svg+xml');
			const root = parsed.documentElement;
			if (root && root.tagName.toLowerCase() === 'svg') {
				for (const script of Array.from(root.querySelectorAll('script'))) {
					script.remove();
				}
				for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
					for (const attr of Array.from(el.attributes)) {
						if (attr.name.toLowerCase().startsWith('on')) {
							el.removeAttribute(attr.name);
						}
					}
				}
				host.appendChild(window.document.importNode(root, true));
				return;
			}
		} catch {
		}
	}
	if (rawSvg.trimStart().startsWith('<svg')) {
		host.innerHTML = rawSvg;
	}
}

export function PakkiSettings2fa({ first = false }: PakkiSettings2faProps) {
	const bridge = usePakkiSettingsBridge();
	const account = usePakkiAccountDetails();

	const [totpWizard, setTotpWizard] = useState<TotpWizardState | null>(null);
	const qrHostRef = useRef<HTMLDivElement | null>(null);

	const wizardUrl = totpWizard?.qrSvg === '' ? totpWizard.data.url : null;
	useEffect(() => {
		if (!wizardUrl) return;
		let cancelled = false;
		const finish = (qrSvg: string | null) => {
			if (cancelled) return;
			setTotpWizard((prev) => (prev && prev.data.url === wizardUrl ? { ...prev, qrSvg } : prev));
		};
		void bridge.renderQrCodeSvg(wizardUrl).then(finish, () => finish(null));
		return () => {
			cancelled = true;
		};
	}, [bridge, wizardUrl]);

	useLayoutEffect(() => {
		if (!qrHostRef.current || !totpWizard || totpWizard.page !== 0) return;
		sanitizeSvgIntoHost(qrHostRef.current, totpWizard.qrSvg ?? '');
	}, [totpWizard]);

	const startTotpRegistration = useCallback(async () => {
		const auth = await bridge.authenticate();
		if (auth.canceled) return;
		try {
			const data = await pakkiApiWithDialog<Misskey.entities.I2faRegisterResponse>('i/2fa/register', {
				password: auth.password,
				token: auth.token,
			});
			setTotpWizard({
				data,
				page: 0,
				token: '',
				qrSvg: '',
				backupCodes: [],
				submitting: false,
			});
		} catch {
		}
	}, [bridge]);

	const handleTotpVerify = useCallback(async () => {
		if (!totpWizard || totpWizard.submitting) return;
		const cleanToken = totpWizard.token.trim();
		if (!cleanToken) return;
		setTotpWizard((prev) => (prev ? { ...prev, submitting: true } : null));
		try {
			const res = await pakkiApiWithDialog<Misskey.entities.I2faDoneResponse>('i/2fa/done', {
				token: cleanToken,
			});
			bridge.account.updateLocally({
				twoFactorEnabled: true,
				twoFactorBackupCodesStock: 'full',
			});
			bridge.triggerConfetti({ duration: 3000 });
			setTotpWizard((prev) => (prev
				? {
					...prev,
					page: 2,
					backupCodes: Array.isArray(res?.backupCodes) ? res.backupCodes : [],
					submitting: false,
				}
				: null));
		} catch {
			setTotpWizard((prev) => (prev ? { ...prev, submitting: false } : null));
		}
	}, [bridge, totpWizard]);

	const handleUnregisterTotp = useCallback(async () => {
		const auth = await bridge.authenticate();
		if (auth.canceled) return;
		try {
			await pakkiApiWithDialog('i/2fa/unregister', {
				password: auth.password,
				token: auth.token,
			});
			bridge.account.updateLocally({
				twoFactorEnabled: false,
				usePasswordLessLogin: false,
			});
		} catch (err) {
			void pakkiAlert({
				type: 'error',
				text: err instanceof Error ? err.message : String(err),
			});
		}
	}, [bridge]);

	const handleRenewTotp = useCallback(async () => {
		const { canceled } = await pakkiConfirm({
			type: 'question',
			title: pakkiI18n.ts._2fa.renewTOTP,
			text: pakkiI18n.ts._2fa.renewTOTPConfirm,
			okText: pakkiI18n.ts._2fa.renewTOTPOk,
			cancelText: pakkiI18n.ts._2fa.renewTOTPCancel,
		});
		if (canceled) return;
		await startTotpRegistration();
	}, [startTotpRegistration]);

	const handleDownloadBackupCodes = useCallback(() => {
		if (!totpWizard || totpWizard.backupCodes.length === 0 || !account) return;
		const blob = new Blob([totpWizard.backupCodes.join('\n')], { type: 'text/plain' });
		const objectUrl = URL.createObjectURL(blob);
		const anchor = window.document.createElement('a');
		const hostPart = bridge.instanceInfo.hostname;
		const portPart = bridge.instanceInfo.port !== '' ? `_${bridge.instanceInfo.port}` : '';
		anchor.href = objectUrl;
		anchor.download = `${account.username}@${hostPart}${portPart}-2fa-backup-codes.txt`;
		anchor.click();
		URL.revokeObjectURL(objectUrl);
	}, [account, bridge.instanceInfo.hostname, bridge.instanceInfo.port, totpWizard]);

	const handleAddSecurityKey = useCallback(async () => {
		if (!account) return;
		const auth1 = await bridge.authenticate();
		if (auth1.canceled) return;

		let registrationOptions: unknown;
		try {
			registrationOptions = await pakkiApiWithDialog<Misskey.entities.I2faRegisterKeyResponse>('i/2fa/register-key', {
				password: auth1.password,
				token: auth1.token,
			});
		} catch {
			return;
		}

		const nameRes = await pakkiInputText({
			title: pakkiI18n.ts._2fa.registerSecurityKey,
			text: pakkiI18n.ts._2fa.securityKeyName,
			type: 'text',
			minLength: 1,
			maxLength: 30,
		});
		if (nameRes.canceled || !nameRes.result) return;

		let credential: unknown;
		try {
			credential = await pakkiPromiseDialog(
				bridge.webauthn.startRegistration(registrationOptions),
				pakkiI18n.ts._2fa.tapSecurityKey,
				() => {},
			);
		} catch {
			return;
		}
		if (!credential) return;

		const auth2 = await bridge.authenticate();
		if (auth2.canceled) return;

		try {
			const created = await pakkiApiWithDialog<Misskey.entities.I2faKeyDoneResponse>('i/2fa/key-done', {
				password: auth2.password,
				token: auth2.token,
				name: nameRes.result,
				credential,
			});
			const existingKeys = account.securityKeysList ?? [];
			const appended: SecurityKeyItem = {
				id: created?.id ?? `key-${Date.now()}`,
				name: created?.name ?? String(nameRes.result),
				lastUsed: new Date().toISOString(),
			};
			bridge.account.updateLocally({
				securityKeys: true,
				securityKeysList: [...existingKeys, appended],
			});
		} catch {
		}
	}, [account, bridge]);

	const handleRenameKey = useCallback(async (key: SecurityKeyItem) => {
		if (!account) return;
		const nameRes = await pakkiInputText({
			title: pakkiI18n.ts.rename,
			default: key.name,
			type: 'text',
			minLength: 1,
			maxLength: 30,
		});
		if (nameRes.canceled || !nameRes.result) return;
		try {
			await pakkiApiWithDialog('i/2fa/update-key', {
				name: nameRes.result,
				credentialId: key.id,
			});
			const nextList = (account.securityKeysList ?? []).map((item) =>
				item.id === key.id ? { ...item, name: String(nameRes.result) } : item,
			);
			bridge.account.updateLocally({ securityKeysList: nextList });
		} catch {
		}
	}, [account, bridge]);

	const handleRemoveKey = useCallback(async (key: SecurityKeyItem) => {
		if (!account) return;
		const confirmRes = await pakkiConfirm({
			type: 'question',
			title: pakkiI18n.ts._2fa.removeKey,
			text: pakkiI18n.tsx._2fa.removeKeyConfirm({ name: key.name }),
		});
		if (confirmRes.canceled) return;

		const auth = await bridge.authenticate();
		if (auth.canceled) return;

		try {
			await pakkiApiWithDialog('i/2fa/remove-key', {
				password: auth.password,
				token: auth.token,
				credentialId: key.id,
			});
			const nextList = (account.securityKeysList ?? []).filter((item) => item.id !== key.id);
			bridge.account.updateLocally({
				securityKeysList: nextList,
				securityKeys: nextList.length > 0,
				usePasswordLessLogin: nextList.length > 0 ? account.usePasswordLessLogin : false,
			});
		} catch {
		}
	}, [account, bridge]);

	const handleTogglePasswordLess = useCallback(async (next: boolean) => {
		try {
			await pakkiApiWithDialog('i/2fa/password-less', { value: next });
			bridge.account.updateLocally({ usePasswordLessLogin: next });
		} catch {
		}
	}, [bridge]);

	if (!account) return null;

	const securityKeysList = account.securityKeysList ?? [];
	const webauthnSupported = bridge.webauthn.isSupported();

	const renderStep1Text = () => {
		const aMarker = '__PAKKI_2FA_A__';
		const bMarker = '__PAKKI_2FA_B__';
		return h('div', null,
			renderPakkiTsxWithSlots(
				pakkiI18n.tsx._2fa.step1({ a: aMarker, b: bMarker }),
				{
					[aMarker]: h('a', { href: 'https://authy.com/', rel: 'noopener noreferrer', target: '_blank', className: '_link' }, 'Authy'),
					[bMarker]: h('a', { href: 'https://support.google.com/accounts/answer/1066447', rel: 'noopener noreferrer', target: '_blank', className: '_link' }, 'Google Authenticator'),
				},
			),
		);
	};

	const renderLastUsed = (lastUsed: string) => {
		const timeMarker = '__PAKKI_2FA_TIME__';
		return h('span', { className: styles.tabularNums },
			renderPakkiTsxWithSlots(
				pakkiI18n.tsx.lastUsedAt({ t: timeMarker }),
				{
					[timeMarker]: h(PakkiTime, { time: lastUsed }),
				},
			),
		);
	};

	return h(PakkiFormSection, {
		first,
		label: pakkiI18n.ts['2fa'],
	},
	h('div', { className: styles.sectionGapSm, 'data-pakki-2fa': 'true' },
		account.twoFactorEnabled && account.twoFactorBackupCodesStock === 'partial' && h(PakkiInfo, { warn: true },
			pakkiI18n.ts._2fa.backupCodeUsedWarning,
		),
		account.twoFactorEnabled && account.twoFactorBackupCodesStock === 'none' && h(PakkiInfo, { warn: true },
			pakkiI18n.ts._2fa.backupCodesExhaustedWarning,
		),
		h(PakkiFolder, {
			defaultOpen: true,
			icon: h('i', { className: 'ti ti-shield-lock', 'aria-hidden': true }),
			label: pakkiI18n.ts.totp,
			caption: pakkiI18n.ts.totpDescription,
			suffix: account.twoFactorEnabled
				? h('i', { className: `ti ti-check ${styles.inlineStatusOk}`, 'aria-hidden': true })
				: undefined,
		},
		account.twoFactorEnabled
			? h('div', { className: styles.sectionGapSm },
				h('div', null, pakkiI18n.ts._2fa.alreadyRegistered),
				securityKeysList.length > 0
					? h('div', { className: styles.sectionGapSm },
						h(PakkiButton, {
							dataTestId: '2fa-renew-totp',
							onClick: () => {
								void handleRenewTotp();
							},
						}, pakkiI18n.ts._2fa.renewTOTP),
						h(PakkiInfo, null, pakkiI18n.ts._2fa.whyTOTPOnlyRenew),
					)
					: h(PakkiButton, {
						danger: true,
						dataTestId: '2fa-unregister-totp',
						onClick: () => {
							void handleUnregisterTotp();
						},
					}, pakkiI18n.ts.unregister),
			)
			: h('div', { className: styles.sectionGapSm },
				h(PakkiButton, {
					primary: true,
					gradate: true,
					dataTestId: '2fa-register-totp',
					onClick: () => {
						void startTotpRegistration();
					},
				}, pakkiI18n.ts._2fa.registerTOTP),
				h('a', {
					href: 'https://misskey-hub.net/docs/for-users/stepped-guides/how-to-enable-2fa/',
					target: '_blank',
					rel: 'noopener noreferrer',
					className: '_link',
				}, h('i', { className: 'ti ti-help-circle', 'aria-hidden': true }), ' ', pakkiI18n.ts.learnMore),
			),
		),
		h(PakkiFolder, {
			icon: h('i', { className: 'ti ti-key', 'aria-hidden': true }),
			label: pakkiI18n.ts.securityKeyAndPasskey,
		},
		h('div', { className: styles.sectionGapSm },
			h(PakkiInfo, null, pakkiI18n.ts._2fa.securityKeyInfo),
			!webauthnSupported
				? h(PakkiInfo, { warn: true }, pakkiI18n.ts._2fa.securityKeyNotSupported)
				: !account.twoFactorEnabled
					? h(PakkiInfo, { warn: true }, pakkiI18n.ts._2fa.registerTOTPBeforeKey)
					: h('div', { className: styles.sectionGapSm },
						h(PakkiButton, {
							primary: true,
							dataTestId: '2fa-register-key',
							onClick: () => {
								void handleAddSecurityKey();
							},
						}, pakkiI18n.ts._2fa.registerSecurityKey),
						securityKeysList.map((key) => h(PakkiFolder, {
							key: key.id,
							label: key.name,
							suffix: renderLastUsed(key.lastUsed),
						},
						h('div', { className: styles.buttonRow },
							h(PakkiButton, {
								dataTestId: `2fa-rename-key-${key.id}`,
								onClick: () => {
									void handleRenameKey(key);
								},
							}, h('i', { className: 'ti ti-forms', 'aria-hidden': true }), ' ', pakkiI18n.ts.rename),
							h(PakkiButton, {
								danger: true,
								dataTestId: `2fa-remove-key-${key.id}`,
								onClick: () => {
									void handleRemoveKey(key);
								},
							}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' ', pakkiI18n.ts.unregister),
						),
						)),
					),
		),
		),
		h(PakkiSwitch, {
			checked: Boolean(account.usePasswordLessLogin),
			disabled: !account.twoFactorEnabled || securityKeysList.length === 0,
			label: pakkiI18n.ts.passwordLessLogin,
			caption: pakkiI18n.ts.passwordLessLoginDescription,
			onChange: (next) => {
				void handleTogglePasswordLess(next);
			},
		}),
	),
	totpWizard && h(PakkiModalWindow, {
		width: 500,
		height: 550,
		header: pakkiI18n.ts.setupOf2fa,
		onClose: () => setTotpWizard(null),
		onEsc: () => setTotpWizard(null),
		onClick: () => setTotpWizard(null),
	},
	totpWizard.page === 0 && h('div', { className: styles.qrWizardBody, 'data-pakki-2fa-step': '0' },
		h(PakkiInfo, null,
			h('a', {
				href: 'https://misskey-hub.net/docs/for-users/stepped-guides/how-to-enable-2fa/',
				target: '_blank',
				rel: 'noopener noreferrer',
				className: '_link',
			}, pakkiI18n.ts._2fa.moreDetailedGuideHere),
		),
		renderStep1Text(),
		h('div', null, pakkiI18n.ts._2fa.step2),
		totpWizard.qrSvg === null
			? h(PakkiButton, {
				dataTestId: '2fa-retry-qr',
				onClick: () => setTotpWizard((prev) => prev && { ...prev, qrSvg: '' }),
			}, pakkiI18n.ts.retry)
			: h('a', {
				href: totpWizard.data.url,
				className: styles.qrBox,
				'data-pakki-2fa-qr': 'true',
			}, h('div', { ref: qrHostRef })),
		h('div', { className: styles.buttonRowCenter },
			h(PakkiButton, {
				type: 'a',
				href: totpWizard.data.url,
				target: '_blank',
				rel: 'noopener noreferrer',
				inline: true,
				rounded: true,
			}, pakkiI18n.ts.launchApp),
		),
		h(PakkiKeyValue, {
			keyLabel: pakkiI18n.ts._2fa.step2Uri,
			value: totpWizard.data.url,
			copy: totpWizard.data.url,
		}),
		h('div', { className: styles.buttonRowCenter },
			h(PakkiButton, {
				rounded: true,
				onClick: () => setTotpWizard(null),
			}, pakkiI18n.ts.cancel),
			h(PakkiButton, {
				primary: true,
				rounded: true,
				gradate: true,
				dataTestId: '2fa-wizard-next-0',
				onClick: () => setTotpWizard((prev) => (prev ? { ...prev, page: 1 } : null)),
			}, pakkiI18n.ts.continue, ' ', h('i', { className: 'ti ti-arrow-right', 'aria-hidden': true })),
		),
	),
	totpWizard.page === 1 && h('div', { className: styles.qrWizardBody, 'data-pakki-2fa-step': '1' },
		h('div', null, pakkiI18n.ts._2fa.step3Title),
		h(PakkiInput, {
			value: totpWizard.token,
			autocomplete: 'one-time-code',
			inputmode: 'numeric',
			ariaLabel: pakkiI18n.ts._2fa.step3Title,
			onChange: (next) => setTotpWizard((prev) => (prev ? { ...prev, token: String(next) } : null)),
		}),
		h('div', null, pakkiI18n.ts._2fa.step3),
		h('div', { className: styles.buttonRowCenter },
			h(PakkiButton, {
				rounded: true,
				onClick: () => setTotpWizard((prev) => (prev ? { ...prev, page: 0 } : null)),
			}, h('i', { className: 'ti ti-arrow-left', 'aria-hidden': true }), ' ', pakkiI18n.ts.goBack),
			h(PakkiButton, {
				primary: true,
				rounded: true,
				gradate: true,
				wait: totpWizard.submitting,
				disabled: totpWizard.token.trim().length === 0,
				dataTestId: '2fa-wizard-verify',
				onClick: () => {
					void handleTotpVerify();
				},
			}, pakkiI18n.ts.continue, ' ', h('i', { className: 'ti ti-arrow-right', 'aria-hidden': true })),
		),
	),
	totpWizard.page === 2 && h('div', { className: styles.qrWizardBody, 'data-pakki-2fa-step': '2' },
		h('div', { className: styles.centerNote }, `${pakkiI18n.ts._2fa.setupCompleted}🎉`),
		h('div', { className: styles.centerNote }, pakkiI18n.ts._2fa.step4),
		h('div', { className: styles.boldNote }, pakkiI18n.ts._2fa.checkBackupCodesBeforeCloseThisWizard),
		h(PakkiFolder, {
			defaultOpen: true,
			icon: h('i', { className: 'ti ti-key', 'aria-hidden': true }),
			label: pakkiI18n.ts._2fa.backupCodes,
		},
		h('div', { className: styles.backupCodeList },
			h(PakkiInfo, { warn: true }, pakkiI18n.ts._2fa.backupCodesDescription),
			totpWizard.backupCodes.map((code, idx) => h(PakkiKeyValue, {
				key: `${code}-${idx}`,
				keyLabel: h('span', { className: styles.tabularNums }, `#${idx + 1}`),
				value: h('code', { className: '_monospace' }, code),
				copy: code,
			})),
			h(PakkiButton, {
				primary: true,
				rounded: true,
				gradate: true,
				onClick: handleDownloadBackupCodes,
			}, h('i', { className: 'ti ti-download', 'aria-hidden': true }), ' ', pakkiI18n.ts.download),
		),
		),
		h('div', { className: styles.buttonRowCenter },
			h(PakkiButton, {
				primary: true,
				rounded: true,
				gradate: true,
				dataTestId: '2fa-wizard-done',
				onClick: () => setTotpWizard(null),
			}, pakkiI18n.ts.done),
		),
	),
	),
	);
}
