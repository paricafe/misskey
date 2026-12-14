/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type PakkiModalPreferType = 'popup' | 'dialog' | 'drawer' | 'auto';
export type PakkiModalType = 'popup' | 'dialog' | 'drawer';

export type PakkiModalAnchor = {
	x: 'center' | 'left' | 'right' | string;
	y: 'center' | 'top' | 'bottom' | string;
};

export type PakkiRect = {
	left: number;
	top: number;
	width: number;
	height: number;
};

export type PakkiViewportBox = {
	innerWidth: number;
	innerHeight: number;
	scrollX: number;
	scrollY: number;
};

const MODAL_MARGIN = 16;
const MODAL_SCROLLBAR = 16;

export function resolvePakkiModalType(
	preferType: PakkiModalPreferType,
	env: {
		menuStyle?: 'auto' | 'popup' | 'drawer';
		isTouchUsing: boolean;
		isSmartphone: boolean;
		hasAnchor: boolean;
	},
): PakkiModalType {
	if (env.isSmartphone && preferType !== 'dialog') return env.hasAnchor ? 'popup' : 'dialog';
	if (preferType !== 'auto') {
		return preferType;
	}
	if (env.menuStyle === 'drawer') {
		return 'drawer';
	}
	return env.hasAnchor ? 'popup' : 'dialog';
}

export function computePakkiAnchoredPosition({ anchorRect, viewport, width, height, minHeight = 4 * 44 + 16, gap = 6, align = 'center' }: {
	minHeight?: number;
	gap?: number;
	align?: 'start' | 'center';
	anchorRect: PakkiRect;
	viewport: PakkiRect;
	width: number;
	height: number;
}) {
	const margin = 12;
	const minX = viewport.left + margin;
	const minY = viewport.top + margin;
	const maxWidth = Math.max(0, viewport.width - margin * 2);
	const availableHeight = Math.max(0, viewport.height - margin * 2);
	const bottom = minY + availableHeight;
	const centerX = anchorRect.left + anchorRect.width / 2;
	const below = anchorRect.top + anchorRect.height + gap;
	const above = anchorRect.top - gap;
	const spaceBelow = bottom - below;
	const spaceAbove = above - minY;
	// Preserve a usable scroll area when the keyboard leaves little room on either side.
	const maxHeight = Math.min(availableHeight, Math.max(minHeight, spaceAbove, spaceBelow));
	const w = Math.min(width, maxWidth);
	const h = Math.min(height, maxHeight);
	const flip = h > spaceBelow && spaceAbove > spaceBelow;
	const preferredLeft = align === 'start' ? anchorRect.left : centerX - w / 2;
	const left = Math.max(minX, Math.min(preferredLeft, minX + maxWidth - w));
	const top = Math.max(minY, Math.min(flip ? above - h : below, bottom - h));
	const origin = Math.max(0, Math.min(centerX - left, w));
	return { left, top, maxWidth, maxHeight, transformOrigin: `${origin}px ${flip ? 'bottom' : 'top'}` };
}

export function getPakkiFixedContainer(el: HTMLElement | null): HTMLElement | null {
	if (!el || typeof window === 'undefined') return null;
	let current: HTMLElement | null = el;
	while (current && current !== window.document.body) {
		if (window.getComputedStyle(current).position === 'fixed') {
			return current;
		}
		current = current.parentElement;
	}
	return null;
}

