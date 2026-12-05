/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef } from 'react';
import type * as Misskey from 'misskey-js';
import { PakkiModal } from '../overlays/PakkiModal.js';
import type { PakkiModalHandle } from '../overlays/PakkiModal.js';
import { cx, h } from '../shell/h.js';
import { PakkiEmojiPicker } from './PakkiEmojiPicker.js';
import type { PakkiEmojiPickerHandle } from './PakkiEmojiPicker.js';
import { usePakkiEmojiPickerRuntime } from './emoji-catalog.js';
import styles from './pakki-emoji-picker.module.scss';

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
	const modalRef = useRef<PakkiModalHandle | null>(null);
	const pickerRef = useRef<PakkiEmojiPickerHandle | null>(null);
	const focusTimerRef = useRef<number | null>(null);

	useEffect(() => () => {
		if (focusTimerRef.current != null && typeof window !== 'undefined') {
			window.clearTimeout(focusTimerRef.current);
			focusTimerRef.current = null;
		}
	}, []);

	const handleChosen = useCallback((emoji: string) => {
		onDone?.(emoji);
		if (choseAndClose) {
			modalRef.current?.close();
		}
	}, [choseAndClose, onDone]);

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
		onClose,
		onClosed,
		renderContent: ({ type, maxHeight }) => h(PakkiEmojiPicker, {
			ref: pickerRef,
			className: cx('_popup', '_shadow', type === 'drawer' && styles.drawer),
			showPinned,
			pinnedEmojis,
			asReactionPicker,
			targetNote,
			asDrawer: type === 'drawer',
			maxHeight,
			onChosen: handleChosen,
			onEsc: () => modalRef.current?.close(),
		}),
	});
}
