/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import { useOptionalPakkiBridge } from '../core/host-context.js';
import { matchPakkiReactRoute, parsePakkiRouteContext } from '../core/route-registry.js';
import { pakkiI18n } from '../core/runtime.js';
import { h } from '../shell/h.js';
import { PakkiButton } from '../ui/PakkiButton.js';
import { PakkiModalWindow } from './PakkiModalWindow.js';
import { mountPakkiOverlay } from './PakkiOverlayHost.js';
import styles from './pakki-overlays.module.scss';
import type { PakkiModalWindowHandle } from './PakkiModalWindow.js';

export type PakkiPageWindowDialogProps = {
	initialPath: string;
	onClosed?: () => void;
};

export function PakkiPageWindowDialog({
	initialPath,
	onClosed,
}: PakkiPageWindowDialogProps) {
	const bridge = useOptionalPakkiBridge();
	const modalRef = useRef<PakkiModalWindowHandle | null>(null);
	const [currentPath] = useState(initialPath);

	const matched = useMemo(() => matchPakkiReactRoute(currentPath), [currentPath]);
	const context = useMemo(() => parsePakkiRouteContext(currentPath), [currentPath]);

	const handleClose = useCallback(() => {
		modalRef.current?.close();
	}, []);

	const handleExpand = useCallback(() => {
		modalRef.current?.close();
		bridge?.actions.navigate(currentPath);
	}, [bridge, currentPath]);

	return h(PakkiModalWindow, {
		ref: modalRef,
		width: 720,
		height: 760,
		header: h('div', { className: styles.pageWindowHeaderRow },
			h('span', { className: styles.pageWindowPath }, context.fullPath),
			h(PakkiButton, {
				small: true,
				rounded: true,
				onClick: handleExpand,
			}, h('i', { className: 'ti ti-maximize' }), ' ', pakkiI18n.ts.openInWindow),
		),
		onClick: handleClose,
		onClose: handleClose,
		onEsc: handleClose,
		onClosed,
	},
	h('div', { className: styles.pageWindowBody, 'data-pakki-page-window': context.fullPath },
		matched
			? matched.entry.render(matched.params, matched.context)
			: h('div', { className: styles.dialogPadding }, pakkiI18n.ts.notFound),
	),
	);
}

export function pakkiOpenPageWindow(
	initialPath: string,
	onClosed?: () => void,
): { dispose: () => void; closed: Promise<void> } {
	let resolveClosed!: () => void;
	const closed = new Promise<void>((resolve) => {
		resolveClosed = resolve;
	});
	let finished = false;
	const finish = () => {
		if (finished) return;
		finished = true;
		onClosed?.();
		resolveClosed();
	};
	const handle = mountPakkiOverlay((dispose) => h(PakkiPageWindowDialog, {
		initialPath,
		onClosed: () => {
			dispose();
			finish();
		},
	}));
	return {
		dispose: () => {
			handle.dispose();
			finish();
		},
		closed,
	};
}
