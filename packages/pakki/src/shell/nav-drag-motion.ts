/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { PakkiNavItem } from '../core/types.js';

export const PAKKI_NAV_CASCADE_STEP_MS = 26;
export const PAKKI_NAV_CASCADE_MAX_MS = 156;

export type DragSlotRectEntry = {
	id: string;
	rect: Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right' | 'width' | 'height'>;
};

export type PakkiNavDropTarget =
	| { kind: 'primary'; id: string; position: 'before' | 'after'; slotIndex: number }
	| { kind: 'drawer'; id: string; position: 'before' | 'after'; slotIndex: number }
	| { kind: 'drawerRemove' }
	| null;

export type PakkiNavActiveDrag = {
	source: 'primary' | 'drawer';
	item: PakkiNavItem;
	pointerX: number;
	pointerY: number;
	offsetX: number;
	offsetY: number;
	width: number;
};

export type PakkiNavItemShift = {
	offsetY: number;
	delayMs: number;
	isPlaceholder: boolean;
};

export type PakkiNavTrailingShift = {
	offsetY: number;
	delayMs: number;
};

export type PakkiNavListMotion = {
	shifts: Record<string, PakkiNavItemShift>;
	trailingShift: PakkiNavTrailingShift;
};

export type PakkiNavDragMotion = {
	primary: PakkiNavListMotion;
	drawer: PakkiNavListMotion;
};

export type ComputeNavDragMotionOptions = {
	active: Pick<PakkiNavActiveDrag, 'source' | 'item'> | null;
	dropTarget: PakkiNavDropTarget;
	primaryIds: readonly string[];
	drawerIds: readonly string[];
	primaryStride: number;
	drawerStride: number;
	prevPrimaryOffsets?: Readonly<Record<string, number>>;
	prevDrawerOffsets?: Readonly<Record<string, number>>;
	prevPrimaryTrailingOffset?: number;
	prevDrawerTrailingOffset?: number;
	animate: boolean;
};

export function computeListStride(items: readonly DragSlotRectEntry[]): number {
	if (items.length >= 2) {
		return Math.max(1, Math.round(items[1].rect.top - items[0].rect.top));
	}
	if (items.length === 1) {
		return Math.max(1, Math.round(items[0].rect.height + 2));
	}
	return 40;
}

function createIdleListMotion(ids: readonly string[]): PakkiNavListMotion {
	const shifts: Record<string, PakkiNavItemShift> = {};
	for (const id of ids) {
		shifts[id] = { offsetY: 0, delayMs: 0, isPlaceholder: false };
	}
	return {
		shifts,
		trailingShift: { offsetY: 0, delayMs: 0 },
	};
}

function buildListMotion(opts: {
	ids: readonly string[];
	offsets: readonly number[];
	placeholderIdx: number;
	trailingOffsetY: number;
	waveOriginIdx: number;
	prevOffsets?: Readonly<Record<string, number>>;
	prevTrailingOffset?: number;
	animate: boolean;
}): PakkiNavListMotion {
	const {
		ids,
		offsets,
		placeholderIdx,
		trailingOffsetY,
		waveOriginIdx,
		prevOffsets,
		prevTrailingOffset = 0,
		animate,
	} = opts;
	const n = ids.length;
	const changedIndices: number[] = [];

	for (let i = 0; i < n; i++) {
		const prev = prevOffsets?.[ids[i]] ?? 0;
		if (offsets[i] !== prev) {
			changedIndices.push(i);
		}
	}
	if (trailingOffsetY !== prevTrailingOffset) {
		changedIndices.push(n);
	}

	changedIndices.sort((a, b) => {
		const da = Math.abs(a - waveOriginIdx);
		const db = Math.abs(b - waveOriginIdx);
		return da !== db ? da - db : a - b;
	});

	const delayByIndex = new Map<number, number>();
	if (animate) {
		changedIndices.forEach((idx, rank) => {
			delayByIndex.set(idx, Math.min(rank * PAKKI_NAV_CASCADE_STEP_MS, PAKKI_NAV_CASCADE_MAX_MS));
		});
	}

	const shifts: Record<string, PakkiNavItemShift> = {};
	for (let i = 0; i < n; i++) {
		shifts[ids[i]] = {
			offsetY: offsets[i],
			delayMs: delayByIndex.get(i) ?? 0,
			isPlaceholder: i === placeholderIdx,
		};
	}

	return {
		shifts,
		trailingShift: {
			offsetY: trailingOffsetY,
			delayMs: delayByIndex.get(n) ?? 0,
		},
	};
}

