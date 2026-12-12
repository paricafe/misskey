/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	forwardRef,
	useCallback,
	useImperativeHandle,
	useRef,
} from 'react';
import { useOptionalPakkiSnapshot } from '../core/host-context.js';
import { isPakkiMobile } from '../core/viewport.js';
import { pakkiI18n } from '../core/runtime.js';
import { cx, h } from '../shell/h.js';
import { PakkiButton } from '../ui/PakkiButton.js';
import { PakkiModal } from './PakkiModal.js';
import styles from './pakki-overlays.module.scss';
import type { PakkiModalHandle } from './PakkiModal.js';
import type { ReactNode } from 'react';

export type PakkiModalWindowHandle = {
	close: () => void;
};

export type PakkiModalWindowProps = {
	withOkButton?: boolean;
	withCloseButton?: boolean;
	okButtonDisabled?: boolean;
	width?: number;
	height?: number;
	isSmartphone?: boolean;
	header?: ReactNode;
	footer?: ReactNode;
	children?: ReactNode;
	onClick?: () => void;
	onClose?: () => void;
	onClosed?: () => void;
	onOk?: () => void;
	onEsc?: () => void;
};

export const PakkiModalWindow = forwardRef<PakkiModalWindowHandle, PakkiModalWindowProps>(({
	withOkButton = false,
	withCloseButton = true,
	okButtonDisabled = false,
	width = 400,
	height = 500,
	isSmartphone: isSmartphoneProp,
	header,
	footer,
	children,
	onClick,
	onClose,
	onClosed,
	onOk,
	onEsc,
}, ref) => {
	const snapshot = useOptionalPakkiSnapshot();
	const isSmartphone = isSmartphoneProp ?? isPakkiMobile(snapshot?.viewport);
	const modalRef = useRef<PakkiModalHandle | null>(null);

	const close = useCallback(() => {
		modalRef.current?.close();
	}, []);

	useImperativeHandle(ref, () => ({ close }), [close]);

	return h(PakkiModal, {
		ref: modalRef,
		preferType: isSmartphone ? 'auto' : 'dialog',
		popupMinHeight: Math.min(300, height),
		isSmartphone,
		onClick,
		onClosed,
		onEsc,
		renderContent: ({ type }) => {
			const anchored = type === 'popup';
			return h('div', {
				className: cx(styles.modalWindowRoot, anchored && styles.modalWindowAnchored),
				role: 'dialog',
				'aria-modal': true,
				style: { width: `${width}px`, height: anchored ? `${height}px` : `min(${height}px, 100%)` },
			},
			h('div', { className: styles.modalWindowHeader },
				withCloseButton && h('button', {
					type: 'button',
					className: cx('_button', styles.modalWindowHeaderButton),
					'data-testid': 'modal-window-close',
					'aria-label': pakkiI18n.ts.close,
					onClick: () => onClose?.(),
				}, h('i', { className: 'ti ti-x' })),
				h('span', { className: styles.modalWindowTitle }, header),
				withOkButton && h('div', { className: styles.modalWindowOkWrap },
					h(PakkiButton, {
						primary: true,
						gradate: true,
						small: true,
						rounded: true,
						disabled: okButtonDisabled,
						onClick: () => onOk?.(),
					}, pakkiI18n.ts.done, ' ', h('i', { className: 'ti ti-check' })),
				),
			),
			h('div', { className: styles.modalWindowBody }, children),
			footer != null && h('div', { className: styles.modalWindowFooter }, footer),
			);
		},
	});
});