export function computePakkiModalPopupPosition({
	anchorRect,
	contentSize,
	viewport,
	anchor = { x: 'center', y: 'bottom' },
	fixed = false,
	noOverlap = true,
}: {
	anchorRect: PakkiRect;
	contentSize: { width: number; height: number };
	viewport: PakkiViewportBox;
	anchor?: PakkiModalAnchor;
	fixed?: boolean;
	noOverlap?: boolean;
}): {
	left: number;
	top: number;
	maxHeight: number | undefined;
	transformOrigin: string;
} {
	const { width, height } = contentSize;
	const { innerWidth, innerHeight, scrollX, scrollY } = viewport;

	const x = anchorRect.left + (fixed ? 0 : scrollX);
	const y = anchorRect.top + (fixed ? 0 : scrollY);

	let left = 0;
	let top = 0;

	if (anchor.x === 'center') {
		left = x + (anchorRect.width / 2) - (width / 2);
	} else if (anchor.x === 'right') {
		left = x + anchorRect.width;
	}

	if (anchor.y === 'center') {
		top = y - (height / 2);
	} else if (anchor.y === 'bottom') {
		top = y + anchorRect.height;
	}

	let maxHeight: number | undefined;

	if (fixed) {
		if (left + width > innerWidth - MODAL_SCROLLBAR) {
			left = (innerWidth - MODAL_SCROLLBAR) - width;
		}

		const underSpace = ((innerHeight - MODAL_SCROLLBAR) - MODAL_MARGIN) - top;
		const upperSpace = anchorRect.top - MODAL_MARGIN;

		if (top + height > (innerHeight - MODAL_SCROLLBAR) - MODAL_MARGIN) {
			if (noOverlap && anchor.x === 'center') {
				if (underSpace >= upperSpace / 3) {
					maxHeight = underSpace;
				} else {
					maxHeight = upperSpace;
					top = (upperSpace + MODAL_MARGIN) - height;
				}
			} else {
				top = ((innerHeight - MODAL_SCROLLBAR) - MODAL_MARGIN) - height;
			}
		} else {
			maxHeight = underSpace;
		}
	} else {
		if (left + width - scrollX > innerWidth - MODAL_SCROLLBAR) {
			left = (innerWidth - MODAL_SCROLLBAR) - width + scrollX - 1;
		}

		const underSpace = ((innerHeight - MODAL_SCROLLBAR) - MODAL_MARGIN) - (top - scrollY);
		const upperSpace = anchorRect.top - MODAL_MARGIN;

		if (top + height - scrollY > (innerHeight - MODAL_SCROLLBAR) - MODAL_MARGIN) {
			if (noOverlap && anchor.x === 'center') {
				if (underSpace >= upperSpace / 3) {
					maxHeight = underSpace;
				} else {
					maxHeight = upperSpace;
					top = scrollY + ((upperSpace + MODAL_MARGIN) - height);
				}
			} else {
				top = ((innerHeight - MODAL_SCROLLBAR) - MODAL_MARGIN) - height + scrollY - 1;
			}
		} else {
			maxHeight = underSpace;
		}
	}

	if (top < 0) top = MODAL_MARGIN;
	if (left < 0) left = 0;

	let transformOriginX = 'center';
	let transformOriginY = 'center';

	const anchorBottom = anchorRect.top + anchorRect.height + (fixed ? 0 : scrollY);
	const anchorTop = anchorRect.top + (fixed ? 0 : scrollY);
	const anchorRight = anchorRect.left + anchorRect.width + (fixed ? 0 : scrollX);
	const anchorLeft = anchorRect.left + (fixed ? 0 : scrollX);

	if (top >= anchorBottom) {
		transformOriginY = 'top';
	} else if ((top + height) <= anchorTop) {
		transformOriginY = 'bottom';
	}

	if (left >= anchorRight) {
		transformOriginX = 'left';
	} else if ((left + width) <= anchorLeft) {
		transformOriginX = 'right';
	}

	return {
		left,
		top,
		maxHeight,
		transformOrigin: `${transformOriginX} ${transformOriginY}`,
	};
}