function computeSingleListOffsets(opts: {
	kind: 'primary' | 'drawer';
	ids: readonly string[];
	stride: number;
	active: Pick<PakkiNavActiveDrag, 'source' | 'item'>;
	dropTarget: PakkiNavDropTarget;
	prevOffsets?: Readonly<Record<string, number>>;
	prevTrailingOffset?: number;
	animate: boolean;
}): PakkiNavListMotion {
	const { kind, ids, stride, active, dropTarget, prevOffsets, prevTrailingOffset, animate } = opts;
	const n = ids.length;
	const offsets = new Array<number>(n).fill(0);
	let placeholderIdx = -1;
	let trailingOffsetY = 0;
	let waveOriginIdx = 0;

	if (active.source === kind) {
		const dragIdx = ids.indexOf(active.item.id);
		placeholderIdx = dragIdx;

		if (dropTarget?.kind === kind && dragIdx >= 0) {
			const slot = Math.max(0, Math.min(n, dropTarget.slotIndex));
			if (slot > dragIdx + 1) {
				for (let i = dragIdx + 1; i < slot; i++) {
					offsets[i] = -stride;
				}
				waveOriginIdx = dragIdx + 1;
			} else if (slot < dragIdx) {
				for (let i = slot; i < dragIdx; i++) {
					offsets[i] = stride;
				}
				waveOriginIdx = Math.max(0, dragIdx - 1);
			}
		} else if (
			dragIdx >= 0
			&& ((kind === 'primary' && (dropTarget?.kind === 'drawer' || dropTarget?.kind === 'drawerRemove'))
				|| (kind === 'drawer' && dropTarget?.kind === 'primary'))
		) {
			for (let i = dragIdx + 1; i < n; i++) {
				offsets[i] = -stride;
			}
			trailingOffsetY = -stride;
			waveOriginIdx = Math.min(n, dragIdx + 1);
		} else if (dragIdx >= 0) {
			waveOriginIdx = dragIdx;
		}
	} else if (dropTarget?.kind === kind) {
		const slot = Math.max(0, Math.min(n, dropTarget.slotIndex));
		for (let i = slot; i < n; i++) {
			offsets[i] = stride;
		}
		trailingOffsetY = stride;
		waveOriginIdx = slot;
	}

	return buildListMotion({
		ids,
		offsets,
		placeholderIdx,
		trailingOffsetY,
		waveOriginIdx,
		prevOffsets,
		prevTrailingOffset,
		animate,
	});
}

export function computeNavDragMotion(opts: ComputeNavDragMotionOptions): PakkiNavDragMotion {
	const {
		active,
		dropTarget,
		primaryIds,
		drawerIds,
		primaryStride,
		drawerStride,
		prevPrimaryOffsets,
		prevDrawerOffsets,
		prevPrimaryTrailingOffset,
		prevDrawerTrailingOffset,
		animate,
	} = opts;

	if (!active) {
		return {
			primary: createIdleListMotion(primaryIds),
			drawer: createIdleListMotion(drawerIds),
		};
	}

	return {
		primary: computeSingleListOffsets({
			kind: 'primary',
			ids: primaryIds,
			stride: primaryStride,
			active,
			dropTarget,
			prevOffsets: prevPrimaryOffsets,
			prevTrailingOffset: prevPrimaryTrailingOffset,
			animate,
		}),
		drawer: computeSingleListOffsets({
			kind: 'drawer',
			ids: drawerIds,
			stride: drawerStride,
			active,
			dropTarget,
			prevOffsets: prevDrawerOffsets,
			prevTrailingOffset: prevDrawerTrailingOffset,
			animate,
		}),
	};
}
