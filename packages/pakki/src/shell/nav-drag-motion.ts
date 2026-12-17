/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { PakkiNavItem } from '../core/types.js';

export const PAKKI_NAV_CASCADE_STEP_MS = 26;
export const PAKKI_NAV_CASCADE_MAX_MS = 156;
export const PAKKI_NAV_MORE_ID = 'more';

export type PakkiNavDragSource = 'primary' | 'drawer' | 'more';

export type DragSlotRectEntry = {
	id: string;
	rect: Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right' | 'width' | 'height'>;
};

export type PakkiNavDropTarget =
	| { kind: 'primary'; id: string; position: 'before' | 'after'; slotIndex: number }
	| { kind: 'drawer'; id: string; position: 'before' | 'after'; slotIndex: number }
	| { kind: 'more'; id: string; position: 'before' | 'after'; slotIndex: number }
	| { kind: 'moreInto' }
	| { kind: 'drawerRemove' }
	| null;

export type PakkiNavActiveDrag = {
	source: PakkiNavDragSource;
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
	more?: PakkiNavListMotion;
};

export type ComputeNavDragMotionOptions = {
	active: Pick<PakkiNavActiveDrag, 'source' | 'item'> | null;
	dropTarget: PakkiNavDropTarget;
	primaryIds: readonly string[];
	drawerIds: readonly string[];
	moreIds?: readonly string[];
	primaryStride: number;
	drawerStride: number;
	moreStride?: number;
	moreExpanded?: boolean;
	prevPrimaryOffsets?: Readonly<Record<string, number>>;
	prevDrawerOffsets?: Readonly<Record<string, number>>;
	prevMoreOffsets?: Readonly<Record<string, number>>;
	prevPrimaryTrailingOffset?: number;
	prevDrawerTrailingOffset?: number;
	prevMoreTrailingOffset?: number;
	animate: boolean;
};

