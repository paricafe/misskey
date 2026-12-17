/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { usePakkiAccountDetails, usePakkiSettingsBridge } from '../../../core/settings-context.js';
import { pakkiApiWithDialog } from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiDisableSection, PakkiFormSection } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import styles from './pakki-settings-account.module.scss';
import type * as Misskey from 'misskey-js';

export type PakkiSettingsEmailPageProps = {
	onNavigate?: (path: string) => void;
};

const EMAIL_NOTIFICATION_KEYS = [
	'mention',
	'reply',
	'quote',
	'follow',
	'receiveFollowRequest',
] as const;

type EmailNotificationKey = (typeof EMAIL_NOTIFICATION_KEYS)[number];

export function PakkiSettingsEmailPage(_props: PakkiSettingsEmailPageProps) {
	const bridge = usePakkiSettingsBridge();
	const account = usePakkiAccountDetails();

	const [emailAddress, setEmailAddress] = useState(() => account?.email ?? '');
	const [draftEmail, setDraftEmail] = useState(() => account?.email ?? '');
	const [receiveAnnouncementEmail, setReceiveAnnouncementEmail] = useState(() =>
		Boolean(account?.receiveAnnouncementEmail),
	);
	const [enabledTypes, setEnabledTypes] = useState<Set<EmailNotificationKey>>(() =>
		new Set(
			EMAIL_NOTIFICATION_KEYS.filter((key) => account?.emailNotificationTypes?.includes(key)),
		),
	);

	const syncedRef = useRef<string | null>(account?.id ?? null);
	useEffect(() => {
		const nextId = account?.id ?? null;
		if (nextId === syncedRef.current) return;
		syncedRef.current = nextId;
		setEmailAddress(account?.email ?? '');
		setDraftEmail(account?.email ?? '');
		setReceiveAnnouncementEmail(Boolean(account?.receiveAnnouncementEmail));
		setEnabledTypes(new Set(
			EMAIL_NOTIFICATION_KEYS.filter((key) => account?.emailNotificationTypes?.includes(key)),
		));
	}, [account]);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.email,
		icon: 'ti ti-mail',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const handleSaveEmail = useCallback(async (nextEmail: string) => {
		const trimmed = nextEmail.trim();
		const auth = await bridge.authenticate();
		if (auth.canceled) return;
		try {
			const updated = await pakkiApiWithDialog<Misskey.entities.MeDetailed>('i/update-email', {
				password: auth.password,
				token: auth.token,
				email: trimmed === '' ? null : trimmed,
			});
			setEmailAddress(updated?.email ?? (trimmed === '' ? '' : trimmed));
			setDraftEmail(updated?.email ?? (trimmed === '' ? '' : trimmed));
			if (updated && typeof updated === 'object') {
				bridge.account.replaceLocally(updated);
			} else {
				bridge.account.updateLocally({
					email: trimmed === '' ? null : trimmed,
					emailVerified: false,
				});
			}
		} catch {
		}
	}, [bridge]);

	const handleToggleAnnouncementEmail = useCallback((next: boolean) => {
		setReceiveAnnouncementEmail(next);
		void pakkiApi<Misskey.entities.MeDetailed>('i/update', {
			receiveAnnouncementEmail: next,
		}).then((res) => {
			bridge.account.updateLocally({
				receiveAnnouncementEmail: res?.receiveAnnouncementEmail ?? next,
			});
		}).catch(() => {});
	}, [bridge]);

	const handleToggleEmailNotificationType = useCallback((key: EmailNotificationKey, next: boolean) => {
		const nextSet = new Set(enabledTypes);
		if (next) {
			nextSet.add(key);
		} else {
			nextSet.delete(key);
		}
		setEnabledTypes(nextSet);
		const nextList = EMAIL_NOTIFICATION_KEYS.filter((item) => nextSet.has(item));
		void pakkiApi<Misskey.entities.MeDetailed>('i/update', {
			emailNotificationTypes: nextList,
		}).then((res) => {
			bridge.account.updateLocally({
				emailNotificationTypes: res?.emailNotificationTypes ?? nextList,
			});
		}).catch(() => {});
	}, [bridge, enabledTypes]);

	if (!account) {
		return h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.signinRequired });
	}

	const enableEmail = bridge.instanceInfo.enableEmail;
	const statusCaption = account.email && !account.emailVerified
		? h('span', { 'data-pakki-keep-caption': 'true' }, pakkiI18n.ts.verificationEmailSent)
		: (draftEmail === account.email && account.emailVerified)
			? h('span', { 'data-pakki-keep-caption': 'true' },
				h('i', { className: `ti ti-check ${styles.inlineStatusOk}`, 'aria-hidden': true }),
				' ',
				pakkiI18n.ts.emailVerified,
			)
			: undefined;

	return h('div', { className: styles.pageRoot, 'data-pakki-settings-page': 'email' },
		!enableEmail && h(PakkiInfo, null, pakkiI18n.ts.emailNotSupported),
		h(PakkiDisableSection, { disabled: !enableEmail },
			h('div', { className: styles.pageRoot },
				h(PakkiFormSection, {
					first: true,
					label: pakkiI18n.ts.emailAddress,
				},
				h(PakkiInput, {
					type: 'email',
					value: emailAddress,
					manualSave: true,
					prefix: h('i', { className: 'ti ti-mail', 'aria-hidden': true }),
					caption: statusCaption,
					onInputEvent: (ev) => setDraftEmail(ev.target.value),
					onChange: (next) => {
						const val = String(next);
						setEmailAddress(val);
						setDraftEmail(val);
						void handleSaveEmail(val);
					},
				}),
				),
				h(PakkiFormSection, null,
					h(PakkiSwitch, {
						checked: receiveAnnouncementEmail,
						label: pakkiI18n.ts.receiveAnnouncementFromInstance,
						onChange: handleToggleAnnouncementEmail,
					}),
				),
				h(PakkiFormSection, {
					label: pakkiI18n.ts.emailNotification,
				},
				h('div', { className: styles.sectionGapSm },
					EMAIL_NOTIFICATION_KEYS.map((key) => {
						const labelMap = pakkiI18n.ts._notification._types as Record<string, string>;
						return h(PakkiSwitch, {
							key,
							checked: enabledTypes.has(key),
							label: labelMap[key] ?? key,
							onChange: (next) => handleToggleEmailNotificationType(key, next),
						});
					}),
				),
				),
			),
		),
	);
}
