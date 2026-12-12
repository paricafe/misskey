/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { pakkiI18n } from '../core/runtime.js';
import { pakkiPopupMenu } from '../overlays/PakkiOverlayHost.js';
import { h } from '../shell/h.js';

type PakkiAttachmentButtonProps = {
	className: string;
	disabled?: boolean;
	onUpload: () => void;
	onPickDrive: () => void | Promise<void>;
	onOpenChange?: (open: boolean) => void;
};

export function PakkiAttachmentButton({ className, disabled, onUpload, onPickDrive, onOpenChange }: PakkiAttachmentButtonProps) {
	async function openMenu(anchor: HTMLElement) {
		onOpenChange?.(true);
		try {
			let pickDrive = false;
			// The native file chooser needs the click's user activation. Drive can wait for focus to return.
			await pakkiPopupMenu([
				{ text: pakkiI18n.ts.upload, icon: 'ti ti-upload', action: onUpload },
				{ text: pakkiI18n.ts.fromDrive, icon: 'ti ti-cloud', action: () => { pickDrive = true; } },
			], anchor);
			if (pickDrive) await onPickDrive();
		} finally {
			onOpenChange?.(false);
		}
	}

	return h('button', {
		type: 'button',
		className,
		disabled,
		title: pakkiI18n.ts.attachFile,
		'aria-label': pakkiI18n.ts.attachFile,
		'aria-haspopup': 'menu',
		onClick: (ev) => void openMenu(ev.currentTarget),
	}, h('i', { className: 'ti ti-photo-plus', 'aria-hidden': true }));
}
