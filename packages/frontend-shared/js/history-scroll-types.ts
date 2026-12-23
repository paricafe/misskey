/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { CursorBoundarySnapshot } from './cursor-window.js';
import type { DomScrollAnchor } from './dom-scroll-anchor.js';

export interface HistoryScrollSnapshot<Q = unknown, W = unknown> {
	readonly historyKey: string;
	readonly queryState: Q;
	readonly cursorBoundary?: Omit<CursorBoundarySnapshot, 'epoch'>;
	readonly windowData: W | null;
	readonly anchor: DomScrollAnchor | null;
	readonly pinnedAtOrigin: boolean;
	readonly fallbackScrollTop: number;
}
