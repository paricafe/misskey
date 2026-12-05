/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { mountPakkiOverlay } from '../overlays/PakkiOverlayHost.js';
import { h } from '../shell/h.js';
import { PakkiPostFormDialog } from './PakkiPostFormDialog.js';
import type { PakkiPostFormDialogProps } from './PakkiPostFormDialog.js';

const activePostFormDisposers = new Set<() => void>();

export function pakkiPost(props: PakkiPostFormDialogProps = {}): Promise<void> {
	return new Promise((resolve) => {
		let settled = false;
		let handleDispose: (() => void) | null = null;

		const settle = () => {
			if (settled) return;
			settled = true;
			if (handleDispose) {
				activePostFormDisposers.delete(handleDispose);
				handleDispose();
				handleDispose = null;
			}
			resolve();
		};

		const handle = mountPakkiOverlay((dispose) => h(PakkiPostFormDialog, {
			...props,
			onClosed: () => {
				props.onClosed?.();
				dispose();
				if (!settled) {
					settled = true;
					activePostFormDisposers.delete(dispose);
					resolve();
				}
			},
		}));

		handleDispose = () => {
			handle.dispose();
			settle();
		};
		activePostFormDisposers.add(handleDispose);
	});
}

export function resetPakkiPostFormsForTest(): void {
	for (const dispose of [...activePostFormDisposers]) {
		dispose();
	}
	activePostFormDisposers.clear();
}
