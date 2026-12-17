/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useRef } from 'react';
import { useOptionalPakkiSnapshot } from '../core/host-context.js';
import { isPakkiMobile } from '../core/viewport.js';
import { isEditableKeyboardTarget } from '../overlays/overlay-stack.js';
import { PakkiModal } from '../overlays/PakkiModal.js';
import { cx, h } from '../shell/h.js';
import { PakkiPostForm } from './PakkiPostForm.js';
import { usePostFormFullscreen } from './use-post-form-fullscreen.js';
import styles from './pakki-post-form.module.scss';
import type { RefObject } from 'react';
import type { PakkiPostFormHandle, PakkiPostFormProps } from './composer-context.js';
import type { PakkiModalHandle } from '../overlays/PakkiModal.js';

export type PakkiPostFormDialogProps = Omit<PakkiPostFormProps, 'freezeAfterPosted' | 'fullscreen' | 'onToggleFullscreen'> & {
	formRef?: RefObject<PakkiPostFormHandle | null>;
	onClosed?: () => void;
};

export function PakkiPostFormDialog({
	composeButton,
	formRef: externalFormRef,
	onClosed,
	onPosted,
	onCancel,
	onEsc,
	className,
	...formProps
}: PakkiPostFormDialogProps) {
	const { surfaceRef, fullscreen, toggleFullscreen } = usePostFormFullscreen();
	const modalRef = useRef<PakkiModalHandle | null>(null);
	const localFormRef = useRef<PakkiPostFormHandle | null>(null);
	const formRef = externalFormRef ?? localFormRef;
	const closingInFlightRef = useRef(false);
	const { quickCompose } = formProps;
	const origin = quickCompose?.anchor ?? composeButton;
	const snapshot = useOptionalPakkiSnapshot();
	const isMobileCompose = Boolean(
		composeButton?.hasAttribute('data-pakki-mobile-fab')
		|| isPakkiMobile(snapshot?.viewport)
		|| (typeof window !== 'undefined' && (
			window.document.body?.dataset?.pakkiViewport === 'mobile'
			|| window.matchMedia?.('(hover: none) and (pointer: coarse) and (max-width: 767px)')?.matches
		)),
	);
	// Expand in place on mobile without launching the system keyboard upfront; keyboard avoidance triggers when tapping an input.
	const resolvedAutofocus = formProps.autofocus ?? (quickCompose != null || !isMobileCompose);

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
	}, [formRef, fullscreen, onCancel, onEsc, toggleFullscreen]);

	const form = h(PakkiPostForm, {
		...formProps,
		ref: formRef,
		autofocus: resolvedAutofocus,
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
	}, h('div', {
		ref: surfaceRef,
		className: styles.dialogForm,
		'data-pakki-compose-dialog': true,
		onKeyDown: (ev) => {
			if (ev.defaultPrevented || ev.nativeEvent.isComposing || ev.altKey) return;
			if (ev.ctrlKey || ev.metaKey) {
				if (ev.key.toLowerCase() === 'k') ev.preventDefault();
				return;
			}
			if (isEditableKeyboardTarget(ev.target)) return;
			if (ev.key.toLowerCase() !== 'p' && ev.key.toLowerCase() !== 'n') return;
			ev.preventDefault();
			formRef.current?.focus();
		},
	},
		composeButton && h('span', { 'data-pakki-button-face': true, 'aria-hidden': true, hidden: true },
			h('span', null, h('i', { className: 'ti ti-feather' }), composeButton.textContent),
		),
		form,
	));
}
