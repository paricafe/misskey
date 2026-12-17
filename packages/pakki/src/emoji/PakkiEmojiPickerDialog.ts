/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useOptionalPakkiSnapshot } from '../core/host-context.js';
import { isPakkiMobile } from '../core/viewport.js';
import { pakkiI18n } from '../core/runtime.js';
import { PakkiNoteActionDrawer } from '../note/PakkiNoteActionDrawer.js';
import { PakkiModal } from '../overlays/PakkiModal.js';
import { registerLazyPakkiOverlay } from '../overlays/lazy-overlay.js';
import { cx, h } from '../shell/h.js';
import { PakkiEmojiPicker } from './PakkiEmojiPicker.js';
import { usePakkiEmojiPickerRuntime } from './emoji-catalog.js';
import styles from './pakki-emoji-picker.module.scss';
import type { PakkiEmojiPickerHandle } from './PakkiEmojiPicker.js';
import type { PakkiModalHandle } from '../overlays/PakkiModal.js';
import type * as Misskey from 'misskey-js';

const EMPTY_MENU_ITEMS = [] as const;

export type PakkiEmojiPickerDialogProps = {
	manualShowing?: boolean | null;
	anchorElement?: HTMLElement | null;
	showPinned?: boolean;
	pinnedEmojis?: readonly string[];
	asReactionPicker?: boolean;
	targetNote?: Misskey.entities.Note | null;
	choseAndClose?: boolean;
	onDone?: (emoji: string) => void;
	onClose?: () => void;
	onClosed?: () => void;
};

export function PakkiEmojiPickerDialog({
	manualShowing = null,
	anchorElement = null,
	showPinned = true,
	pinnedEmojis,
	asReactionPicker = false,
	targetNote = null,
	choseAndClose = true,
	onDone,
	onClose,
	onClosed,
}: PakkiEmojiPickerDialogProps) {
	const runtime = usePakkiEmojiPickerRuntime();
	const snapshot = useOptionalPakkiSnapshot();
	const mobile = isPakkiMobile(snapshot?.viewport);
	const [noteOrigin] = useState(() => {
		if (!asReactionPicker || !targetNote || !choseAndClose || manualShowing != null || !anchorElement?.isConnected) return null;
		const origin = anchorElement.closest<HTMLElement>('[data-pakki-reaction-origin="true"]');
		if (!origin || origin.closest('[data-pakki-note-action-drawer-root]')) return null;
		const popup = runtime.emojiPickerStyle === 'popup' || (runtime.emojiPickerStyle !== 'drawer' && runtime.menuStyle === 'popup');
		const drawer = mobile && !popup;
		const rect = drawer ? anchorElement.getBoundingClientRect() : null;
		return { origin, trigger: anchorElement, drawer, anchorX: rect?.width ? rect.left + rect.width / 2 : undefined };
	});
	const modalRef = useRef<PakkiModalHandle | null>(null);
	const pickerRef = useRef<PakkiEmojiPickerHandle | null>(null);
	const focusTimerRef = useRef<number | null>(null);
	const pendingPick = useRef<(() => void) | null>(null);
	const closing = useRef(false);
	const isClosing = useCallback(() => closing.current, []);
	const commitPick = useCallback(() => {
		const submit = pendingPick.current;
		pendingPick.current = null;
		submit?.();
	}, []);

	useEffect(() => () => {
		if (focusTimerRef.current != null && typeof window !== 'undefined') {
			window.clearTimeout(focusTimerRef.current);
			focusTimerRef.current = null;
		}
		// A replacement picker can unmount this one before its closing animation finishes.
		commitPick();
	}, [commitPick]);

	const handleChosen = useCallback((emoji: string, close?: () => void) => {
		if (noteOrigin) {
			pendingPick.current = () => onDone?.(emoji);
		} else {
			onDone?.(emoji);
		}
		if (!choseAndClose) return;
		if (close) close();
		else modalRef.current?.close();
	}, [choseAndClose, noteOrigin, onDone]);

	const handleClose = useCallback(() => {
		closing.current = true;
		onClose?.();
	}, [onClose]);

	const handleClosed = useCallback(() => {
		if (noteOrigin && !noteOrigin.drawer && noteOrigin.trigger.isConnected) {
			noteOrigin.trigger.focus({ preventScroll: true });
		}
		commitPick();
		onClosed?.();
	}, [commitPick, noteOrigin, onClosed]);

	const handleOpening = useCallback(() => {
		pickerRef.current?.reset();
		pickerRef.current?.focus();

		if (typeof window !== 'undefined') {
			if (focusTimerRef.current != null) {
				window.clearTimeout(focusTimerRef.current);
			}
			focusTimerRef.current = window.setTimeout(() => {
				focusTimerRef.current = null;
				pickerRef.current?.focus();
			}, 10);
		}
	}, []);

	if (noteOrigin?.drawer) {
		return h(PakkiNoteActionDrawer, {
			originEl: noteOrigin.origin,
			anchorX: noteOrigin.anchorX,
			items: EMPTY_MENU_ITEMS,
			panel: {
				label: pakkiI18n.ts.doReaction,
				trigger: noteOrigin.trigger,
				animation: runtime.animation,
				onClosing: handleClose,
				render: close => h(PakkiEmojiPicker, {
					showPinned,
					inNoteDrawer: true,
					pinnedEmojis,
					asReactionPicker: true,
					targetNote,
					asDrawer: true,
					isClosing,
					onChosen: (emoji) => handleChosen(emoji, close),
					onEsc: close,
				}),
			},
			onClose: handleClosed,
		});
	}

	return h(PakkiModal, {
		ref: modalRef,
		zPriority: 'middle',
		preferType: runtime.emojiPickerStyle ?? 'auto',
		menuStyle: runtime.menuStyle ?? 'auto',
		hasInteractionWithOtherFocusTrappedEls: true,
		transparentBg: true,
		manualShowing,
		anchorElement,
		onClick: () => modalRef.current?.close(),
		onEsc: () => modalRef.current?.close(),
		onOpening: handleOpening,
		onClose: handleClose,
		onClosed: handleClosed,
		renderContent: ({ type, maxHeight }) => h(PakkiEmojiPicker, {
			ref: pickerRef,
			className: cx('_popup', '_shadow', type === 'drawer' && styles.drawer, mobile && styles.mobilePopup),
			showPinned,
			pinnedEmojis,
			asReactionPicker,
			targetNote,
			asDrawer: type === 'drawer',
			maxHeight,
			isClosing: noteOrigin ? isClosing : undefined,
			onChosen: handleChosen,
			onEsc: () => modalRef.current?.close(),
		}),
	});
}

registerLazyPakkiOverlay('emoji-picker-dialog', PakkiEmojiPickerDialog);