export function computePakkiTooltipPosition({
	anchorRect,
	point,
	contentSize,
	viewport,
	direction = 'top',
	align = 'center',
	alignOffset = 0,
	innerMargin = 0,
}: {
	anchorRect?: PakkiRect | null;
	point?: { x: number; y: number };
	contentSize: { width: number; height: number };
	viewport: PakkiViewportBox;
	direction?: 'top' | 'bottom' | 'left' | 'right';
	align?: 'top' | 'bottom' | 'left' | 'right' | 'center';
	alignOffset?: number;
	innerMargin?: number;
}): {
	left: number;
	top: number;
	transformOrigin: string;
	resolvedDirection: 'top' | 'bottom' | 'left' | 'right';
} {
	const HORIZONTAL_MARGIN = 1;
	const { width: contentWidth, height: contentHeight } = contentSize;
	const { innerWidth, innerHeight, scrollX, scrollY } = viewport;

	const clampHorizontal = (rawLeft: number) => {
		let l = rawLeft - contentWidth / 2;
		if (l + contentWidth - scrollX > innerWidth) {
			l = innerWidth - contentWidth + scrollX - HORIZONTAL_MARGIN;
		}
		if (l < scrollX) l = scrollX;
		return l;
	};

	const calcTop = () => {
		const left = anchorRect
			? clampHorizontal(anchorRect.left + scrollX + anchorRect.width / 2)
			: clampHorizontal(point?.x ?? 0);
		const top = anchorRect
			? (anchorRect.top + scrollY - contentHeight) - innerMargin
			: ((point?.y ?? 0) - contentHeight) - innerMargin;
		return { left, top };
	};

	const calcBottom = () => {
		const left = anchorRect
			? clampHorizontal(anchorRect.left + scrollX + anchorRect.width / 2)
			: clampHorizontal(point?.x ?? 0);
		const top = anchorRect
			? (anchorRect.top + scrollY + anchorRect.height) + innerMargin
			: (point?.y ?? 0) + innerMargin;
		return { left, top };
	};

	const calcRawLeft = () => (anchorRect
		? (anchorRect.left + scrollX - contentWidth) - innerMargin
		: ((point?.x ?? 0) - contentWidth) - innerMargin);

	const calcLeft = () => {
		let left = Math.max(HORIZONTAL_MARGIN, calcRawLeft());
		let top = anchorRect
			? anchorRect.top + scrollY + anchorRect.height / 2
			: (point?.y ?? 0);
		top -= contentHeight / 2;
		if (top + contentHeight - scrollY > innerHeight) {
			top = innerHeight - contentHeight + scrollY - HORIZONTAL_MARGIN;
		}
		if (left < scrollX) left = scrollX;
		return { left, top };
	};

	const calcRight = () => {
		let left = anchorRect
			? (anchorRect.left + anchorRect.width + scrollX) + innerMargin
			: (point?.x ?? 0) + innerMargin;
		let top = 0;
		if (anchorRect) {
			if (align === 'top') {
				top = anchorRect.top + scrollY + alignOffset;
			} else if (align !== 'bottom') {
				top = anchorRect.top + scrollY + anchorRect.height / 2 - contentHeight / 2;
			}
		} else {
			top = (point?.y ?? 0) - contentHeight / 2;
		}
		left = Math.max(HORIZONTAL_MARGIN, left);
		if (top + contentHeight - scrollY > innerHeight) {
			top = innerHeight - contentHeight + scrollY - HORIZONTAL_MARGIN;
		}
		if (left < scrollX) left = scrollX;
		return { left, top };
	};

	switch (direction) {
		case 'top': {
			const pos = calcTop();
			if (pos.top - scrollY < 0) {
				const flipped = calcBottom();
				return { ...flipped, transformOrigin: 'center top', resolvedDirection: 'bottom' };
			}
			return { ...pos, transformOrigin: 'center bottom', resolvedDirection: 'top' };
		}
		case 'bottom': {
			return { ...calcBottom(), transformOrigin: 'center top', resolvedDirection: 'bottom' };
		}
		case 'left': {
			if (calcRawLeft() - scrollX < 0) {
				const flipped = calcRight();
				return { ...flipped, transformOrigin: 'left center', resolvedDirection: 'right' };
			}
			return { ...calcLeft(), transformOrigin: 'right center', resolvedDirection: 'left' };
		}
		case 'right': {
			return { ...calcRight(), transformOrigin: 'left center', resolvedDirection: 'right' };
		}
	}
}

