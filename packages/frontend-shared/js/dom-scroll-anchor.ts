/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type ScrollAxis = 'normal' | 'column-reverse';
export type LoadDirection = 'older' | 'newer';

export interface DomScrollAnchor {
	readonly id: string;
	readonly visualOffset: number;
	readonly itemId?: string;
}

export interface VirtualSubAnchor {
	readonly itemId: string;
	readonly anchorId: string;
	readonly withinItemOffset: number;
}

export interface AnchorCaptureOptions {
	readonly container: HTMLElement | null;
	readonly root: HTMLElement;
	readonly axis?: ScrollAxis;
	readonly stickyInsetStart?: number;
	readonly stickyInsetEnd?: number;
	readonly selector?: string;
}

export interface ViewportBounds {
	readonly start: number;
	readonly end: number;
	readonly rawStart: number;
	readonly height: number;
}

const DEFAULT_ANCHOR_SELECTOR = '[data-scroll-anchor]';

export function isPinnedAtAxisOrigin(
	container: HTMLElement | null,
	axis: ScrollAxis = 'normal',
	tolerance = 1,
): boolean {
	const raw = container != null ? container.scrollTop : (typeof window !== 'undefined' ? window.scrollY : 0);
	if (axis === 'column-reverse') {
		return Math.abs(raw) <= tolerance;
	}
	return raw <= tolerance;
}

export function getViewportBounds(
	container: HTMLElement | null,
	stickyInsetStart = 0,
	stickyInsetEnd = 0,
): ViewportBounds {
	if (container != null) {
		const rect = container.getBoundingClientRect();
		const rawStart = rect.top + container.clientTop;
		const height = container.clientHeight || rect.height;
		const start = rawStart + stickyInsetStart;
		const end = Math.max(start, rawStart + height - stickyInsetEnd);
		return { start, end, rawStart, height };
	}
	const height = typeof window !== 'undefined' ? window.innerHeight : 0;
	const start = stickyInsetStart;
	const end = Math.max(start, height - stickyInsetEnd);
	return { start, end, rawStart: 0, height };
}

interface MeasuredAnchorCandidate {
	readonly id: string;
	readonly el: HTMLElement;
	readonly rect: DOMRect;
}

function findVirtualItemElement(root: HTMLElement, itemId: string): HTMLElement | null {
	const rows = root.querySelectorAll<HTMLElement>('[data-virtual-item]');
	for (const row of Array.from(rows)) {
		if (row.getAttribute('data-virtual-item') === itemId) {
			return row;
		}
	}
	return null;
}

function collectLeafCandidates(root: HTMLElement, selector: string): MeasuredAnchorCandidate[] {
	const rawNodes = Array.from(root.querySelectorAll<HTMLElement>(selector));
	if (root.matches?.(selector) && !rawNodes.includes(root)) {
		rawNodes.unshift(root);
	}
	if (rawNodes.length === 0) return [];

	const valid: MeasuredAnchorCandidate[] = [];
	const validSet = new Set<HTMLElement>();
	for (const el of rawNodes) {
		const id = el.getAttribute('data-scroll-anchor');
		if (!id) continue;
		const rect = el.getBoundingClientRect();
		if (rect.height <= 0) continue;
		valid.push({ id, el, rect });
		validSet.add(el);
	}

	if (valid.length <= 1) return valid;

	const hasValidAnchorDescendant = new Set<HTMLElement>();
	for (const item of valid) {
		let parent = item.el.parentElement;
		while (parent != null && parent !== root.parentElement) {
			if (validSet.has(parent)) {
				hasValidAnchorDescendant.add(parent);
			}
			parent = parent.parentElement;
		}
	}

	if (hasValidAnchorDescendant.size === 0) return valid;
	return valid.filter((candidate) => !hasValidAnchorDescendant.has(candidate.el));
}

export function findDomAnchorElement(
	root: HTMLElement,
	id: string,
	selector = DEFAULT_ANCHOR_SELECTOR,
	preferredTop?: number,
	itemId?: string,
): { el: HTMLElement; rect: DOMRect } | null {
	const searchRoot = itemId != null ? findVirtualItemElement(root, itemId) : root;
	if (searchRoot == null) return null;
	const leaves = collectLeafCandidates(searchRoot, selector);
	let chosen: { el: HTMLElement; rect: DOMRect } | null = null;
	let bestDistance = Infinity;
	for (const candidate of leaves) {
		if (candidate.id !== id) continue;
		if (preferredTop == null) {
			chosen = { el: candidate.el, rect: candidate.rect };
			continue;
		}
		const distance = Math.abs(candidate.rect.top - preferredTop);
		if (chosen == null || distance <= bestDistance + 0.5) {
			chosen = { el: candidate.el, rect: candidate.rect };
			bestDistance = distance;
		}
	}
	return chosen;
}

