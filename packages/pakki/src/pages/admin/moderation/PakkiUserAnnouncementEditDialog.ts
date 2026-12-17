/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useRef, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { PakkiModalWindow } from '../../../overlays/PakkiModalWindow.js';
import {
	mountPakkiOverlay,
	pakkiAlert,
	pakkiApiWithDialog,
	pakkiConfirm,
} from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiRadios } from '../../../ui/PakkiRadios.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../../../ui/PakkiTextarea.js';
import { formatDateTimeLocalInput, toEpochMsFromLocalInput } from '../shared/admin-format.js';
import styles from './pakki-admin-moderation.module.scss';
import type { PakkiRadiosOption } from '../../../ui/PakkiRadios.js';
import type { PakkiApiDialogCustomErrors } from '../../../overlays/PakkiOverlayHost.js';
import type { PakkiModalWindowHandle } from '../../../overlays/PakkiModalWindow.js';
import type * as Misskey from 'misskey-js';

export type AdminUserAnnouncement = Misskey.entities.AdminAnnouncementsListResponse[number];
export type AdminUserAnnouncementUpdate = Misskey.entities.AdminAnnouncementsCreateRequest & { id: string };

export type PakkiUserAnnouncementEditResult = {
	deleted?: boolean;
	updated?: AdminUserAnnouncementUpdate;
	created?: Misskey.entities.AdminAnnouncementsCreateResponse;
};

export type PakkiUserAnnouncementEditDialogProps = {
	user: Misskey.entities.User;
	announcement?: AdminUserAnnouncement;
	onDone: (res: PakkiUserAnnouncementEditResult) => void;
	onClosed: () => void;
};

type AnnouncementIcon = 'info' | 'warning' | 'error' | 'success';
type AnnouncementDisplay = 'normal' | 'banner' | 'dialog';

const ICON_OPTIONS: readonly PakkiRadiosOption<AnnouncementIcon>[] = [
	{ value: 'info', icon: 'ti ti-info-circle' },
	{ value: 'warning', icon: 'ti ti-alert-triangle', iconStyle: { color: 'var(--MI_THEME-warn)' } },
	{ value: 'error', icon: 'ti ti-circle-x', iconStyle: { color: 'var(--MI_THEME-error)' } },
	{ value: 'success', icon: 'ti ti-check', iconStyle: { color: 'var(--MI_THEME-success)' } },
];

