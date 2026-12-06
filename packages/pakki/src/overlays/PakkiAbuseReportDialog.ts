/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useRef, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiI18n, renderPakkiTsxWithSlots } from '../core/runtime.js';
import { PakkiAcct } from '../mfm/PakkiAcct.js';
import { h } from '../shell/h.js';
import { PakkiButton } from '../ui/PakkiButton.js';
import { PakkiTextarea } from '../ui/PakkiTextarea.js';
import { PakkiModalWindow } from './PakkiModalWindow.js';
import type { PakkiModalWindowHandle } from './PakkiModalWindow.js';
import { mountPakkiOverlay, pakkiAlert, pakkiApiWithDialog } from './PakkiOverlayHost.js';
import styles from './pakki-overlays.module.scss';

export type PakkiAbuseReportDialogProps = {
	user: Misskey.entities.UserLite;
	initialComment?: string;
	onClosed?: () => void;
};

export function PakkiAbuseReportDialog({
	user,
	initialComment = '',
	onClosed,
}: PakkiAbuseReportDialogProps) {
	const modalRef = useRef<PakkiModalWindowHandle | null>(null);
	const [comment, setComment] = useState(initialComment);
	const [submitting, setSubmitting] = useState(false);

	const handleClose = useCallback(() => {
		modalRef.current?.close();
	}, []);

	const handleSend = useCallback(async () => {
		if (comment.length === 0 || submitting) return;
		setSubmitting(true);
		try {
			await pakkiApiWithDialog('users/report-abuse', {
				userId: user.id,
				comment,
			});
			modalRef.current?.close();
			void pakkiAlert({
				type: 'success',
				text: pakkiI18n.ts.abuseReported,
			});
		} catch {
		} finally {
			setSubmitting(false);
		}
	}, [comment, submitting, user.id]);

	const titleNode = renderPakkiTsxWithSlots(
		pakkiI18n.tsx.reportAbuseOf({ name: '{name}' }),
		{ '{name}': h('b', null, h(PakkiAcct, { user })) },
	);

	return h(PakkiModalWindow, {
		ref: modalRef,
		width: 400,
		height: 500,
		header: h('span', null,
			h('i', { className: 'ti ti-exclamation-circle', style: { marginRight: '0.5em' } }),
			titleNode,
		),
		onClick: handleClose,
		onClose: handleClose,
		onEsc: handleClose,
		onClosed,
	},
	h('div', { className: styles.dialogPadding, 'data-pakki-abuse-report-dialog': user.id },
		h('div', { className: '_gaps_m' },
			h(PakkiTextarea, {
				value: comment,
				label: pakkiI18n.ts.details,
				caption: pakkiI18n.ts.fillAbuseReportDescription,
				onChange: (next) => setComment(next),
			}),
			h(PakkiButton, {
				primary: true,
				full: true,
				wait: submitting,
				disabled: comment.length === 0 || submitting,
				onClick: () => {
					void handleSend();
				},
			}, pakkiI18n.ts.send),
		),
	),
	);
}

export function pakkiOpenAbuseReportDialog(
	user: Misskey.entities.UserLite,
	initialComment?: string,
): Promise<void> {
	return new Promise((resolve) => {
		mountPakkiOverlay((dispose) => h(PakkiAbuseReportDialog, {
			user,
			initialComment,
			onClosed: () => {
				dispose();
				resolve();
			},
		}));
	});
}
