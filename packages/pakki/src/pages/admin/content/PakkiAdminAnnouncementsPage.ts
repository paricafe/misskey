/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { PakkiMfm } from '../../../mfm/PakkiMfm.js';
import { PakkiTime } from '../../../mfm/PakkiMfmLeafNodes.js';
import {
	pakkiAlert,
	pakkiApiWithDialog,
	pakkiConfirm,
} from '../../../overlays/PakkiOverlayHost.js';
import type { PakkiApiDialogCustomErrors } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import type { PakkiPageHeaderAction } from '../../../ui/PakkiPageHeader.js';
import { PakkiRadios } from '../../../ui/PakkiRadios.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../../../ui/PakkiTextarea.js';
import { usePakkiPageMetadata } from '../../shared/index.js';
import {
	formatDateTimeLocalInput,
	genAdminLocalId,
	toEpochMsFromLocalInput,
} from '../shared/index.js';
import styles from './pakki-admin-content.module.scss';

type AnnouncementRow = Misskey.entities.AdminAnnouncementsListResponse[number];

type EditableAnnouncement = {
	localKey: string;
	id: string | null;
	title: string;
	text: string;
	imageUrl: string | null;
	icon: AnnouncementRow['icon'];
	display: AnnouncementRow['display'];
	forExistingUsers: boolean;
	silence: boolean;
	needConfirmationToRead: boolean;
	autoArchiveAt: string;
	originalAutoArchiveAt: string | null;
	userId: string | null;
	isActive?: boolean;
	reads?: number;
};

type AnnouncementStatus = 'active' | 'archived';

function toEditableAnnouncement(row: AnnouncementRow): EditableAnnouncement {
	return {
		localKey: row.id,
		id: row.id,
		title: row.title,
		text: row.text,
		imageUrl: row.imageUrl,
		icon: row.icon,
		display: row.display,
		forExistingUsers: row.forExistingUsers,
		silence: row.silence,
		needConfirmationToRead: row.needConfirmationToRead,
		autoArchiveAt: formatDateTimeLocalInput(row.autoArchiveAt),
		originalAutoArchiveAt: row.autoArchiveAt,
		userId: row.userId,
		isActive: row.isActive,
		reads: row.reads,
	};
}

function toAutoArchiveAtMs(value: string, originalValue: string | null): number | null {
	if (originalValue != null && value === formatDateTimeLocalInput(originalValue)) {
		return new Date(originalValue).getTime();
	}
	return toEpochMsFromLocalInput(value);
}

function renderAnnouncementIconNode(icon: AnnouncementRow['icon']) {
	switch (icon) {
		case 'info':
			return h('i', { className: 'ti ti-info-circle', 'aria-hidden': true });
		case 'warning':
			return h('i', { className: cx('ti ti-alert-triangle', styles.warnIcon), 'aria-hidden': true });
		case 'error':
			return h('i', { className: cx('ti ti-circle-x', styles.errorIcon), 'aria-hidden': true });
		case 'success':
			return h('i', { className: cx('ti ti-check', styles.successIcon), 'aria-hidden': true });
	}
}