export function computePakkiSubmenuPosition({
	anchorRect,
	rootRect,
	submenuSize,
	viewport,
	anchorOffsetWidth,
}: {
	anchorRect: PakkiRect;
	rootRect: PakkiRect;
	submenuSize: { width: number; height: number };
	viewport: { innerWidth: number; innerHeight: number };
	anchorOffsetWidth: number;
}): { left: number; top: number } {
	let left = anchorOffsetWidth;
	let top = (anchorRect.top - rootRect.top) - 8;

	if (rootRect.left + left + submenuSize.width >= viewport.innerWidth - MODAL_MARGIN) {
		left = -submenuSize.width;
	}
	if (rootRect.top + top + submenuSize.height >= viewport.innerHeight - MODAL_MARGIN) {
		top = (viewport.innerHeight - MODAL_MARGIN) - rootRect.top - submenuSize.height;
	}

	return { left, top };
}

export function computePakkiPredictionConePolygon({
	clientX,
	itemRect,
	rootRect,
	childRect,
}: {
	clientX: number;
	itemRect: PakkiRect;
	rootRect: PakkiRect;
	childRect: PakkiRect;
}): {
	polygon: string;
	direction: 'toRight' | 'toLeft';
} {
	const isChildRight = childRect.left > rootRect.left;
	const CURSOR_SIDE_X_PADDING = 3;
	const CHILD_SIDE_Y_PADDING_BASE = 70;
	const CHILD_SIDE_Y_PADDING_EXTEND = 30;
	const SCALE_FACTOR_COMPUTE_DISTANCE = 300;
	const localMouseX = clientX - itemRect.left;
	const scaleFactor = isChildRight
		? Math.min(itemRect.width - localMouseX, SCALE_FACTOR_COMPUTE_DISTANCE) / SCALE_FACTOR_COMPUTE_DISTANCE
		: Math.min(localMouseX, SCALE_FACTOR_COMPUTE_DISTANCE) / SCALE_FACTOR_COMPUTE_DISTANCE;
	const cursorSideXPadding = isChildRight ? CURSOR_SIDE_X_PADDING : -CURSOR_SIDE_X_PADDING;
	const childSideYPadding = CHILD_SIDE_Y_PADDING_BASE + CHILD_SIDE_Y_PADDING_EXTEND * scaleFactor;
	const cursorSideX = localMouseX - cursorSideXPadding;
	const childSideTopY = (childRect.top - rootRect.top) - childSideYPadding;
	const childSideBottomY = (childRect.top + childRect.height - rootRect.top) + childSideYPadding;

	if (isChildRight) {
		return {
			direction: 'toRight',
			polygon: `polygon(${cursorSideX}px 0px, 101% ${childSideTopY}px, 101% ${childSideBottomY}px)`,
		};
	}
	return {
		direction: 'toLeft',
		polygon: `polygon(0% ${childSideTopY}px, 0% ${childSideBottomY}px, ${cursorSideX}px 0px)`,
	};
}

export function computePakkiPredictionConePolygonWithY({
	clientX,
	itemRect,
	rootRect,
	childRect,
}: {
	clientX: number;
	itemRect: PakkiRect;
	rootRect: PakkiRect;
	childRect: PakkiRect;
}): {
	polygon: string;
	direction: 'toRight' | 'toLeft';
	cursorSideX: number;
	childSideTopY: number;
	childSideBottomY: number;
} {
	const isChildRight = childRect.left > rootRect.left;
	const CURSOR_SIDE_X_PADDING = 3;
	const CHILD_SIDE_Y_PADDING_BASE = 70;
	const CHILD_SIDE_Y_PADDING_EXTEND = 30;
	const SCALE_FACTOR_COMPUTE_DISTANCE = 300;
	const localMouseX = clientX - itemRect.left;
	const localMouseY = (itemRect.top + itemRect.height / 2) - rootRect.top;
	const scaleFactor = isChildRight
		? Math.min(itemRect.width - localMouseX, SCALE_FACTOR_COMPUTE_DISTANCE) / SCALE_FACTOR_COMPUTE_DISTANCE
		: Math.min(localMouseX, SCALE_FACTOR_COMPUTE_DISTANCE) / SCALE_FACTOR_COMPUTE_DISTANCE;
	const cursorSideXPadding = isChildRight ? CURSOR_SIDE_X_PADDING : -CURSOR_SIDE_X_PADDING;
	const childSideYPadding = CHILD_SIDE_Y_PADDING_BASE + CHILD_SIDE_Y_PADDING_EXTEND * scaleFactor;
	const cursorSideX = localMouseX - cursorSideXPadding;
	const childSideTopY = (childRect.top - rootRect.top) - childSideYPadding;
	const childSideBottomY = (childRect.top + childRect.height - rootRect.top) + childSideYPadding;

	return {
		direction: isChildRight ? 'toRight' : 'toLeft',
		cursorSideX,
		childSideTopY,
		childSideBottomY,
		polygon: isChildRight
			? `polygon(${cursorSideX}px ${localMouseY}px, 101% ${childSideTopY}px, 101% ${childSideBottomY}px)`
			: `polygon(0% ${childSideTopY}px, 0% ${childSideBottomY}px, ${cursorSideX}px ${localMouseY}px)`,
	};
}

