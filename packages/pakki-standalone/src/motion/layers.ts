/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type PakkiLayerTier = 'popover' | 'modal' | 'lightbox' | 'menu' | 'dialog' | 'toast';

const TIER_BASE: Record<PakkiLayerTier, number> = {
	popover: 1_000_000,
	modal: 2_000_000,
	lightbox: 2_500_000,
	menu: 3_000_000,
	dialog: 3_200_000,
	toast: 3_500_000,
};

let zSeq = 0;

export function claimZIndex(tier: PakkiLayerTier, anchorEl?: Element | null): number {
	zSeq += 2;
	const base = TIER_BASE[tier];
	const hostLayer = anchorEl?.closest?.('[data-pakki-layer-z]');
	if (hostLayer) {
		const rawParentZ = Number.parseInt(hostLayer.getAttribute('data-pakki-layer-z') ?? '0', 10);
		if (Number.isFinite(rawParentZ) && rawParentZ > 0) {
			return Math.max(base, rawParentZ + 100) + zSeq;
		}
	}
	return base + zSeq;
}

type DismissEntry = {
	id: number;
	zIndex: number;
	onDismiss: () => void;
};

let nextLayerId = 1;
const activeDismissLayers = new Map<number, DismissEntry>();
let keyBound = false;

function handleGlobalEscape(ev: KeyboardEvent): void {
	if (ev.key !== 'Escape' || activeDismissLayers.size === 0) return;
	let topEntry: DismissEntry | null = null;
	for (const entry of activeDismissLayers.values()) {
		if (!topEntry || entry.zIndex >= topEntry.zIndex) {
			topEntry = entry;
		}
	}
	if (!topEntry) return;
	ev.preventDefault();
	ev.stopPropagation();
	topEntry.onDismiss();
}

export function registerDismissableLayer(zIndex: number, onDismiss: () => void): () => void {
	const id = nextLayerId++;
	activeDismissLayers.set(id, { id, zIndex, onDismiss });
	if (typeof window !== 'undefined' && !keyBound) {
		keyBound = true;
		window.addEventListener('keydown', handleGlobalEscape, true);
	}
	return () => {
		activeDismissLayers.delete(id);
	};
}

export function getTopDismissableLayerZIndex(): number {
	let top = 0;
	for (const entry of activeDismissLayers.values()) {
		if (entry.zIndex > top) top = entry.zIndex;
	}
	return top;
}

export type SafeContentBounds = {
	top: number;
	bottom: number;
	left: number;
	right: number;
	isInsideModal: boolean;
};

function isElementVisible(el: Element): boolean {
	if (!el.isConnected) return false;
	const rect = el.getBoundingClientRect();
	return rect.width > 0 && rect.height > 0;
}

export function measureSafeContentBounds(anchorEl?: Element | null, padding = 8): SafeContentBounds {
	const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
	const vh = typeof window !== 'undefined' ? window.innerHeight : 860;
	const isInsideModal = Boolean(anchorEl?.closest?.('[data-pakki-layer-z]'));
	if (typeof window === 'undefined' || isInsideModal) {
		return {
			top: padding,
			bottom: vh - padding,
			left: padding,
			right: vw - padding,
			isInsideModal,
		};
	}

	let safeTop = padding;
	let safeBottom = vh - padding;

	const topSelectors = '[data-pakki-topbar="true"], [data-pakki-sticky-header="true"]';
	for (const el of window.document.querySelectorAll(topSelectors)) {
		if (!isElementVisible(el)) continue;
		const r = el.getBoundingClientRect();
		if (r.top < vh * 0.45 && r.bottom > safeTop && r.bottom < vh * 0.6) {
			safeTop = Math.max(safeTop, Math.ceil(r.bottom) + 4);
		}
	}

	const bottomSelectors = '[data-pakki-mobile-dock="true"], [data-pakki-sticky-footer="true"]';
	for (const el of window.document.querySelectorAll(bottomSelectors)) {
		if (!isElementVisible(el)) continue;
		const r = el.getBoundingClientRect();
		if (r.top > vh * 0.5 && r.top < safeBottom) {
			safeBottom = Math.min(safeBottom, Math.floor(r.top) - 4);
		}
	}

	if (safeBottom - safeTop < 120) {
		return {
			top: padding,
			bottom: vh - padding,
			left: padding,
			right: vw - padding,
			isInsideModal: false,
		};
	}

	return {
		top: safeTop,
		bottom: safeBottom,
		left: padding,
		right: vw - padding,
		isInsideModal: false,
	};
}
