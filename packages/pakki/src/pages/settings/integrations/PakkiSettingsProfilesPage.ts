/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { pakkiI18n } from '../../../core/runtime.js';
import {
	useOptionalPakkiSettingsBridge,
	usePakkiStoreValue,
} from '../../../core/settings-context.js';
import { pakkiAlert, pakkiSuccess } from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiFormSection } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import styles from './pakki-settings-integrations.module.scss';
import type { MouseEvent as ReactMouseEvent } from 'react';

type CloudBackupItem = {
	name: string;
};

export function PakkiSettingsProfilesPage() {
	const settingsBridge = useOptionalPakkiSettingsBridge();

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts._preferencesProfile.manageProfiles,
		icon: 'ti ti-settings-cog',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const [autoBackupEnabled, setAutoBackupEnabled] = usePakkiStoreValue<boolean>('enablePreferencesAutoCloudBackup', false);

	const [backups, setBackups] = useState<CloudBackupItem[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);
	const [reloadSeq, setReloadSeq] = useState(0);
	const [backingUp, setBackingUp] = useState(false);
	const [deletingName, setDeletingName] = useState<string | null>(null);

	useEffect(() => {
		if (!settingsBridge) {
			setBackups([]);
			setLoading(false);
			return undefined;
		}
		let cancelled = false;
		setLoading(true);
		setError(false);

		void settingsBridge.prefs.listCloudBackups().then((list) => {
			if (cancelled) return;
			setBackups(Array.isArray(list) ? list : []);
			setLoading(false);
		}).catch(() => {
			if (cancelled) return;
			setError(true);
			setLoading(false);
		});

		return () => {
			cancelled = true;
		};
	}, [reloadSeq, settingsBridge]);

	const handleOpenProfileMenu = useCallback((ev: ReactMouseEvent<HTMLElement>) => {
		const anchor = ev.currentTarget instanceof HTMLElement ? ev.currentTarget : null;
		settingsBridge?.prefs.openProfileMenu(anchor);
	}, [settingsBridge]);

	const handleToggleAutoBackup = useCallback(async (next: boolean) => {
		if (!settingsBridge) return;
		try {
			if (next) {
				await settingsBridge.prefs.enableAutoBackup();
			} else {
				await setAutoBackupEnabled(false);
			}
		} catch (err: unknown) {
			void pakkiAlert({
				type: 'error',
				title: pakkiI18n.ts.error,
				text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
			});
		}
	}, [setAutoBackupEnabled, settingsBridge]);

	const handleForceBackup = useCallback(async () => {
		if (!settingsBridge || backingUp) return;
		setBackingUp(true);
		try {
			await settingsBridge.prefs.forceCloudBackup();
			void pakkiSuccess();
			setReloadSeq((n) => n + 1);
		} catch (err: unknown) {
			void pakkiAlert({
				type: 'error',
				title: pakkiI18n.ts.error,
				text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
			});
		} finally {
			setBackingUp(false);
		}
	}, [backingUp, settingsBridge]);

	const handleDeleteBackup = useCallback(async (name: string) => {
		if (!settingsBridge || deletingName != null) return;
		setDeletingName(name);
		try {
			await settingsBridge.prefs.deleteCloudBackup(name);
			setBackups((prev) => prev.filter((item) => item.name !== name));
		} catch (err: unknown) {
			void pakkiAlert({
				type: 'error',
				title: pakkiI18n.ts.error,
				text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
			});
		} finally {
			setDeletingName(null);
		}
	}, [deletingName, settingsBridge]);

	return h('div', { className: styles.pageRoot, 'data-pakki-settings-page': 'profiles' },
		h(PakkiFormSection, {
			first: true,
			label: pakkiI18n.ts.preferencesProfile,
		},
		h('div', { className: styles.sectionStack },
			h('div', { className: styles.buttonRow },
				h(PakkiButton, {
					inline: true,
					dataTestId: 'profiles-open-menu-btn',
					onClick: handleOpenProfileMenu,
				}, h('i', { className: 'ti ti-settings-2', 'aria-hidden': true }), ' ', pakkiI18n.ts.preferencesProfile),
				h(PakkiButton, {
					primary: true,
					inline: true,
					wait: backingUp,
					dataTestId: 'profiles-force-backup-btn',
					onClick: () => {
						void handleForceBackup();
					},
				}, h('i', { className: 'ti ti-cloud-up', 'aria-hidden': true }), ' ', pakkiI18n.ts._preferencesBackup.forceBackup),
			),
			h(PakkiSwitch, {
				checked: Boolean(autoBackupEnabled),
				ariaLabel: pakkiI18n.ts._preferencesBackup.autoBackup,
				onChange: (next) => {
					void handleToggleAutoBackup(next);
				},
			}, pakkiI18n.ts._preferencesBackup.autoBackup),
		),
		),
		h(PakkiFormSection, {
			label: pakkiI18n.ts.preferencesBackups,
		},
		loading
			? h(PakkiLoading)
			: error
				? h(PakkiResult, { type: 'error' },
					h(PakkiButton, {
						primary: true,
						rounded: true,
						inline: true,
						onClick: () => setReloadSeq((n) => n + 1),
					}, pakkiI18n.ts.retry),
				)
				: backups.length === 0
					? h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.nothing })
					: h('div', { className: styles.tightStack },
						backups.map((backup) => h(PakkiFolder, {
							key: backup.name,
							defaultOpen: true,
							icon: h('i', { className: 'ti ti-cloud', 'aria-hidden': true }),
							label: backup.name,
						},
						h(PakkiButton, {
							danger: true,
							inline: true,
							wait: deletingName === backup.name,
							disabled: deletingName != null,
							dataTestId: `profile-backup-delete-${backup.name}`,
							onClick: () => {
								void handleDeleteBackup(backup.name);
							},
						}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' ', pakkiI18n.ts.delete),
						)),
					),
		),
	);
}
