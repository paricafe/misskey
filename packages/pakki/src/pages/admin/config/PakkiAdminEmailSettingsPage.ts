/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useState } from 'react';
import { useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { pakkiApiWithDialog, pakkiInputText } from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFormSection, PakkiFormSplit } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiInstanceMeta } from '../../shared/use-pakki-instance-meta.js';
import { PakkiSearchMarker } from '../../settings/shell/PakkiSearchMarker.js';
import {
	normalizeNullableNumber,
	renderAdminLoadFallback,
	useAdminMeta,
	useRefreshInstanceMeta,
} from './admin-config-helpers.js';
import styles from './pakki-admin-config.module.scss';
import type * as Misskey from 'misskey-js';

type EmailSettingsState = {
	enableEmail: boolean;
	email: string | null;
	smtpSecure: boolean;
	smtpHost: string | null;
	smtpPort: number | null;
	smtpUser: string | null;
	smtpPass: string | null;
};

function normalizeSettingValue(value: unknown): unknown {
	if (value === '' || (typeof value === 'number' && Number.isNaN(value))) return null;
	return value;
}

function EmailSettingsLoadedView({ meta }: { meta: Misskey.entities.AdminMetaResponse }) {
	const snapshot = useOptionalPakkiSnapshot();
	const { meta: instanceMeta } = usePakkiInstanceMeta();
	const refreshInstanceMeta = useRefreshInstanceMeta();

	const initialSettings: EmailSettingsState = {
		enableEmail: meta.enableEmail,
		email: meta.email,
		smtpSecure: meta.smtpSecure,
		smtpHost: meta.smtpHost,
		smtpPort: meta.smtpPort,
		smtpUser: meta.smtpUser,
		smtpPass: meta.smtpPass,
	};

	const [enableEmail, setEnableEmail] = useState(initialSettings.enableEmail);
	const [email, setEmail] = useState<string | null>(initialSettings.email);
	const [smtpSecure, setSmtpSecure] = useState(initialSettings.smtpSecure);
	const [smtpHost, setSmtpHost] = useState<string | null>(initialSettings.smtpHost);
	const [smtpPort, setSmtpPort] = useState<number | null>(initialSettings.smtpPort);
	const [smtpUser, setSmtpUser] = useState<string | null>(initialSettings.smtpUser);
	const [smtpPass, setSmtpPass] = useState<string | null>(initialSettings.smtpPass);
	const [savedSettings, setSavedSettings] = useState<EmailSettingsState>(initialSettings);
	const [saving, setSaving] = useState(false);

	const currentSettings: EmailSettingsState = {
		enableEmail,
		email,
		smtpSecure,
		smtpHost,
		smtpPort,
		smtpUser,
		smtpPass,
	};

	const hasUnsavedChanges = (Object.keys(currentSettings) as (keyof EmailSettingsState)[]).some(
		(key) => normalizeSettingValue(currentSettings[key]) !== normalizeSettingValue(savedSettings[key]),
	);

	const canTestEmail = !hasUnsavedChanges
		&& savedSettings.enableEmail
		&& (savedSettings.smtpHost ?? '').trim() !== '';

	const save = useCallback(async () => {
		if (saving) return;
		const snapshotToSave: EmailSettingsState = {
			enableEmail,
			email,
			smtpSecure,
			smtpHost,
			smtpPort,
			smtpUser,
			smtpPass,
		};
		setSaving(true);
		try {
			await pakkiApiWithDialog('admin/update-meta', snapshotToSave);
			setSavedSettings(snapshotToSave);
			await refreshInstanceMeta();
		} catch {
			// Error dialog is already presented by pakkiApiWithDialog.
		} finally {
			setSaving(false);
		}
	}, [
		email,
		enableEmail,
		refreshInstanceMeta,
		saving,
		smtpHost,
		smtpPass,
		smtpPort,
		smtpSecure,
		smtpUser,
	]);

	const testEmail = useCallback(async () => {
		const { canceled, result: destination } = await pakkiInputText({
			title: pakkiI18n.ts.recipient,
			type: 'email',
			default: instanceMeta?.maintainerEmail ?? snapshot?.maintainerEmail ?? meta.maintainerEmail ?? '',
			placeholder: 'test@example.com',
			minLength: 1,
		});
		if (canceled || destination == null) return;
		try {
			await pakkiApiWithDialog('admin/send-email', {
				to: destination,
				subject: pakkiI18n.ts._pakki.adminTestEmail,
				text: pakkiI18n.ts._pakki.adminTestBody,
			});
		} catch {
			// Error dialog is already presented by pakkiApiWithDialog.
		}
	}, [instanceMeta?.maintainerEmail, meta.maintainerEmail, snapshot?.maintainerEmail]);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.emailServer,
		icon: 'ti ti-mail',
	}), []);

	const footerNode = h('div', { className: styles.stickyFooter },
		h('div', { className: `_spacer ${styles.footerSpacer}` },
			h('div', { className: '_buttons' },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					wait: saving,
					dataTestId: 'email-save-btn',
					onClick: () => {
						void save();
					},
				}, h('i', { className: 'ti ti-check', 'aria-hidden': true }), ' ', pakkiI18n.ts.save),
				h(PakkiButton, {
					rounded: true,
					disabled: !canTestEmail,
					dataTestId: 'email-test-btn',
					onClick: () => {
						void testEmail();
					},
				}, h('i', { className: 'ti ti-send', 'aria-hidden': true }), ' ', pakkiI18n.ts.testEmail),
			),
		),
	);

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: [],
		footer: footerNode,
	},
	h('div', {
		className: `_spacer ${styles.pageSpacer}`,
		'data-pakki-admin-page': 'email-settings',
	},
	h(PakkiSearchMarker, {
		path: '/admin/email-settings',
		label: pakkiI18n.ts.emailServer,
		keywords: ['email'],
		icon: 'ti ti-mail',
	},
	h('div', { className: '_gaps_m' },
		h(PakkiSearchMarker, null,
			h(PakkiSwitch, {
				checked: enableEmail,
				label: `${pakkiI18n.ts.enableEmail} (${pakkiI18n.ts.recommended})`,
				caption: pakkiI18n.ts.emailConfigInfo,
				onChange: setEnableEmail,
			}),
		),
		enableEmail && [
			h(PakkiSearchMarker, { key: 'email' },
				h(PakkiInput, {
					type: 'email',
					value: email,
					label: pakkiI18n.ts.emailAddress,
					onChange: (next) => setEmail(String(next ?? '')),
				}),
			),
			h(PakkiSearchMarker, { key: 'smtp' },
				h(PakkiFormSection, {
					label: pakkiI18n.ts.smtpConfig,
				},
				h('div', { className: '_gaps_m' },
					h(PakkiFormSplit, { minWidth: 280, className: styles.splitMobileSafe },
						h(PakkiSearchMarker, null,
							h(PakkiInput, {
								value: smtpHost,
								label: pakkiI18n.ts.smtpHost,
								onChange: (next) => setSmtpHost(String(next ?? '')),
							}),
						),
						h(PakkiSearchMarker, null,
							h(PakkiInput, {
								type: 'number',
								value: smtpPort,
								label: pakkiI18n.ts.smtpPort,
								onChange: (next) => setSmtpPort(normalizeNullableNumber(next)),
							}),
						),
					),
					h(PakkiFormSplit, { minWidth: 280, className: styles.splitMobileSafe },
						h(PakkiSearchMarker, null,
							h(PakkiInput, {
								value: smtpUser,
								label: pakkiI18n.ts.smtpUser,
								onChange: (next) => setSmtpUser(String(next ?? '')),
							}),
						),
						h(PakkiSearchMarker, null,
							h(PakkiInput, {
								type: 'password',
								autocomplete: 'new-password',
								value: smtpPass,
								label: pakkiI18n.ts.smtpPass,
								onChange: (next) => setSmtpPass(String(next ?? '')),
							}),
						),
					),
					h(PakkiInfo, null, pakkiI18n.ts.emptyToDisableSmtpAuth),
					h(PakkiSearchMarker, null,
						h(PakkiSwitch, {
							checked: smtpSecure,
							label: pakkiI18n.ts.smtpSecure,
							caption: pakkiI18n.ts.smtpSecureInfo,
							onChange: setSmtpSecure,
						}),
					),
				),
				),
			),
		],
	),
	),
	),
	);
}

export function PakkiAdminEmailSettingsPage() {
	const { meta, loading, error, reload } = useAdminMeta();

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.emailServer,
		icon: 'ti ti-mail',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const fallback = renderAdminLoadFallback({ loading, error, onRetry: reload });
	if (fallback || !meta) {
		return h(PakkiPageWithHeader, {
			metadata,
			tabs: [],
		},
		h('div', {
			className: `_spacer ${styles.pageSpacer}`,
			'data-pakki-admin-page': 'email-settings',
		},
		h(PakkiSearchMarker, {
			path: '/admin/email-settings',
			label: pakkiI18n.ts.emailServer,
			keywords: ['email'],
			icon: 'ti ti-mail',
		}, fallback),
		),
		);
	}

	return h(EmailSettingsLoadedView, { meta });
}
