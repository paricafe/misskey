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
	fabRect: { left: number; top: number; right: number; bottom: number } | null;
};

export type MorphPortalHostResolution = {
	host: HTMLElement | null;
	containingBlock: HTMLElement | null;
	zIndex: number;
	inPakkiShell: boolean;
};

const MODAL_OR_OVERLAY_SELECTOR = '._modalBg, ._popup, [role="dialog"], [data-pakki-layer-z], [data-pakki-note-action-drawer-root]';
const CONTAIN_LAYOUT_PAINT_RE = /\b(layout|paint|strict|content)\b/;
const WILL_CHANGE_CB_RE = /\b(transform|perspective|filter)\b/;

function isElementVisible(el: Element): el is HTMLElement {
	if (!el.isConnected) return false;
	const rect = el.getBoundingClientRect();
	return rect.width > 0 && rect.height > 0;
}

export function resolveFixedContainingBlock(host: HTMLElement | null): HTMLElement | null {
	if (!host || typeof window === 'undefined') return null;
	let el: HTMLElement | null = host;
	while (el && el !== window.document.body && el !== window.document.documentElement) {
		const cs = window.getComputedStyle(el) as CSSStyleDeclaration & { webkitBackdropFilter?: string };
		const hasTransform = Boolean(cs.transform && cs.transform !== 'none');
		const hasPerspective = Boolean(cs.perspective && cs.perspective !== 'none');
		const hasFilter = Boolean(cs.filter && cs.filter !== 'none');
		const hasBackdrop = Boolean(
			(cs.backdropFilter && cs.backdropFilter !== 'none')
			|| (cs.webkitBackdropFilter && cs.webkitBackdropFilter !== 'none'),
		);
		const hasContain = CONTAIN_LAYOUT_PAINT_RE.test(cs.contain ?? '');
		const hasWillChange = WILL_CHANGE_CB_RE.test(cs.willChange ?? '');
		if (hasTransform || hasPerspective || hasFilter || hasBackdrop || hasContain || hasWillChange) {
			return el;
		}
		el = el.parentElement;
	}
	return null;
}

export function readFixedContainingBlockOrigin(cbEl: HTMLElement | null): { x: number; y: number } {
	if (!cbEl) return { x: 0, y: 0 };
	const rect = cbEl.getBoundingClientRect();
	return {
		x: rect.left + (cbEl.clientLeft || 0),
		y: rect.top + (cbEl.clientTop || 0),
	};
}

export function resolveMorphPortalHost(
	anchorEl: HTMLElement | null,
	fallbackZ: () => number,
): MorphPortalHostResolution {
	if (typeof window === 'undefined' || !window.document?.body) {
		return {
			host: null,
			containingBlock: null,
			zIndex: 1_000_000,
			inPakkiShell: false,
		};
	}

	const stage = anchorEl?.closest?.('[data-pakki-stage="true"]') as HTMLElement | null;
	const isInModal = Boolean(anchorEl?.closest?.(MODAL_OR_OVERLAY_SELECTOR));

	if (isInModal || !stage) {
		return {
			host: window.document.body,
			containingBlock: null,
			zIndex: fallbackZ(),
			inPakkiShell: false,
		};
	}

	return {
		host: stage,
		containingBlock: stage,
		zIndex: 22,
		inPakkiShell: true,
	};
}

export function measureSafeContentBounds(anchorEl?: Element | null, padding = 8): SafeContentBounds {
	const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
	const vh = typeof window !== 'undefined' ? window.innerHeight : 860;
	const isInsideModal = Boolean(anchorEl?.closest?.(MODAL_OR_OVERLAY_SELECTOR));
	if (typeof window === 'undefined' || isInsideModal) {
		return {
			top: padding,
			bottom: vh - padding,
			left: padding,
			right: vw - padding,
			isInsideModal,
			fabRect: null,
		};
	}

	let safeTop = padding;
	let safeBottom = vh - padding;

	const topSelectors = '[data-pakki-topbar="true"], [data-pakki-sticky-header="true"]';
	for (const el of window.document.querySelectorAll(topSelectors)) {
		if (!isElementVisible(el)) continue;
		const r = el.getBoundingClientRect();
		if (r.top < vh * 0.45 && r.bottom > safeTop && r.bottom < vh * 0.6) {
			safeTop = Math.max(safeTop, Math.ceil(r.bottom) + 8);
		}
	}

	const bottomSelectors = '[data-pakki-mobile-dock="true"], [data-pakki-sticky-footer="true"]';
	for (const el of window.document.querySelectorAll(bottomSelectors)) {
		if (!isElementVisible(el)) continue;
		const r = el.getBoundingClientRect();
		if (r.top > vh * 0.45 && r.top < safeBottom) {
			safeBottom = Math.min(safeBottom, Math.floor(r.top) - 10);
		}
	}

	let fabRect: SafeContentBounds['fabRect'] = null;
	for (const el of window.document.querySelectorAll('[data-pakki-mobile-fab="true"]')) {
		if (!isElementVisible(el)) continue;
		const r = el.getBoundingClientRect();
		fabRect = {
			left: r.left,
			top: r.top,
			right: r.right,
			bottom: r.bottom,
		};
		break;
	}

	if (safeBottom - safeTop < 96) {
		return {
			top: padding,
			bottom: vh - padding,
			left: padding,
			right: vw - padding,
			isInsideModal: false,
			fabRect: null,
		};
	}

	return {
		top: safeTop,
		bottom: safeBottom,
		left: padding,
		right: vw - padding,
		isInsideModal: false,
		fabRect,
	};
}

export function computeEffectiveBottom(safe: SafeContentBounds, left: number, width: number): number {
	const fab = safe.fabRect;
	if (!fab) return safe.bottom;
	const overlapsX = left < fab.right + 8 && left + width > fab.left - 8;
	if (!overlapsX) return safe.bottom;
	const fabBound = Math.floor(fab.top) - 10;
	return fabBound - safe.top >= 96 ? Math.min(safe.bottom, fabBound) : safe.bottom;
}

export function computeEffectiveTriggerOpacity(
	anchorEl: HTMLElement | null,
	portalHost: HTMLElement | null,
): number {
	if (!anchorEl || typeof window === 'undefined') return 1;
	let opacity = 1;
	let el: HTMLElement | null = anchorEl;
	while (el && el !== portalHost && el !== window.document.documentElement) {
		const raw = window.getComputedStyle(el).opacity;
		const parsed = raw === '' ? 1 : Number.parseFloat(raw);
		if (Number.isFinite(parsed)) {
			opacity *= parsed;
		}
		el = el.parentElement;
	}
	return Math.max(0, Math.min(1, opacity));
}