export function computePakkiUserPopupPosition({
	sourceRect,
	viewport,
	popupWidth = 300,
}: {
	sourceRect: PakkiRect;
	viewport: PakkiViewportBox;
	popupWidth?: number;
}): { left: number; top: number } {
	const rawLeft = (sourceRect.left + sourceRect.width / 2 - popupWidth / 2) + viewport.scrollX;
	const clampedLeft = Math.min(
		Math.max(1, rawLeft),
		Math.max(1, viewport.innerWidth + viewport.scrollX - popupWidth - 1),
	);
	const top = sourceRect.top + sourceRect.height + viewport.scrollY;
	return {
		left: clampedLeft,
		top,
	};
}

export function computePakkiLightboxSourceTransform({
	fit,
	contentRenderingRect,
	sourceRect,
}: {
	fit: string;
	contentRenderingRect: PakkiRect;
	sourceRect: PakkiRect;
}): { x: number; y: number; scale: number } {
	const scale = fit === 'cover'
		? Math.max(sourceRect.width / contentRenderingRect.width, sourceRect.height / contentRenderingRect.height)
		: Math.min(sourceRect.width / contentRenderingRect.width, sourceRect.height / contentRenderingRect.height);

	const sourceContentWidth = contentRenderingRect.width * scale;
	const sourceContentHeight = contentRenderingRect.height * scale;
	const sourceContentLeft = sourceRect.left + (sourceRect.width - sourceContentWidth) / 2;
	const sourceContentTop = sourceRect.top + (sourceRect.height - sourceContentHeight) / 2;

	return {
		x: sourceContentLeft - contentRenderingRect.left * scale,
		y: sourceContentTop - contentRenderingRect.top * scale,
		scale,
	};
}

export function clampPakkiLightboxPan(
	nextTransform: { x: number; y: number; scale: number },
	containerSize: { width: number; height: number },
	panMargin = 24,
): { x: number; y: number; scale: number } {
	if (nextTransform.scale <= 1) {
		return {
			x: 0,
			y: 0,
			scale: nextTransform.scale,
		};
	}

	const minX = containerSize.width - containerSize.width * nextTransform.scale - panMargin;
	const minY = containerSize.height - containerSize.height * nextTransform.scale - panMargin;

	return {
		x: Math.min(panMargin, Math.max(minX, nextTransform.x)),
		y: Math.min(panMargin, Math.max(minY, nextTransform.y)),
		scale: nextTransform.scale,
	};
}

export function formatPakkiHms(ms: number): string {
	const safeMs = Number.isFinite(ms) && ms > 0 ? ms : 0;
	let seconds = Math.floor(safeMs / 1000);
	const hours = Math.floor(seconds / 3600);
	seconds %= 3600;
	const minutes = Math.floor(seconds / 60);
	seconds %= 60;
	const pad = (n: number) => String(n).padStart(2, '0');
	return hours > 0
		? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
		: `${pad(minutes)}:${pad(seconds)}`;
}
