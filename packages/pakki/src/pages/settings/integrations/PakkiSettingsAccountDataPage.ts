/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import {
	useOptionalPakkiSettingsBridge,
	usePakkiAccountDetails,
} from '../../../core/settings-context.js';
import { selectFile } from '../../../drive/drive-launchers.js';
import { getDefaultPakkiDriveLaunchers } from '../../../drive/drive-types.js';
import { pakkiAlert, pakkiApiWithDialog, pakkiConfirm } from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiRadios } from '../../../ui/PakkiRadios.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import styles from './pakki-settings-integrations.module.scss';
import type { PakkiRadiosOption } from '../../../ui/PakkiRadios.js';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';

type NoteImportType = 'Misskey' | 'Mastodon' | 'Twitter' | 'Instagram' | 'Facebook';

const NOTE_TYPE_OPTIONS: readonly PakkiRadiosOption<NoteImportType>[] = [
	{ value: 'Misskey', label: 'Misskey/Firefish' },
	{ value: 'Mastodon', label: 'Mastodon/Pleroma/Akkoma' },
	{ value: 'Twitter', label: 'Twitter' },
	{ value: 'Instagram', label: 'Instagram' },
	{ value: 'Facebook', label: 'Facebook' },
];

type SimpleArchiveSpec = {
	id: string;
	icon: string;
	label: string;
	exportEndpoint: string;
	importEndpoint?: string;
	canImport?: boolean;
};

function ArchiveSectionCard({
	icon,
	label,
	exportTestId,
	importTestId,
	onExport,
	onImport,
	canImport = false,
	exportExtras,
	importExtras,
}: {
	icon: string;
	label: string;
	exportTestId: string;
	importTestId?: string;
	onExport: () => void;
	onImport?: (ev: ReactMouseEvent<HTMLElement>) => void;
	canImport?: boolean;
	exportExtras?: ReactNode;
	importExtras?: ReactNode;
}) {
	return h(PakkiFolder, {
		defaultOpen: true,
		icon: h('i', { className: icon, 'aria-hidden': true }),
		label,
	},
	h('div', { className: styles.tightStack },
		h(PakkiFolder, {
			defaultOpen: true,
			icon: h('i', { className: 'ti ti-download', 'aria-hidden': true }),
			label: pakkiI18n.ts.export,
		},
		h('div', { className: styles.tightStack },
			exportExtras,
			h('div', { className: styles.buttonRow },
				h(PakkiButton, {
					primary: true,
					inline: true,
					dataTestId: exportTestId,
					onClick: onExport,
				}, h('i', { className: 'ti ti-download', 'aria-hidden': true }), ' ', pakkiI18n.ts.export),
			),
		),
		),
		canImport && onImport && h(PakkiFolder, {
			defaultOpen: true,
			icon: h('i', { className: 'ti ti-upload', 'aria-hidden': true }),
			label: pakkiI18n.ts.import,
		},
		h('div', { className: styles.tightStack },
			importExtras,
			h('div', { className: styles.buttonRow },
				h(PakkiButton, {
					primary: true,
					inline: true,
					dataTestId: importTestId,
					onClick: onImport,
				}, h('i', { className: 'ti ti-upload', 'aria-hidden': true }), ' ', pakkiI18n.ts.import),
			),
		),
		),
	),
	);
}

