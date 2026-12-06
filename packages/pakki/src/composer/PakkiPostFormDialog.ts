/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useRef } from 'react';
import { PakkiModal } from '../overlays/PakkiModal.js';
import { cx, h } from '../shell/h.js';
import { PakkiPostForm } from './PakkiPostForm.js';
import styles from './pakki-post-form.module.scss';
import type { PakkiPostFormHandle, PakkiPostFormProps } from './composer-context.js';
import type { PakkiModalHandle } from '../overlays/PakkiModal.js';

export type PakkiPostFormDialogProps = Omit<PakkiPostFormProps, 'freezeAfterPosted'> & {
	onClosed?: () => void;
};

export function PakkiPostFormDialog({
	onClosed,
	onPosted,
	onCancel,
	onEsc,
	className,
	...formProps
}: PakkiPostFormDialogProps) {
	const modalRef = useRef<PakkiModalHandle | null>(null);
	const formRef = useRef<PakkiPostFormHandle | null>(null);
	const closingInFlightRef = useRef(false);

	const handlePosted = useCallback((note?: Parameters<NonNullable<PakkiPostFormProps['onPosted']>>[0]) => {
		onPosted?.(note);
		modalRef.current?.close({ useSendAnimation: true });
	}, [onPosted]);

	const attemptClose = useCallback(async (reason: 'cancel' | 'esc' | 'bg') => {
		if (closingInFlightRef.current) return;
		closingInFlightRef.current = true;
		try {
			const canClose = (await formRef.current?.canClose()) ?? true;
			if (!canClose) return;
			formRef.current?.abortUploader();
			if (reason === 'cancel') onCancel?.();
			if (reason === 'esc') onEsc?.();
			modalRef.current?.close();
		} finally {
			closingInFlightRef.current = false;
		}
	}, [onCancel, onEsc]);

	return h(PakkiModal, {
		ref: modalRef,
		preferType: 'dialog',
		onClick: () => { void attemptClose('bg'); },
		onEsc: () => { void attemptClose('esc'); },
		onClosed,
	},
	h(PakkiPostForm, {
		...formProps,
		ref: formRef,
		autofocus: formProps.autofocus ?? true,
		freezeAfterPosted: true,
		className: cx('_popup', styles.dialogForm, className),
		onPosted: handlePosted,
		onCancel: () => { void attemptClose('cancel'); },
		onEsc: () => { void attemptClose('esc'); },
	}),
	);
}