export function computeListStride(items: readonly DragSlotRectEntry[], fallbackRowHeight?: number): number {
	for (let i = 0; i + 1 < items.length; i++) {
		if (items[i].id !== PAKKI_NAV_MORE_ID) {
			return Math.max(1, Math.round(items[i + 1].rect.top - items[i].rect.top));
		}
	}
	const nonFolder = items.find((entry) => entry.id !== PAKKI_NAV_MORE_ID);
	if (nonFolder) {
		return Math.max(1, Math.round(nonFolder.rect.height + 2));
	}
	if (fallbackRowHeight && fallbackRowHeight > 0) {
		return Math.max(1, Math.round(fallbackRowHeight + 2));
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

function computePrimaryListOffsets(opts: {
	ids: readonly string[];
	stride: number;
	active: Pick<PakkiNavActiveDrag, 'source' | 'item'>;
	dropTarget: PakkiNavDropTarget;
	prevOffsets?: Readonly<Record<string, number>>;
	prevTrailingOffset?: number;
	animate: boolean;
}): PakkiNavListMotion {
	const { ids, stride, active, dropTarget, prevOffsets, prevTrailingOffset, animate } = opts;
	const n = ids.length;
	const offsets = new Array<number>(n).fill(0);
	let placeholderIdx = -1;
	let trailingOffsetY = 0;
	let waveOriginIdx = 0;

	if (active.source === 'primary') {
		const dragIdx = ids.indexOf(active.item.id);
		placeholderIdx = dragIdx;

		if (dropTarget?.kind === 'primary' && dragIdx >= 0) {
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
			&& (dropTarget?.kind === 'drawer' || dropTarget?.kind === 'drawerRemove' || dropTarget?.kind === 'more' || dropTarget?.kind === 'moreInto')
		) {
			for (let i = dragIdx + 1; i < n; i++) {
				offsets[i] = -stride;
			}
			trailingOffsetY = -stride;
			waveOriginIdx = Math.min(n, dragIdx + 1);
		} else if (dragIdx >= 0) {
			waveOriginIdx = dragIdx;
		}
	} else if (dropTarget?.kind === 'primary' && active.item.id !== PAKKI_NAV_MORE_ID) {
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

function computeMoreListOffsets(opts: {
	ids: readonly string[];
	stride: number;
	active: Pick<PakkiNavActiveDrag, 'source' | 'item'>;
	dropTarget: PakkiNavDropTarget;
	prevOffsets?: Readonly<Record<string, number>>;
	prevTrailingOffset?: number;
	animate: boolean;
}): PakkiNavListMotion {
	const { ids, stride, active, dropTarget, prevOffsets, prevTrailingOffset, animate } = opts;
	const n = ids.length;
	const offsets = new Array<number>(n).fill(0);
	let placeholderIdx = -1;
	let trailingOffsetY = 0;
	let waveOriginIdx = 0;

	if (active.source === 'more') {
		const dragIdx = ids.indexOf(active.item.id);
		placeholderIdx = dragIdx;

		if (dropTarget?.kind === 'more' && dragIdx >= 0) {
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
		} else if (dragIdx >= 0 && (dropTarget?.kind === 'drawer' || dropTarget?.kind === 'primary')) {
			for (let i = dragIdx + 1; i < n; i++) {
				offsets[i] = -stride;
			}
			trailingOffsetY = -stride;
			waveOriginIdx = Math.min(n, dragIdx + 1);
		} else if (dragIdx >= 0) {
			waveOriginIdx = dragIdx;
		}
	} else if (active.item.id !== PAKKI_NAV_MORE_ID) {
		if (dropTarget?.kind === 'more') {
			const slot = Math.max(0, Math.min(n, dropTarget.slotIndex));
			for (let i = slot; i < n; i++) {
				offsets[i] = stride;
			}
			trailingOffsetY = stride;
			waveOriginIdx = slot;
		} else if (dropTarget?.kind === 'moreInto') {
			trailingOffsetY = stride;
			waveOriginIdx = n;
		}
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

function computeDrawerListOffsets(opts: {
	ids: readonly string[];
	stride: number;
	moreStride: number;
	moreExpanded: boolean;
	active: Pick<PakkiNavActiveDrag, 'source' | 'item'>;
	dropTarget: PakkiNavDropTarget;
	prevOffsets?: Readonly<Record<string, number>>;
	prevTrailingOffset?: number;
	animate: boolean;
}): PakkiNavListMotion {
	const { ids, stride, moreStride, moreExpanded, active, dropTarget, prevOffsets, prevTrailingOffset, animate } = opts;
	const n = ids.length;
	const offsets = new Array<number>(n).fill(0);
	const moreIdx = ids.indexOf(PAKKI_NAV_MORE_ID);
	let placeholderIdx = -1;
	let trailingOffsetY = 0;
	let waveOriginIdx = 0;

	if (active.source === 'drawer') {
		const dragIdx = ids.indexOf(active.item.id);
		placeholderIdx = dragIdx;

		if (dropTarget?.kind === 'drawer' && dragIdx >= 0) {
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
		} else if (dragIdx >= 0 && dropTarget?.kind === 'primary') {
			for (let i = dragIdx + 1; i < n; i++) {
				offsets[i] = -stride;
			}
			trailingOffsetY = -stride;
			waveOriginIdx = Math.min(n, dragIdx + 1);
		} else if (dragIdx >= 0 && (dropTarget?.kind === 'more' || dropTarget?.kind === 'moreInto') && active.item.id !== PAKKI_NAV_MORE_ID) {
			for (let i = dragIdx + 1; i < n; i++) {
				offsets[i] -= stride;
			}
			trailingOffsetY -= stride;
			if (moreExpanded && moreIdx >= 0) {
				for (let i = moreIdx + 1; i < n; i++) {
					offsets[i] += moreStride;
				}
				trailingOffsetY += moreStride;
			}
			waveOriginIdx = Math.min(n, dragIdx + 1);
		} else if (dragIdx >= 0) {
			waveOriginIdx = dragIdx;
		}
	} else if (active.source === 'more') {
		if (dropTarget?.kind === 'drawer') {
			const slot = Math.max(0, Math.min(n, dropTarget.slotIndex));
			for (let i = slot; i < n; i++) {
				offsets[i] += stride;
			}
			trailingOffsetY += stride;
			if (moreExpanded && moreIdx >= 0) {
				for (let i = moreIdx + 1; i < n; i++) {
					offsets[i] -= moreStride;
				}
				trailingOffsetY -= moreStride;
			}
			waveOriginIdx = slot;
		} else if (dropTarget?.kind === 'primary' && moreExpanded && moreIdx >= 0) {
			for (let i = moreIdx + 1; i < n; i++) {
				offsets[i] -= moreStride;
			}
			trailingOffsetY -= moreStride;
			waveOriginIdx = Math.min(n, moreIdx + 1);
		}
	} else if (active.source === 'primary') {
		if (dropTarget?.kind === 'drawer') {
			const slot = Math.max(0, Math.min(n, dropTarget.slotIndex));
			for (let i = slot; i < n; i++) {
				offsets[i] = stride;
			}
			trailingOffsetY = stride;
			waveOriginIdx = slot;
		} else if ((dropTarget?.kind === 'more' || dropTarget?.kind === 'moreInto') && moreExpanded && moreIdx >= 0) {
			for (let i = moreIdx + 1; i < n; i++) {
				offsets[i] = moreStride;
			}
			trailingOffsetY = moreStride;
			waveOriginIdx = Math.min(n, moreIdx + 1);
		}
	}

	if (placeholderIdx >= 0 && placeholderIdx < n) {
		offsets[placeholderIdx] = 0;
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
		moreIds = [],
		primaryStride,
		drawerStride,
		moreStride = drawerStride,
		moreExpanded = false,
		prevPrimaryOffsets,
		prevDrawerOffsets,
		prevMoreOffsets,
		prevPrimaryTrailingOffset,
		prevDrawerTrailingOffset,
		prevMoreTrailingOffset,
		animate,
	} = opts;

	if (!active) {
		return {
			primary: createIdleListMotion(primaryIds),
			drawer: createIdleListMotion(drawerIds),
			more: createIdleListMotion(moreIds),
		};
	}

	return {
		primary: computePrimaryListOffsets({
			ids: primaryIds,
			stride: primaryStride,
			active,
			dropTarget,
			prevOffsets: prevPrimaryOffsets,
			prevTrailingOffset: prevPrimaryTrailingOffset,
			animate,
		}),
		drawer: computeDrawerListOffsets({
			ids: drawerIds,
			stride: drawerStride,
			moreStride,
			moreExpanded,
			active,
			dropTarget,
			prevOffsets: prevDrawerOffsets,
			prevTrailingOffset: prevDrawerTrailingOffset,
			animate,
		}),
		more: computeMoreListOffsets({
			ids: moreIds,
			stride: moreStride,
			active,
			dropTarget,
			prevOffsets: prevMoreOffsets,
			prevTrailingOffset: prevMoreTrailingOffset,
			animate,
		}),
	};
}