export function PakkiSettingsAccountDataPage() {
	const settingsBridge = useOptionalPakkiSettingsBridge();
	const account = usePakkiAccountDetails();

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts._settings.accountData,
		icon: 'ti ti-package',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const [excludeMutingUsers, setExcludeMutingUsers] = useState(false);
	const [excludeInactiveUsers, setExcludeInactiveUsers] = useState(false);
	const [noteType, setNoteType] = useState<NoteImportType>('Misskey');
	const [withReplies, setWithReplies] = useState<boolean>(() => (
		settingsBridge?.prefs.get<boolean>('defaultFollowWithReplies') ?? true
	));
	const [deletingAccount, setDeletingAccount] = useState(false);

	const showError = useCallback((err: unknown) => {
		void pakkiAlert({
			type: 'error',
			text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
		});
	}, []);

	const requestExport = useCallback(async (endpoint: string, params: Record<string, unknown> = {}) => {
		try {
			await pakkiApi(endpoint, params);
			void pakkiAlert({
				type: 'info',
				text: pakkiI18n.ts.exportRequested,
			});
		} catch (err: unknown) {
			showError(err);
		}
	}, [showError]);

	const requestImport = useCallback(async (
		ev: ReactMouseEvent<HTMLElement>,
		endpoint: string,
		extraParams: Record<string, unknown> = {},
	) => {
		const picker = getDefaultPakkiDriveLaunchers()?.selectFile ?? selectFile;
		const file = await picker({
			anchorElement: ev.currentTarget ?? ev.target,
			multiple: false,
		});
		if (!file) return;

		try {
			await pakkiApi(endpoint, {
				fileId: file.id,
				...extraParams,
			});
			void pakkiAlert({
				type: 'info',
				text: pakkiI18n.ts.importRequested,
			});
		} catch (err: unknown) {
			showError(err);
		}
	}, [showError]);

	const handleDeleteAccount = useCallback(async () => {
		if (deletingAccount || !settingsBridge) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.deleteAccountConfirm,
		});
		if (canceled) return;

		const auth = await settingsBridge.authenticate();
		if (auth.canceled) return;

		setDeletingAccount(true);
		try {
			await pakkiApiWithDialog('i/delete-account', {
				password: auth.password,
				token: auth.token,
			});
			await pakkiAlert({
				title: pakkiI18n.ts._accountDelete.started,
			});
			await settingsBridge.signout();
		} catch {
			// Error dialog already displayed by pakkiApiWithDialog
		} finally {
			setDeletingAccount(false);
		}
	}, [deletingAccount, settingsBridge]);

	const canImportField = (policy: boolean | undefined): boolean => {
		if (!account) return true;
		return !account.movedTo && Boolean(policy);
	};

	const simpleArchives: readonly SimpleArchiveSpec[] = [
		{
			id: 'favorites',
			icon: 'ti ti-star',
			label: pakkiI18n.ts._exportOrImport.favoritedNotes,
			exportEndpoint: 'i/export-favorites',
		},
		{
			id: 'clips',
			icon: 'ti ti-star',
			label: pakkiI18n.ts._exportOrImport.clips,
			exportEndpoint: 'i/export-clips',
		},
		{
			id: 'user-lists',
			icon: 'ti ti-users',
			label: pakkiI18n.ts._exportOrImport.userLists,
			exportEndpoint: 'i/export-user-lists',
			importEndpoint: 'i/import-user-lists',
			canImport: canImportField(account?.policies?.canImportUserLists),
		},
		{
			id: 'mute',
			icon: 'ti ti-user-off',
			label: pakkiI18n.ts._exportOrImport.muteList,
			exportEndpoint: 'i/export-mute',
			importEndpoint: 'i/import-muting',
			canImport: canImportField(account?.policies?.canImportMuting),
		},
		{
			id: 'blocking',
			icon: 'ti ti-user-off',
			label: pakkiI18n.ts._exportOrImport.blockingList,
			exportEndpoint: 'i/export-blocking',
			importEndpoint: 'i/import-blocking',
			canImport: canImportField(account?.policies?.canImportBlocking),
		},
		{
			id: 'antennas',
			icon: 'ti ti-antenna',
			label: pakkiI18n.ts.antennas,
			exportEndpoint: 'i/export-antennas',
			importEndpoint: 'i/import-antennas',
			canImport: canImportField(account?.policies?.canImportAntennas),
		},
	];

	return h('div', { className: styles.pageRoot, 'data-pakki-settings-page': 'account-data' },
		h('div', { className: styles.tightStack },
			h(PakkiFolder, {
				defaultOpen: true,
				icon: h('i', { className: 'ti ti-download', 'aria-hidden': true }),
				label: pakkiI18n.ts._dataRequest.title,
			},
			h('div', { className: styles.sectionStack },
				h(PakkiInfo, { warn: true }, pakkiI18n.ts._dataRequest.warn),
				h(PakkiInfo, null, pakkiI18n.ts._dataRequest.text),
				h('div', { className: styles.buttonRow },
					h(PakkiButton, {
						primary: true,
						inline: true,
						dataTestId: 'export-data-btn',
						onClick: () => {
							void requestExport('i/export-data');
						},
					}, pakkiI18n.ts._dataRequest.button),
				),
			),
			),
			h(ArchiveSectionCard, {
				icon: 'ti ti-pencil',
				label: pakkiI18n.ts._exportOrImport.allNotes,
				exportTestId: 'export-notes-btn',
				importTestId: 'import-notes-btn',
				canImport: canImportField(account?.policies?.canImportNotes),
				onExport: () => {
					void requestExport('i/export-notes');
				},
				onImport: (ev) => {
					void requestImport(ev, 'i/import-notes', { type: noteType });
				},
				importExtras: h(PakkiRadios<NoteImportType>, {
					value: noteType,
					options: NOTE_TYPE_OPTIONS,
					label: pakkiI18n.ts._pakki.importSource,
					onChange: (next) => setNoteType(next),
				}),
			}),
			h(ArchiveSectionCard, {
				icon: 'ti ti-users',
				label: pakkiI18n.ts._exportOrImport.followingList,
				exportTestId: 'export-following-btn',
				importTestId: 'import-following-btn',
				canImport: canImportField(account?.policies?.canImportFollowing),
				onExport: () => {
					void requestExport('i/export-following', {
						excludeMuting: excludeMutingUsers,
						excludeInactive: excludeInactiveUsers,
					});
				},
				onImport: (ev) => {
					void requestImport(ev, 'i/import-following', { withReplies });
				},
				exportExtras: h('div', { className: styles.tightStack },
					h(PakkiSwitch, {
						checked: excludeMutingUsers,
						onChange: (next) => setExcludeMutingUsers(next),
					}, pakkiI18n.ts._exportOrImport.excludeMutingUsers),
					h(PakkiSwitch, {
						checked: excludeInactiveUsers,
						onChange: (next) => setExcludeInactiveUsers(next),
					}, pakkiI18n.ts._exportOrImport.excludeInactiveUsers),
				),
				importExtras: h(PakkiSwitch, {
					checked: withReplies,
					onChange: (next) => setWithReplies(next),
				}, pakkiI18n.ts._exportOrImport.withReplies),
			}),
			simpleArchives.map((spec) => h(ArchiveSectionCard, {
				key: spec.id,
				icon: spec.icon,
				label: spec.label,
				exportTestId: `export-${spec.id}-btn`,
				importTestId: spec.importEndpoint ? `import-${spec.id}-btn` : undefined,
				canImport: Boolean(spec.importEndpoint && spec.canImport),
				onExport: () => {
					void requestExport(spec.exportEndpoint);
				},
				onImport: spec.importEndpoint
					? (ev) => {
						void requestImport(ev, spec.importEndpoint!);
					}
					: undefined,
			})),
			h(PakkiFolder, {
				defaultOpen: true,
				icon: h('i', { className: 'ti ti-alert-triangle', 'aria-hidden': true }),
				label: pakkiI18n.ts.closeAccount,
			},
			h('div', { className: styles.sectionStack },
				h(PakkiInfo, { warn: true }, pakkiI18n.ts._accountDelete.mayTakeTime),
				h(PakkiInfo, null, pakkiI18n.ts._accountDelete.sendEmail),
				h('div', { className: styles.buttonRow },
					!account?.isDeleted
						? h(PakkiButton, {
							danger: true,
							inline: true,
							wait: deletingAccount,
							dataTestId: 'account-delete-btn',
							onClick: () => {
								void handleDeleteAccount();
							},
						}, pakkiI18n.ts._accountDelete.requestAccountDelete)
						: h(PakkiButton, {
							disabled: true,
							inline: true,
							dataTestId: 'account-delete-in-progress',
						}, pakkiI18n.ts._accountDelete.inProgress),
				),
			),
			),
		),
	);
}
