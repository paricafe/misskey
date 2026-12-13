/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useRef } from 'react';
import { PakkiModal } from '../overlays/PakkiModal.js';
import { cx, h } from '../shell/h.js';
import { PakkiPostForm } from './PakkiPostForm.js';
import { usePostFormFullscreen } from './use-post-form-fullscreen.js';
import styles from './pakki-post-form.module.scss';
import type { PakkiPostFormHandle, PakkiPostFormProps } from './composer-context.js';
import type { PakkiModalHandle } from '../overlays/PakkiModal.js';

export type PakkiPostFormDialogProps = Omit<PakkiPostFormProps, 'freezeAfterPosted' | 'fullscreen' | 'onToggleFullscreen'> & {
	onClosed?: () => void;
};

export function PakkiPostFormDialog({
	composeButton,
	onClosed,
	onPosted,
	onCancel,
	onEsc,
	className,
	...formProps
}: PakkiPostFormDialogProps) {
	const { surfaceRef, fullscreen, toggleFullscreen } = usePostFormFullscreen();
	const modalRef = useRef<PakkiModalHandle | null>(null);
	const formRef = useRef<PakkiPostFormHandle | null>(null);
	const closingInFlightRef = useRef(false);
	const { quickCompose } = formProps;
	const origin = quickCompose?.anchor ?? composeButton;

	const handlePosted = useCallback((note?: Parameters<NonNullable<PakkiPostFormProps['onPosted']>>[0]) => {
		closingInFlightRef.current = true;
		quickCompose?.onPosted();
		onPosted?.(note);
		modalRef.current?.close({ useSendAnimation: true });
	}, [onPosted, quickCompose]);

	const attemptClose = useCallback(async (reason: 'cancel' | 'esc' | 'bg') => {
		if (closingInFlightRef.current) return;
		if (fullscreen) {
			toggleFullscreen();
			return;
		}
		closingInFlightRef.current = true;
		let closing = false;
		try {
			const canClose = (await formRef.current?.canClose()) ?? true;
			if (!canClose) return;
			formRef.current?.returnToQuickComposer();
			formRef.current?.abortUploader();
			if (reason === 'cancel') onCancel?.();
			if (reason === 'esc') onEsc?.();
			modalRef.current?.close();
			closing = true;
		} finally {
			if (!closing) closingInFlightRef.current = false;
		}
	}, [fullscreen, onCancel, onEsc, toggleFullscreen]);

	const form = h(PakkiPostForm, {
		...formProps,
		ref: formRef,
		autofocus: formProps.autofocus ?? true,
		freezeAfterPosted: true,
		className: cx('_popup', className),
		fullscreen,
		onToggleFullscreen: toggleFullscreen,
		onPosted: handlePosted,
		onCancel: () => { void attemptClose('cancel'); },
		onEsc: () => { void attemptClose('esc'); },
	});

	return h(PakkiModal, {
		ref: modalRef,
		preferType: 'dialog',
		dialogOrigin: origin,
		returnFocusTo: composeButton,
		onClick: () => { void attemptClose('bg'); },
		onEsc: () => { void attemptClose('esc'); },
		onClosed,
	}, h('div', { ref: surfaceRef, className: styles.dialogForm, 'data-pakki-compose-dialog': true },
		composeButton && h('span', { 'data-pakki-button-face': true, 'aria-hidden': true, hidden: true },
			h('span', null, h('i', { className: 'ti ti-feather' }), composeButton.textContent),
		),
		form,
	));
}