export function PakkiUserAnnouncementEditDialog({
	user,
	announcement,
	onDone,
	onClosed,
}: PakkiUserAnnouncementEditDialogProps) {
	const modalRef = useRef<PakkiModalWindowHandle | null>(null);
	const initialAutoArchiveAt = announcement?.autoArchiveAt
		? formatDateTimeLocalInput(announcement.autoArchiveAt)
		: '';

	const [title, setTitle] = useState(announcement?.title ?? '');
	const [text, setText] = useState(announcement?.text ?? '');
	const [icon, setIcon] = useState<AnnouncementIcon>(announcement?.icon ?? 'info');
	const [display, setDisplay] = useState<AnnouncementDisplay>(announcement?.display ?? 'dialog');
	const [needConfirmationToRead, setNeedConfirmationToRead] = useState(
		announcement?.needConfirmationToRead ?? false,
	);
	const [autoArchiveAt, setAutoArchiveAt] = useState(initialAutoArchiveAt);
	const [saving, setSaving] = useState(false);

	const displayOptions: readonly PakkiRadiosOption<AnnouncementDisplay>[] = [
		{ value: 'normal', label: pakkiI18n.ts.normal },
		{ value: 'banner', label: pakkiI18n.ts.banner },
		{ value: 'dialog', label: pakkiI18n.ts.dialog },
	];

	const handleDone = useCallback(async () => {
		if (saving) return;
		const autoArchiveAtMs = announcement?.autoArchiveAt != null && autoArchiveAt === initialAutoArchiveAt
			? new Date(announcement.autoArchiveAt).getTime()
			: autoArchiveAt === ''
				? null
				: toEpochMsFromLocalInput(autoArchiveAt);

		if (!announcement && autoArchiveAtMs != null && (Number.isNaN(autoArchiveAtMs) || autoArchiveAtMs <= Date.now())) {
			await pakkiAlert({
				type: 'error',
				title: pakkiI18n.ts._announcement.autoArchiveAt,
				text: pakkiI18n.ts._announcement.autoArchiveAtMustBeInFuture,
			});
			return;
		}

		const params: Misskey.entities.AdminAnnouncementsCreateRequest = {
			title,
			text,
			icon,
			imageUrl: null,
			display,
			needConfirmationToRead,
			userId: user.id,
			autoArchiveAt: autoArchiveAtMs,
		};

		const customErrors: PakkiApiDialogCustomErrors = {
			'2a892bd5-487d-46a2-a5fe-3d85ad51defe': {
				title: pakkiI18n.ts._announcement.autoArchiveAt,
				text: pakkiI18n.ts._announcement.autoArchiveAtMustBeInFuture,
			},
		};

		setSaving(true);
		try {
			if (announcement) {
				await pakkiApiWithDialog('admin/announcements/update', {
					...params,
					id: announcement.id,
				});
				onDone({
					updated: {
						...params,
						id: announcement.id,
					},
				});
			} else {
				const created = await pakkiApiWithDialog<Misskey.entities.AdminAnnouncementsCreateResponse>(
					'admin/announcements/create',
					params as unknown as Record<string, unknown>,
					customErrors,
				);
				onDone({ created });
			}
			modalRef.current?.close();
		} finally {
			setSaving(false);
		}
	}, [
		announcement,
		autoArchiveAt,
		display,
		icon,
		initialAutoArchiveAt,
		needConfirmationToRead,
		onDone,
		saving,
		text,
		title,
		user.id,
	]);

	const handleDelete = useCallback(async () => {
		if (saving || !announcement) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.tsx.removeAreYouSure({ x: title }),
		});
		if (canceled) return;
		setSaving(true);
		try {
			await pakkiApi('admin/announcements/delete', { id: announcement.id });
			onDone({ deleted: true });
			modalRef.current?.close();
		} finally {
			setSaving(false);
		}
	}, [announcement, onDone, saving, title]);

	return h(PakkiModalWindow, {
		ref: modalRef,
		width: 400,
		onClose: () => modalRef.current?.close(),
		onClosed,
		header: h('span', null, announcement ? `:${announcement.title}:` : pakkiI18n.ts._pakki.adminAnnouncement),
		footer: h('div', { className: styles.modalFooter },
			h(PakkiButton, {
				primary: true,
				rounded: true,
				wait: saving,
				disabled: saving,
				onClick: () => {
					void handleDone();
				},
			}, h('i', { className: 'ti ti-check', 'aria-hidden': true }), ' ', announcement ? pakkiI18n.ts.update : pakkiI18n.ts.create),
		),
	},
	h('div', { className: styles.modalBody, 'data-pakki-user-announcement-dialog': 'true' },
		h(PakkiInput, {
			label: pakkiI18n.ts.title,
			value: title,
			onChange: (v) => setTitle(String(v ?? '')),
		}),
		h(PakkiTextarea, {
			label: pakkiI18n.ts.text,
			value: text,
			onChange: setText,
		}),
		h(PakkiRadios<AnnouncementIcon>, {
			label: pakkiI18n.ts.icon,
			options: ICON_OPTIONS,
			value: icon,
			onChange: setIcon,
		}),
		h(PakkiRadios<AnnouncementDisplay>, {
			label: pakkiI18n.ts.display,
			options: displayOptions,
			value: display,
			onChange: setDisplay,
		}),
		h(PakkiInput, {
			type: 'datetime-local',
			label: pakkiI18n.ts._announcement.autoArchiveAt,
			caption: pakkiI18n.ts._announcement.autoArchiveAtDescription,
			value: autoArchiveAt,
			onChange: (v) => setAutoArchiveAt(String(v ?? '')),
		}),
		h(PakkiSwitch, {
			checked: needConfirmationToRead,
			label: pakkiI18n.ts._announcement.needConfirmationToRead,
			caption: pakkiI18n.ts._announcement.needConfirmationToReadDescription,
			onChange: setNeedConfirmationToRead,
		}),
		announcement && h(PakkiButton, {
			danger: true,
			disabled: saving,
			onClick: () => {
				void handleDelete();
			},
		}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' ', pakkiI18n.ts.delete),
	),
	);
}

export function showPakkiUserAnnouncementEditDialog(opts: {
	user: Misskey.entities.User;
	announcement?: AdminUserAnnouncement;
}): Promise<PakkiUserAnnouncementEditResult | null> {
	return new Promise((resolve) => {
		let settled = false;
		const finish = (res: PakkiUserAnnouncementEditResult | null) => {
			if (settled) return;
			settled = true;
			resolve(res);
		};
		mountPakkiOverlay((dispose) => h(PakkiUserAnnouncementEditDialog, {
			user: opts.user,
			announcement: opts.announcement,
			onDone: finish,
			onClosed: () => {
				finish(null);
				dispose();
			},
		}));
	});
}