function selectVisibleAnchorCandidate(
	candidates: readonly MeasuredAnchorCandidate[],
	bounds: ViewportBounds,
	axis: ScrollAxis,
): MeasuredAnchorCandidate | null {
	if (axis === 'column-reverse') {
		let bestNearEnd: MeasuredAnchorCandidate | null = null;
		let bestStraddling: MeasuredAnchorCandidate | null = null;
		for (const c of candidates) {
			if (c.rect.bottom <= bounds.start + 0.5 || c.rect.top >= bounds.end) continue;
			if (c.rect.bottom <= bounds.end + 2) {
				if (bestNearEnd == null || c.rect.bottom > bestNearEnd.rect.bottom) {
					bestNearEnd = c;
				}
			} else if (bestStraddling == null || c.rect.top > bestStraddling.rect.top) {
				bestStraddling = c;
			}
		}
		return bestNearEnd ?? bestStraddling;
	}

	let bestUnoccluded: MeasuredAnchorCandidate | null = null;
	let bestStraddling: MeasuredAnchorCandidate | null = null;
	for (const c of candidates) {
		if (c.rect.bottom <= bounds.start + 0.5 || c.rect.top >= bounds.end) continue;
		if (c.rect.top >= bounds.start - 2) {
			if (bestUnoccluded == null || c.rect.top < bestUnoccluded.rect.top) {
				bestUnoccluded = c;
			}
		} else if (bestStraddling == null || c.rect.bottom > bestStraddling.rect.bottom) {
			bestStraddling = c;
		}
	}
	return bestUnoccluded ?? bestStraddling;
}

export function captureVisibleDomAnchor(opts: AnchorCaptureOptions): DomScrollAnchor | null {
	const axis = opts.axis ?? 'normal';
	const selector = opts.selector ?? DEFAULT_ANCHOR_SELECTOR;
	const candidates = collectLeafCandidates(opts.root, selector);
	if (candidates.length === 0) return null;

	const bounds = getViewportBounds(opts.container, opts.stickyInsetStart ?? 0, opts.stickyInsetEnd ?? 0);
	const chosen = selectVisibleAnchorCandidate(candidates, bounds, axis);
	if (chosen == null) return null;
	const itemEl = chosen.el.closest<HTMLElement>('[data-virtual-item]');
	const rawItemId = itemEl != null && itemEl !== chosen.el && opts.root.contains(itemEl)
		? itemEl.getAttribute('data-virtual-item')
		: null;
	return rawItemId && rawItemId !== chosen.id
		? {
			id: chosen.id,
			visualOffset: chosen.rect.top - bounds.start,
			itemId: rawItemId,
		}
		: {
			id: chosen.id,
			visualOffset: chosen.rect.top - bounds.start,
		};
}

export function computeAnchorScrollDelta(
	opts: AnchorCaptureOptions,
	previous: DomScrollAnchor | null,
): number {
	if (previous == null) return 0;
	const bounds = getViewportBounds(opts.container, opts.stickyInsetStart ?? 0, opts.stickyInsetEnd ?? 0);
	const expectedTop = bounds.start + previous.visualOffset;
	const found = findDomAnchorElement(opts.root, previous.id, opts.selector ?? DEFAULT_ANCHOR_SELECTOR, expectedTop, previous.itemId);
	if (found == null) return 0;
	const currentOffset = found.rect.top - bounds.start;
	const delta = currentOffset - previous.visualOffset;
	return Math.abs(delta) > 0.5 ? delta : 0;
}

export function captureVirtualSubAnchor(opts: AnchorCaptureOptions): VirtualSubAnchor | null {
	const axis = opts.axis ?? 'normal';
	const selector = opts.selector ?? DEFAULT_ANCHOR_SELECTOR;
	const candidates = collectLeafCandidates(opts.root, selector);
	if (candidates.length === 0) return null;

	const bounds = getViewportBounds(opts.container, opts.stickyInsetStart ?? 0, opts.stickyInsetEnd ?? 0);
	const chosen = selectVisibleAnchorCandidate(candidates, bounds, axis);
	if (chosen == null) return null;

	const itemEl = chosen.el.closest<HTMLElement>('[data-virtual-item]');
	if (itemEl == null || itemEl === chosen.el || !opts.root.contains(itemEl)) {
		return null;
	}
	const itemId = itemEl.getAttribute('data-virtual-item');
	if (!itemId) return null;
	const itemRect = itemEl.getBoundingClientRect();
	if (itemRect.height <= 0) return null;

	return {
		itemId,
		anchorId: chosen.id,
		withinItemOffset: chosen.rect.top - itemRect.top,
	};
}

export function computeVirtualSubAnchorDelta(
	opts: AnchorCaptureOptions,
	previous: VirtualSubAnchor | null,
): number {
	if (previous == null) return 0;
	const itemEl = findVirtualItemElement(opts.root, previous.itemId);
	if (itemEl == null) return 0;
	const itemRect = itemEl.getBoundingClientRect();
	if (itemRect.height <= 0) return 0;

	const bounds = getViewportBounds(opts.container, opts.stickyInsetStart ?? 0, opts.stickyInsetEnd ?? 0);
	if (itemRect.bottom <= bounds.start + 0.5 || itemRect.top >= bounds.end) {
		return 0;
	}

	const expectedTop = itemRect.top + previous.withinItemOffset;
	const found = findDomAnchorElement(itemEl, previous.anchorId, opts.selector ?? DEFAULT_ANCHOR_SELECTOR, expectedTop);
	if (found == null) return 0;
	const currentWithinOffset = found.rect.top - itemRect.top;
	const delta = currentWithinOffset - previous.withinItemOffset;
	return Math.abs(delta) > 0.5 ? delta : 0;
}