export function PakkiAdminAnnouncementsPage() {
	const [status, setStatus] = useState<AnnouncementStatus>('active');
	const [loading, setLoading] = useState(true);
	const [loadingMore, setLoadingMore] = useState(false);
	const [announcements, setAnnouncements] = useState<EditableAnnouncement[]>([]);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.announcements,
		icon: 'ti ti-speakerphone',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const statusItems = useMemo(() => [
		{ label: pakkiI18n.ts.active, value: 'active' },
		{ label: pakkiI18n.ts.archived, value: 'archived' },
	], []);

	const createErrors = useMemo<PakkiApiDialogCustomErrors>(() => ({
		'2a892bd5-487d-46a2-a5fe-3d85ad51defe': {
			title: pakkiI18n.ts._announcement.autoArchiveAt,
			text: pakkiI18n.ts._announcement.autoArchiveAtMustBeInFuture,
		},
	}), []);

	const refresh = useCallback(async (targetStatus: AnnouncementStatus = status) => {
		setLoading(true);
		try {
			const res = await pakkiApi<Misskey.entities.AdminAnnouncementsListResponse>('admin/announcements/list', {
				status: targetStatus,
			});
			setAnnouncements((Array.isArray(res) ? res : []).map(toEditableAnnouncement));
		} catch {
			setAnnouncements([]);
		} finally {
			setLoading(false);
		}
	}, [status]);

	useEffect(() => {
		void refresh(status);
	}, [refresh, status]);

	const patchAnnouncement = (localKey: string, patch: Partial<EditableAnnouncement>) => {
		setAnnouncements((prev) => prev.map((item) => (
			item.localKey === localKey ? { ...item, ...patch } : item
		)));
	};

	const handleAdd = useCallback(() => {
		if (status === 'archived') return;
		setAnnouncements((prev) => [
			{
				localKey: genAdminLocalId(),
				id: null,
				title: 'New announcement',
				text: '',
				imageUrl: null,
				icon: 'info',
				display: 'normal',
				forExistingUsers: false,
				silence: false,
				needConfirmationToRead: false,
				autoArchiveAt: '',
				originalAutoArchiveAt: null,
				userId: null,
			},
			...prev,
		]);
	}, [status]);

	const handleSave = async (announcement: EditableAnnouncement) => {
		const autoArchiveAtMs = toAutoArchiveAtMs(announcement.autoArchiveAt, announcement.originalAutoArchiveAt);
		if (announcement.id == null) {
			if (autoArchiveAtMs != null && (Number.isNaN(autoArchiveAtMs) || autoArchiveAtMs <= Date.now())) {
				await pakkiAlert({
					type: 'error',
					title: pakkiI18n.ts._announcement.autoArchiveAt,
					text: pakkiI18n.ts._announcement.autoArchiveAtMustBeInFuture,
				});
				return;
			}
			try {
				await pakkiApiWithDialog('admin/announcements/create', {
					title: announcement.title,
					text: announcement.text,
					imageUrl: announcement.imageUrl,
					icon: announcement.icon,
					display: announcement.display,
					forExistingUsers: announcement.forExistingUsers,
					silence: announcement.silence,
					needConfirmationToRead: announcement.needConfirmationToRead,
					userId: announcement.userId,
					autoArchiveAt: autoArchiveAtMs,
				}, createErrors);
				await refresh(status);
			} catch {
			}
			return;
		}

		try {
			await pakkiApiWithDialog('admin/announcements/update', {
				id: announcement.id,
				title: announcement.title,
				text: announcement.text,
				imageUrl: announcement.imageUrl,
				icon: announcement.icon,
				display: announcement.display,
				forExistingUsers: announcement.forExistingUsers,
				silence: announcement.silence,
				needConfirmationToRead: announcement.needConfirmationToRead,
				isActive: announcement.isActive,
				autoArchiveAt: autoArchiveAtMs,
			});
		} catch {
		}
	};

	const handleArchive = async (announcement: EditableAnnouncement) => {
		if (announcement.id == null) return;
		const autoArchiveAtMs = toAutoArchiveAtMs(announcement.autoArchiveAt, announcement.originalAutoArchiveAt);
		try {
			await pakkiApiWithDialog('admin/announcements/update', {
				id: announcement.id,
				title: announcement.title,
				text: announcement.text,
				imageUrl: announcement.imageUrl,
				icon: announcement.icon,
				display: announcement.display,
				forExistingUsers: announcement.forExistingUsers,
				silence: announcement.silence,
				needConfirmationToRead: announcement.needConfirmationToRead,
				isActive: false,
				autoArchiveAt: autoArchiveAtMs,
			});
			await refresh(status);
		} catch {
		}
	};

	const handleUnarchive = async (announcement: EditableAnnouncement) => {
		if (announcement.id == null) return;
		const autoArchiveAtMs = toAutoArchiveAtMs(announcement.autoArchiveAt, announcement.originalAutoArchiveAt);
		try {
			await pakkiApiWithDialog('admin/announcements/update', {
				id: announcement.id,
				title: announcement.title,
				text: announcement.text,
				imageUrl: announcement.imageUrl,
				icon: announcement.icon,
				display: announcement.display,
				forExistingUsers: announcement.forExistingUsers,
				silence: announcement.silence,
				needConfirmationToRead: announcement.needConfirmationToRead,
				isActive: true,
				autoArchiveAt: autoArchiveAtMs != null && autoArchiveAtMs <= Date.now() ? null : autoArchiveAtMs,
			});
			await refresh(status);
		} catch {
		}
	};

	const handleDelete = async (announcement: EditableAnnouncement) => {
		if (announcement.id == null) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.tsx.deleteAreYouSure({ x: announcement.title }),
		});
		if (canceled) return;
		setAnnouncements((prev) => prev.filter((x) => x.localKey !== announcement.localKey));
		void pakkiApi('admin/announcements/delete', { id: announcement.id });
	};

	const handleMore = async () => {
		const saved = announcements.filter((a) => a.id != null);
		const lastId = saved.at(-1)?.id;
		if (!lastId || loadingMore) return;
		setLoadingMore(true);
		try {
			const res = await pakkiApi<Misskey.entities.AdminAnnouncementsListResponse>('admin/announcements/list', {
				status,
				untilId: lastId,
			});
			const rows = (Array.isArray(res) ? res : []).map(toEditableAnnouncement);
			setAnnouncements((prev) => [...prev, ...rows]);
		} catch {
		} finally {
			setLoadingMore(false);
		}
	};

	const headerActions = useMemo<readonly PakkiPageHeaderAction[]>(() => status === 'archived'
		? []
		: [{
			icon: 'ti ti-plus',
			text: pakkiI18n.ts.add,
			handler: handleAdd,
		}], [handleAdd, status]);

	const iconOptions = useMemo(() => [
		{ value: 'info', icon: 'ti ti-info-circle' },
		{ value: 'warning', icon: 'ti ti-alert-triangle', iconStyle: { color: 'var(--MI_THEME-warn)' } },
		{ value: 'error', icon: 'ti ti-circle-x', iconStyle: { color: 'var(--MI_THEME-error)' } },
		{ value: 'success', icon: 'ti ti-check', iconStyle: { color: 'var(--MI_THEME-success)' } },
	], []);

	const displayOptions = useMemo(() => [
		{ value: 'normal', label: pakkiI18n.ts.normal },
		{ value: 'banner', label: pakkiI18n.ts.banner },
		{ value: 'dialog', label: pakkiI18n.ts.dialog },
	], []);

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: [],
		actions: headerActions,
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '900px' },
		'data-pakki-admin-announcements': 'true',
	},
	h('div', { className: '_gaps' },
		h(PakkiInfo, null, pakkiI18n.ts._announcement.shouldNotBeUsedToPresentPermanentInfo),
		status === 'active' && announcements.length > 5 && h(PakkiInfo, { warn: true },
			pakkiI18n.ts._announcement.tooManyActiveAnnouncementDescription,
		),
		h(PakkiSelect, {
			value: status,
			items: statusItems,
			label: pakkiI18n.ts.filter,
			onChange: (next) => setStatus(next === 'archived' ? 'archived' : 'active'),
		}),
		loading
			? h(PakkiLoading)
			: [
				...announcements.map((announcement) => h(PakkiFolder, {
					key: announcement.localKey,
					defaultOpen: announcement.id == null,
					icon: renderAnnouncementIconNode(announcement.icon),
					label: announcement.title,
					caption: h('span', { className: styles.announcementSummaryText }, announcement.text),
					suffix: announcement.autoArchiveAt
						? h('span', { className: styles.announcementAutoArchive },
							h('i', { className: 'ti ti-calendar-time', 'aria-hidden': true }),
							` ${pakkiI18n.ts._announcement.autoArchiveAt}: `,
							h(PakkiTime, { key: announcement.autoArchiveAt, time: announcement.autoArchiveAt, mode: 'absolute' }),
						)
						: undefined,
					footer: h('div', { className: styles.buttonRow },
						h(PakkiButton, {
							rounded: true,
							primary: true,
							dataTestId: `announcement-save-${announcement.id ?? 'new'}`,
							onClick: () => {
								void handleSave(announcement);
							},
						}, h('i', { className: 'ti ti-device-floppy', 'aria-hidden': true }), ' ', pakkiI18n.ts.save),
						announcement.id != null && announcement.isActive && h(PakkiButton, {
							rounded: true,
							dataTestId: `announcement-archive-${announcement.id}`,
							onClick: () => {
								void handleArchive(announcement);
							},
						}, h('i', { className: 'ti ti-check', 'aria-hidden': true }), ` ${pakkiI18n.ts._announcement.end} (${pakkiI18n.ts.archive})`),
						announcement.id != null && !announcement.isActive && h(PakkiButton, {
							rounded: true,
							dataTestId: `announcement-unarchive-${announcement.id}`,
							onClick: () => {
								void handleUnarchive(announcement);
							},
						}, h('i', { className: 'ti ti-restore', 'aria-hidden': true }), ' ', pakkiI18n.ts.unarchive),
						announcement.id != null && h(PakkiButton, {
							rounded: true,
							danger: true,
							dataTestId: `announcement-delete-${announcement.id}`,
							onClick: () => {
								void handleDelete(announcement);
							},
						}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' ', pakkiI18n.ts.delete),
					),
				},
				h('div', { className: '_gaps', 'data-pakki-announcement-card': announcement.id ?? 'new' },
					h(PakkiInput, {
						value: announcement.title,
						label: pakkiI18n.ts.title,
						onChange: (v) => patchAnnouncement(announcement.localKey, { title: String(v ?? '') }),
					}),
					h(PakkiTextarea, {
						value: announcement.text,
						mfmPreview: true,
						renderPreview: (txt) => h(PakkiMfm, { text: txt }),
						label: pakkiI18n.ts.text,
						onChange: (v) => patchAnnouncement(announcement.localKey, { text: String(v ?? '') }),
					}),
					h(PakkiInput, {
						type: 'url',
						value: announcement.imageUrl,
						label: pakkiI18n.ts.imageUrl,
						onChange: (v) => {
							const str = String(v ?? '');
							patchAnnouncement(announcement.localKey, { imageUrl: str === '' ? null : str });
						},
					}),
					h(PakkiInput, {
						type: 'datetime-local',
						value: announcement.autoArchiveAt,
						label: pakkiI18n.ts._announcement.autoArchiveAt,
						caption: pakkiI18n.ts._announcement.autoArchiveAtDescription,
						onChange: (v) => patchAnnouncement(announcement.localKey, { autoArchiveAt: String(v ?? '') }),
					}),
					h(PakkiRadios, {
						value: announcement.icon,
						options: iconOptions,
						label: pakkiI18n.ts.icon,
						onChange: (v) => patchAnnouncement(announcement.localKey, { icon: v as AnnouncementRow['icon'] }),
					}),
					h(PakkiRadios, {
						value: announcement.display,
						options: displayOptions,
						label: pakkiI18n.ts.display,
						onChange: (v) => patchAnnouncement(announcement.localKey, { display: v as AnnouncementRow['display'] }),
					}),
					announcement.display === 'dialog' && h(PakkiInfo, { warn: true },
						pakkiI18n.ts._announcement.dialogAnnouncementUxWarn,
					),
					h(PakkiSwitch, {
						checked: announcement.forExistingUsers,
						helpText: pakkiI18n.ts._announcement.forExistingUsersDescription,
						label: pakkiI18n.ts._announcement.forExistingUsers,
						onChange: (next) => patchAnnouncement(announcement.localKey, { forExistingUsers: next }),
					}),
					h(PakkiSwitch, {
						checked: announcement.silence,
						helpText: pakkiI18n.ts._announcement.silenceDescription,
						label: pakkiI18n.ts._announcement.silence,
						onChange: (next) => patchAnnouncement(announcement.localKey, { silence: next }),
					}),
					h(PakkiSwitch, {
						checked: announcement.needConfirmationToRead,
						helpText: pakkiI18n.ts._announcement.needConfirmationToReadDescription,
						label: pakkiI18n.ts._announcement.needConfirmationToRead,
						onChange: (next) => patchAnnouncement(announcement.localKey, { needConfirmationToRead: next }),
					}),
					announcement.reads != null && announcement.reads > 0 && h('p', null,
						pakkiI18n.tsx.nUsersRead({ n: announcement.reads }),
					),
				),
				)),
				loadingMore && h(PakkiLoading, { key: 'more-loading' }),
				h(PakkiButton, {
					key: 'more-btn',
					onClick: () => {
						void handleMore();
					},
				}, h('i', { className: 'ti ti-reload', 'aria-hidden': true }), pakkiI18n.ts.more),
			],
	),
	),
	);
}
