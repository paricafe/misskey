/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useOptionalPakkiSnapshot } from '../core/host-context.js';
import { isPakkiMobile } from '../core/viewport.js';
import { pakkiI18n } from '../core/runtime.js';
import { shouldAnimatePakki } from '../core/pakki-motion.js';
import { PAKKI_LAYER_BANDS } from '../core/pakki-layers.js';
import { isSystemPrefersReducedMotion } from '../core/pakki-locks.js';
import { PakkiBlurhashCanvas } from '../note/PakkiBlurhashCanvas.js';
import { PakkiImageRetry, usePakkiImageReveal } from '../note/use-pakki-image-reveal.js';
import { cx, h } from '../shell/h.js';
import { PakkiLoading } from '../ui/PakkiLoading.js';
import { PakkiPopupMenu } from './PakkiPopupMenu.js';
import { PakkiMediaControls } from './PakkiLightboxControls.js';
import {
	clampPakkiLightboxPan,
	computePakkiLightboxSourceTransform,
} from './overlay-position.js';
import { acquirePakkiFocusTrap, claimPakkiZIndex, isTopPakkiFocusTrap, lockPakkiBodyScroll } from './overlay-stack.js';
import styles from './pakki-lightbox.module.scss';
import type { PakkiMenuItemInput } from './PakkiMenu.js';
import type { CSSProperties, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';

export type PakkiLightboxContent = {
	id: string;
	type: 'image' | 'video' | 'audio';
	url: string;
	thumbnailUrl?: string | null;
	width?: number | null;
	height?: number | null;
	filename?: string | null;
	isSensitive?: boolean;
	blurhash?: string | null;
	comment?: string | null;
	sourceElement?: HTMLElement | null;
};

export type PakkiMediaLightboxHandle = {
	close: () => void;
};

export type PakkiMediaLightboxProps = {
	contents: readonly PakkiLightboxContent[];
	defaultIndex?: number;
	initiallyRevealedContentIds?: readonly string[];
	highlightSensitiveMedia?: boolean;
	forceHideNsfw?: boolean;
	ignoreNsfw?: boolean;
	useNativeVideoAudioControls?: boolean;
	syncHistory?: boolean;
	portal?: boolean;
	buildExtraMenuItems?: (content: PakkiLightboxContent) => PakkiMenuItemInput[];
	onConfirmSensitiveReveal?: (content: PakkiLightboxContent) => Promise<boolean>;
	onClosed?: () => void;
};

function resolveSlidePadding(type: PakkiLightboxContent['type'], isSmartphone: boolean, useNativeControls: boolean) {
	const footerSize = (type === 'video' || type === 'audio') && !useNativeControls ? 80 : 0;
	return isSmartphone
		? { top: 40, right: 0, bottom: footerSize + 10, left: 0 }
		: { top: 40, right: 30, bottom: Math.max(30, footerSize + 10), left: 30 };
}

function calcRenderingSize(
	content: PakkiLightboxContent,
	padding: { top: number; right: number; bottom: number; left: number },
	viewport?: { width: number; height: number },
) {
	if (typeof window === 'undefined') return null;
	const source = content.sourceElement instanceof HTMLImageElement ? content.sourceElement : null;
	const { width, height } = content.width && content.height
		? content
		: { width: source?.naturalWidth, height: source?.naturalHeight };
	if (!width || !height) return null;
	const maxW = Math.max(1, (viewport?.width ?? window.innerWidth) - padding.left - padding.right);
	const maxH = Math.max(1, (viewport?.height ?? window.innerHeight) - padding.top - padding.bottom);
	const ratio = Math.min(maxW / width, maxH / height);
	return { width: width * ratio, height: height * ratio };
}

const OPEN_MS = 260;
const CLOSE_MS = 220;
const SETTLE_MS = 160;
const FULL_CLIP = 'inset(0px 0px 0px 0px round 0px)';

function getReturnOffset(stage: HTMLElement, rect: DOMRect) {
	const dock = stage.querySelector('[data-pakki-mobile-dock]')?.getBoundingClientRect();
	const header = stage.querySelector('[data-pakki-topbar]')?.getBoundingClientRect();
	const overlaps = (bar: DOMRect) => bar.height > 0 && rect.right > bar.left && rect.left < bar.right;
	if (dock && overlaps(dock) && rect.top < dock.top && rect.bottom > dock.top) return dock.top - rect.bottom;
	if (header && overlaps(header) && rect.bottom > header.bottom && rect.top < header.bottom) return header.bottom - rect.top;
	return 0;
}

function getSourceFrame(content: PakkiLightboxContent, main: HTMLElement, padding: ReturnType<typeof resolveSlidePadding>, closing: boolean) {
	const source = content.sourceElement;
	if (content.type !== 'image' || !source?.isConnected) return null;
	const rect = source.getBoundingClientRect();
	if (rect.width <= 0 || rect.height <= 0 || rect.left >= window.innerWidth || rect.top >= window.innerHeight || rect.right <= 0 || rect.bottom <= 0) return null;
	const tile = source.closest<HTMLElement>('[data-pakki-lightbox-source]');
	if (tile && tile.dataset.pakkiLightboxSource !== content.id) return null;
	const viewport = main.getBoundingClientRect();
	if (viewport.width <= 0 || viewport.height <= 0) return null;
	const size = calcRenderingSize(content, padding, viewport);
	if (!size) return null;
	const radius = Number.parseFloat(window.getComputedStyle(tile ?? source).borderTopLeftRadius) || 0;
	const fit = window.getComputedStyle(source).objectFit;
	const settle = closing && source instanceof HTMLImageElement ? prepareThumbnail(source, rect, fit, radius) : null;
	// The slide track can still be moving horizontally when Escape is pressed.
	const left = rect.left;
	const top = rect.top - viewport.top + (settle?.offset ?? 0);
	const right = viewport.width - left - rect.width;
	const bottom = viewport.height - top - rect.height;
	const { x, y, scale } = computePakkiLightboxSourceTransform({
		fit,
		contentRenderingRect: {
			...size,
			left: (viewport.width - size.width + padding.left - padding.right) / 2,
			top: (viewport.height - size.height + padding.top - padding.bottom) / 2,
		},
		sourceRect: { left, top, width: rect.width, height: rect.height },
	});
	return {
		settle,
		transform: `translate(${x}px, ${y}px) scale(${scale})`,
		clipPath: `inset(${top}px ${right}px ${bottom}px ${left}px round ${radius}px)`,
	};
}

// The thumbnail's note clips its children. Finish the slide inside the stage, under both bars.
function prepareThumbnail(source: HTMLImageElement, rect: DOMRect, fit: string, radius: number) {
	const stage = source.closest<HTMLElement>('[data-pakki-stage]');
	if (!stage) return null;
	const offset = getReturnOffset(stage, rect);
	if (!offset) return null;
	const fab = stage.querySelector<HTMLElement>('[data-pakki-mobile-fab]');
	const button = fab?.getBoundingClientRect();
	const covered = button && button.left < rect.right && button.right > rect.left
		&& button.top < rect.bottom + offset && button.bottom > rect.top + offset;
	const origin = stage.getBoundingClientRect();
	const image = window.document.createElement('img');
	image.alt = '';
	image.src = source.currentSrc || source.src;
	Object.assign(image.style, {
		position: 'absolute',
		pointerEvents: 'none',
		zIndex: PAKKI_LAYER_BANDS.inPagePopover,
		left: `${rect.left - origin.left}px`,
		top: `${rect.top - origin.top}px`,
		width: `${rect.width}px`,
		height: `${rect.height}px`,
		borderRadius: `${radius}px`,
		objectFit: fit,
	});
	return { stage, source, image, offset, fab: covered ? fab : null };
}

type SlideProps = {
	content: PakkiLightboxContent;
	activated: boolean;
	active: boolean;
	phase: 'enter' | 'exit' | 'idle';
	animated: boolean;
	initiallyRevealed: boolean;
	pixelatedZoom: boolean;
	onTogglePixelatedZoom: () => void;
	highlightSensitiveMedia: boolean;
	forceHideNsfw: boolean;
	ignoreNsfw: boolean;
	useNativeControls: boolean;
	isSmartphone: boolean;
	isTouchUsing: boolean;
	onSwipeOffsetX: (dx: number | null, vx: number) => void;
	onCloseRequest: () => void;
	onExitEnd: () => void;
	onConfirmSensitiveReveal?: (content: PakkiLightboxContent) => Promise<boolean>;
	buildExtraMenuItems?: (content: PakkiLightboxContent) => PakkiMenuItemInput[];
	onOpenMenu: (items: PakkiMenuItemInput[], anchorEl: HTMLElement | null) => void;
};

function PakkiLightboxSlide({
	content,
	activated,
	active,
	phase,
	animated,
	initiallyRevealed,
	pixelatedZoom,
	onTogglePixelatedZoom,
	highlightSensitiveMedia,
	forceHideNsfw,
	ignoreNsfw,
	useNativeControls,
	isSmartphone,
	isTouchUsing,
	onSwipeOffsetX,
	onCloseRequest,
	onExitEnd,
	onConfirmSensitiveReveal,
	buildExtraMenuItems,
	onOpenMenu,
}: SlideProps) {
	const shouldHideByDefault = !initiallyRevealed && (forceHideNsfw || (Boolean(content.isSensitive) && !ignoreNsfw));
	const [hidden, setHidden] = useState(shouldHideByDefault);
	const sourceImage = content.type === 'image' && !shouldHideByDefault && content.sourceElement instanceof HTMLImageElement ? content.sourceElement : null;
	const previewUrl = sourceImage?.currentSrc.length ? sourceImage.currentSrc : sourceImage?.getAttribute('src') ?? content.thumbnailUrl;
	const [thumbLoaded, setThumbLoaded] = useState(Boolean(sourceImage?.complete && sourceImage.naturalWidth));
	const [origLoaded, setOrigLoaded] = useState(false);
	const sensitiveImage = content.type === 'image' && Boolean(content.isSensitive);
	const coverThumbnail = sensitiveImage ? null : content.thumbnailUrl;
	const [imageFailed, setImageFailed] = useState(false);
	const { coverRef, holding } = usePakkiImageReveal(sensitiveImage && hidden, thumbLoaded || origLoaded, animated);
	const [isPlaying, setIsPlaying] = useState(false);
	const [volume, setVolume] = useState(0.25);

	const mainElRef = useRef<HTMLDivElement | null>(null);
	const transformerRef = useRef<HTMLDivElement | null>(null);
	const motionRef = useRef<Animation[]>([]);
	const enteredRef = useRef(false);
	const videoElRef = useRef<HTMLVideoElement | null>(null);
	const audioElRef = useRef<HTMLAudioElement | null>(null);
	const mediaEl = content.type === 'video' ? videoElRef.current : content.type === 'audio' ? audioElRef.current : null;

	const padding = useMemo(
		() => resolveSlidePadding(content.type, isSmartphone, useNativeControls),
		[content.type, isSmartphone, useNativeControls],
	);
	const renderingSize = useMemo(() => calcRenderingSize(content, padding), [content, padding]);

	const [transform, setTransform] = useState({ x: 0, y: 0, scale: 1 });
	const [transitionOn, setTransitionOn] = useState(false);
	const [isZooming, setIsZooming] = useState(false);

	const cancelMotion = useCallback(() => {
		for (const animation of motionRef.current) {
			animation.onfinish = null;
			animation.cancel();
		}
		motionRef.current = [];
	}, []);
	useLayoutEffect(() => () => {
		enteredRef.current = false;
		cancelMotion();
	}, [cancelMotion]);

	useLayoutEffect(() => {
		const main = mainElRef.current;
		const transformer = transformerRef.current;
		if (!animated || phase === 'idle' || (phase === 'enter' && enteredRef.current) || !main || !transformer || typeof main.animate !== 'function') {
			cancelMotion();
			return;
		}
		enteredRef.current = true;
		const closing = phase === 'exit';
		if (closing) {
			const track = main.closest<HTMLElement>('.' + styles.lightboxItemsTransition);
			for (const animation of track?.getAnimations() ?? []) animation.playbackRate = 2;
		}
		const source = hidden || shouldHideByDefault ? null : getSourceFrame(content, main, padding, closing);
		const timing: KeyframeAnimationOptions = {
			duration: closing ? CLOSE_MS : OPEN_MS,
			easing: closing ? 'cubic-bezier(.34, 0, .26, 1)' : 'cubic-bezier(.18, .76, .18, 1)',
			fill: closing ? 'both' : 'backwards',
		};
		if (source) {
			// Read both animated values before interrupting an entrance or closing a zoomed image.
			const current = closing ? window.getComputedStyle(transformer).transform : '';
			const clip = closing ? window.getComputedStyle(main).clipPath : '';
			const full = current && current !== 'none' ? current : 'translate(0px, 0px) scale(1)';
			const fullClip = clip && clip !== 'none' ? clip : FULL_CLIP;
			cancelMotion();
			motionRef.current = [
				transformer.animate({ transform: closing ? [full, source.transform] : [source.transform, full] }, timing),
				main.animate({ clipPath: closing ? [fullClip, source.clipPath] : [source.clipPath, fullClip] }, timing),
			];
		} else {
			const opacity = closing ? window.getComputedStyle(main).opacity || '1' : '0';
			for (const animation of motionRef.current) {
				if (animation.playState === 'running') animation.pause();
			}
			motionRef.current.unshift(main.animate({ opacity: [opacity, closing ? '0' : '1'] }, timing));
		}
		if (!closing) return;
		const settle = source?.settle;
		if (!settle) {
			motionRef.current[0].onfinish = onExitEnd;
			return;
		}
		if (settle.fab) {
			motionRef.current.push(settle.fab.animate({ opacity: [0, 1] }, {
				delay: CLOSE_MS, duration: SETTLE_MS, easing: 'ease-out', fill: 'backwards',
			}));
		}
		motionRef.current[0].onfinish = () => {
			if (!settle.source.isConnected || !settle.stage.contains(settle.source)) {
				onExitEnd();
				return;
			}
			const { image, stage, offset } = settle;
			stage.appendChild(image);
			const animation = image.animate({ transform: [`translateY(${offset}px)`, 'translateY(0px)'] }, {
				duration: SETTLE_MS, easing: 'cubic-bezier(.22, .66, .24, 1)', fill: 'both',
			});
			main.style.visibility = 'hidden';
			motionRef.current.push(animation);
			animation.onfinish = () => {
				image.remove();
				onExitEnd();
			};
		};
		return () => settle.image.remove();
	}, [animated, cancelMotion, content, hidden, onExitEnd, padding, phase, shouldHideByDefault]);

	useEffect(() => {
		if (active) return;
		setIsZooming(false);
		setTransform({ x: 0, y: 0, scale: 1 });
		if (mediaEl && !mediaEl.paused) {
			mediaEl.pause();
		}
	}, [active, mediaEl]);

	const resetZoom = useCallback((withAnim = true) => {
		setTransitionOn(withAnim);
		setIsZooming(false);
		setTransform({ x: 0, y: 0, scale: 1 });
	}, []);

	const zoomAt = useCallback((clientX: number, clientY: number, factor: number, animate = false) => {
		const el = mainElRef.current;
		if (!el) return;
		const rect = el.getBoundingClientRect();
		setTransitionOn(animate);
		setTransform((prev) => {
			const nextScale = prev.scale * factor;
			if (nextScale < 1) {
				setIsZooming(false);
				return { x: 0, y: 0, scale: 1 };
			}
			setIsZooming(nextScale > 1.001);
			const ox = clientX - rect.left;
			const oy = clientY - rect.top;
			const nx = ox - (ox - prev.x) * factor;
			const ny = oy - (oy - prev.y) * factor;
			return clampPakkiLightboxPan({ x: nx, y: ny, scale: nextScale }, { width: rect.width, height: rect.height });
		});
	}, []);

	useEffect(() => {
		const el = mainElRef.current;
		if (!el) return undefined;
		const onWheel = (ev: WheelEvent) => {
			ev.preventDefault();
			ev.stopPropagation();
			if (ev.deltaY === 0) return;
			const factor = ev.deltaY < 0 ? 1.1 : 1 / 1.1;
			zoomAt(ev.clientX, ev.clientY, factor, false);
		};
		el.addEventListener('wheel', onWheel, { passive: false });
		return () => el.removeEventListener('wheel', onWheel);
	}, [zoomAt]);

	const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
	const gestureRef = useRef<{
		mode: 'idle' | 'pan' | 'swipeX' | 'swipeY' | 'pinch';
		startX: number;
		startY: number;
		lastX: number;
		lastY: number;
		startTime: number;
		lastTapTime: number;
		lastTapX: number;
		lastTapY: number;
		pinchDist: number;
		moved: boolean;
	}>({
		mode: 'idle',
		startX: 0,
		startY: 0,
		lastX: 0,
		lastY: 0,
		startTime: 0,
		lastTapTime: 0,
		lastTapX: 0,
		lastTapY: 0,
		pinchDist: 0,
		moved: false,
	});

	const handlePointerDown = useCallback((ev: ReactPointerEvent<HTMLDivElement>) => {
		pointersRef.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
		const g = gestureRef.current;
		g.moved = false;
		if (pointersRef.current.size === 2) {
			const pts = Array.from(pointersRef.current.values());
			g.mode = 'pinch';
			g.pinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
			return;
		}
		g.mode = isZooming ? 'pan' : 'idle';
		g.startX = ev.clientX;
		g.startY = ev.clientY;
		g.lastX = ev.clientX;
		g.lastY = ev.clientY;
		g.startTime = performance.now();
	}, [isZooming]);

	const handlePointerMove = useCallback((ev: ReactPointerEvent<HTMLDivElement>) => {
		if (!pointersRef.current.has(ev.pointerId)) return;
		pointersRef.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
		const g = gestureRef.current;

		if (pointersRef.current.size === 2 && g.mode === 'pinch') {
			const pts = Array.from(pointersRef.current.values());
			const nextDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
			if (g.pinchDist > 0) {
				const factor = 1 + (nextDist - g.pinchDist) / 200;
				const midX = (pts[0].x + pts[1].x) / 2;
				const midY = (pts[0].y + pts[1].y) / 2;
				zoomAt(midX, midY, factor, false);
			}
			g.pinchDist = nextDist;
			g.moved = true;
			return;
		}

		const dx = ev.clientX - g.lastX;
		const dy = ev.clientY - g.lastY;
		const totalDx = ev.clientX - g.startX;
		const totalDy = ev.clientY - g.startY;
		if (Math.hypot(totalDx, totalDy) > 5) g.moved = true;

		if (g.mode === 'pan') {
			const rect = mainElRef.current?.getBoundingClientRect();
			if (rect) {
				setTransform((prev) => clampPakkiLightboxPan({ x: prev.x + dx, y: prev.y + dy, scale: prev.scale }, { width: rect.width, height: rect.height }));
			}
		} else if (!isZooming) {
			if (g.mode === 'idle' && Math.hypot(totalDx, totalDy) > 10) {
				g.mode = Math.abs(totalDx) >= Math.abs(totalDy) ? 'swipeX' : 'swipeY';
			}
			if (g.mode === 'swipeY') {
				setTransitionOn(false);
				setTransform((prev) => ({ ...prev, y: totalDy }));
			} else if (g.mode === 'swipeX') {
				onSwipeOffsetX(totalDx, 0);
			}
		}

		g.lastX = ev.clientX;
		g.lastY = ev.clientY;
	}, [isZooming, onSwipeOffsetX, zoomAt]);

	const handlePointerUp = useCallback((ev: ReactPointerEvent<HTMLDivElement>) => {
		pointersRef.current.delete(ev.pointerId);
		const g = gestureRef.current;
		const dt = Math.max(1, performance.now() - g.startTime);
		const totalDx = ev.clientX - g.startX;
		const totalDy = ev.clientY - g.startY;

		if (g.mode === 'swipeY') {
			const vy = totalDy / dt;
			const threshold = (typeof window !== 'undefined' ? window.innerHeight : 800) / 3 * 0.4;
			if (Math.abs(totalDy) > threshold || Math.abs(vy) > 0.5) {
				onCloseRequest();
			} else {
				setTransitionOn(true);
				setTransform({ x: 0, y: 0, scale: 1 });
			}
		} else if (g.mode === 'swipeX') {
			onSwipeOffsetX(totalDx, totalDx / dt);
		} else if (!g.moved && isTouchUsing && ev.pointerType === 'touch') {
			const now = performance.now();
			if (now - g.lastTapTime < 300 && Math.hypot(ev.clientX - g.lastTapX, ev.clientY - g.lastTapY) < 10) {
				if (isZooming) {
					resetZoom(true);
				} else {
					zoomAt(ev.clientX, ev.clientY, 2, true);
				}
				g.lastTapTime = 0;
			} else {
				g.lastTapTime = now;
				g.lastTapX = ev.clientX;
				g.lastTapY = ev.clientY;
			}
		}
		g.mode = 'idle';
	}, [isTouchUsing, isZooming, onCloseRequest, onSwipeOffsetX, resetZoom, zoomAt]);

	const handleMainClick = useCallback((ev: ReactMouseEvent<HTMLDivElement>) => {
		if (gestureRef.current.moved) return;
		const target = ev.target as HTMLElement | null;
		if (target?.closest('[data-gallery-click-action="hidden"]')) return;
		if (target?.closest('[data-gallery-click-action="media"]')) {
			if (mediaEl && !useNativeControls) {
				if (mediaEl.paused) {
					void mediaEl.play().catch(() => {});
				} else {
					mediaEl.pause();
				}
			}
			return;
		}
		if (isZooming) {
			resetZoom(true);
		} else {
			onCloseRequest();
		}
	}, [isZooming, mediaEl, onCloseRequest, resetZoom, useNativeControls]);

	const handleRevealClick = useCallback(async (ev: ReactMouseEvent<HTMLDivElement>) => {
		ev.stopPropagation();
		if (content.isSensitive && onConfirmSensitiveReveal) {
			const ok = await onConfirmSensitiveReveal(content);
			if (!ok) return;
		}
		setHidden(false);
	}, [content, onConfirmSensitiveReveal]);

	const handleOpenOptions = useCallback((anchorEl: HTMLElement | null) => {
		const menu: PakkiMenuItemInput[] = [
			{
				type: 'component',
				render: () => h('div', { className: styles.fileInfoRoot },
					h('div', null,
						h('div', { className: styles.fileInfoRowTitle }, pakkiI18n.ts.fileName),
						h('div', { className: styles.fileInfoRowValue }, content.filename || `(${pakkiI18n.ts.none})`),
					),
					h('div', null,
						h('div', { className: styles.fileInfoRowTitle }, pakkiI18n.ts.description),
						h('div', { className: styles.fileInfoRowValue }, content.comment || `(${pakkiI18n.ts.none})`),
					),
				),
			},
			{ type: 'divider' },
			...(content.type === 'image' ? [{
				type: 'switch' as const,
				text: pakkiI18n.ts.pixelatedZoom,
				icon: 'ti ti-grain',
				checked: pixelatedZoom,
				onChange: () => onTogglePixelatedZoom(),
			}] : []),
			{
				text: pakkiI18n.ts.hide,
				icon: 'ti ti-eye-off',
				action: () => {
					if (sensitiveImage) {
						setThumbLoaded(false);
						setOrigLoaded(false);
						setImageFailed(false);
					}
					setHidden(true);
				},
			},
			...(buildExtraMenuItems ? buildExtraMenuItems(content) : []),
		];
		onOpenMenu(menu, anchorEl);
	}, [buildExtraMenuItems, content, onOpenMenu, onTogglePixelatedZoom, pixelatedZoom, sensitiveImage]);

	const videoRatio = content.width && content.height ? content.width / content.height : null;
	const hiddenLabel = content.isSensitive
		? pakkiI18n.ts.sensitive
		: content.type === 'image'
			? pakkiI18n.ts.image
			: content.type === 'video'
				? pakkiI18n.ts.video
				: pakkiI18n.ts.audio;
	const hiddenIcon = content.isSensitive
		? 'ti-eye-exclamation'
		: content.type === 'image'
			? 'ti-photo'
			: content.type === 'video'
				? 'ti-movie'
				: 'ti-music';

	return h('div', { className: styles.slideRoot },
		h('div', {
			ref: mainElRef,
			className: styles.slideMain,
			onPointerDown: handlePointerDown,
			onPointerMove: handlePointerMove,
			onPointerUp: handlePointerUp,
			onPointerCancel: () => { pointersRef.current.clear(); },
			onClick: handleMainClick,
		},
		h('div', {
			ref: transformerRef,
			className: cx(styles.slideTransformer, animated && transitionOn && styles.slideTransition),
			style: {
				padding: `${padding.top}px ${padding.right}px ${padding.bottom}px ${padding.left}px`,
				transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
			} as CSSProperties,
			onTransitionEnd: (ev) => {
				if (ev.target === ev.currentTarget) setTransitionOn(false);
			},
		},
		h('div', {
			className: styles.slideContentWrapper,
		},
		(hidden || holding) && h('div', {
				ref: coverRef,
				'data-gallery-click-action': hidden ? 'hidden' : undefined,
				'aria-hidden': !hidden || undefined,
				className: cx(
					styles.slideHiddenCover,
					!hidden && styles.slideRevealing,
					content.isSensitive && highlightSensitiveMedia && styles.slideHiddenSensitive,
				),
				style: renderingSize
					? { width: `${renderingSize.width}px`, height: `${renderingSize.height}px` }
					: { width: '100%', height: '100%' },
				onClick: hidden ? (ev: ReactMouseEvent<HTMLDivElement>) => void handleRevealClick(ev) : undefined,
			},
			h('div', { className: styles.slideHiddenWrapper },
				coverThumbnail
					? h('img', {
						src: coverThumbnail,
						alt: '',
						className: styles.slideHiddenThumbnail,
					})
					: sensitiveImage && activated && content.blurhash
						? h(PakkiBlurhashCanvas, { blurhash: content.blurhash, className: styles.slideHiddenThumbnail })
						: h('div', { className: styles.slideHiddenPlaceholder }),
				h('div', {
					className: cx(styles.slideHiddenText, coverThumbnail && styles.slideHiddenWithBlur),
				},
				hidden && h('div', null,
					h('b', { style: { display: 'block' } }, h('i', { className: cx('ti', hiddenIcon) }), ' ', hiddenLabel),
					h('span', { style: { display: 'block' } }, pakkiI18n.ts.clickToShow),
				),
				),
			),
			),
			!hidden && [
				!origLoaded && previewUrl && h('img', {
					key: 'thumb',
					src: previewUrl,
					alt: '',
					draggable: false,
					className: styles.slideContent,
					onLoad: () => setThumbLoaded(true),
				}),
				activated && content.type === 'image' && !imageFailed && h('img', {
					key: 'img',
					src: content.url,
					alt: content.comment ?? undefined,
					draggable: false,
					className: cx(styles.slideContent, !origLoaded && styles.slideImagePending, pixelatedZoom && styles.slidePixelatedZoom),
					onLoad: () => setOrigLoaded(true),
					onError: sensitiveImage ? () => setImageFailed(true) : undefined,
				}),
				activated && content.type === 'video' && [
					h('video', {
						key: 'vid',
						ref: videoElRef,
						src: content.url,
						controls: useNativeControls,
						playsInline: true,
						draggable: false,
						'data-gallery-click-action': 'media',
						className: cx(styles.slideVideo, videoRatio != null && styles.slideVideoSized),
						style: videoRatio != null ? { width: `min(100cqw, calc(100cqh * ${videoRatio}))`, aspectRatio: String(videoRatio) } : undefined,
						onLoadedMetadata: () => setOrigLoaded(true),
						onPlay: () => setIsPlaying(true),
						onPause: () => setIsPlaying(false),
					}),
					!useNativeControls && !isPlaying && h('div', { key: 'playOverlay', className: styles.slidePlayIconWrapper },
						h('div', { className: styles.slidePlayIcon }, h('i', { className: 'ti ti-player-play' })),
					),
				],
				activated && content.type === 'audio' && h('div', { key: 'aud', className: styles.slideAudioRoot },
					h('audio', {
						ref: audioElRef,
						src: content.url,
						controls: useNativeControls,
						className: styles.slideAudio,
						'data-gallery-click-action': 'media',
						onLoadedMetadata: () => setOrigLoaded(true),
						onPlay: () => setIsPlaying(true),
						onPause: () => setIsPlaying(false),
					}),
				),
				activated && !origLoaded && !thumbLoaded && (imageFailed
					? h(PakkiImageRetry, { key: 'retry', onRetry: () => setImageFailed(false) })
					: h('div', { key: 'loading', className: styles.slideLoading }, h(PakkiLoading))),
			],
		),
		),
		),
		h('div', { className: cx(styles.slideHeader, !isZooming && styles.slideInfoShowing) },
			h('div', { className: cx('_acrylic', styles.slideTitle) },
				h('button', {
					type: 'button',
					className: cx('_button', styles.slideTitleButton),
					'data-testid': 'lightbox-menu-button',
					'aria-label': pakkiI18n.ts.options,
					onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => handleOpenOptions(ev.currentTarget),
				}, h('i', { className: 'ti ti-dots' })),
				h('div', { className: styles.slideTitleText }, content.filename),
				h('button', {
					type: 'button',
					className: cx('_button', styles.slideTitleButton),
					'data-testid': 'lightbox-close-button',
					'aria-label': pakkiI18n.ts.close,
					onClick: onCloseRequest,
				}, h('i', { className: 'ti ti-x' })),
			),
		),
		(content.type === 'video' || content.type === 'audio') && !useNativeControls && !hidden && h('div', {
			className: cx(styles.slideFooter, !isZooming && styles.slideInfoShowing),
		},
		h('div', { className: styles.slideMediaControl },
			h(PakkiMediaControls, {
				mediaEl,
				isVideo: content.type === 'video',
				volume,
				onVolumeChange: setVolume,
				onOpenMenu,
			}),
		),
		),
	);
}

export const PakkiMediaLightbox = forwardRef<PakkiMediaLightboxHandle, PakkiMediaLightboxProps>(({
	contents,
	defaultIndex = 0,
	initiallyRevealedContentIds = [],
	highlightSensitiveMedia = false,
	forceHideNsfw = false,
	ignoreNsfw = false,
	useNativeVideoAudioControls = false,
	syncHistory = true,
	portal = true,
	buildExtraMenuItems,
	onConfirmSensitiveReveal,
	onClosed,
}, ref) => {
	const snapshot = useOptionalPakkiSnapshot();
	const animated = (snapshot ? snapshot.animation : shouldAnimatePakki()) && !isSystemPrefersReducedMotion();
	const isSmartphone = isPakkiMobile(snapshot?.viewport);
	const isTouchUsing = isSmartphone;

	const [zIndex] = useState(() => claimPakkiZIndex('high'));
	const [currentIndex, setCurrentIndex] = useState(() => Math.min(Math.max(defaultIndex, 0), Math.max(0, contents.length - 1)));
	const [activatedIndexes, setActivatedIndexes] = useState<Set<number>>(() => new Set([currentIndex]));
	const [pixelatedZoom, setPixelatedZoom] = useState(false);
	const [showing, setShowing] = useState(true);
	const [screenWidth, setScreenWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1280));
	const [dragOffset, setDragOffset] = useState(0);
	const [sliding, setSliding] = useState(false);
	const [activeMenu, setActiveMenu] = useState<{ items: PakkiMenuItemInput[]; anchorEl: HTMLElement | null } | null>(null);

	const rootElRef = useRef<HTMLDivElement | null>(null);
	const closingRef = useRef(false);
	const closedRef = useRef(false);
	const restoreSourceRef = useRef<(() => void) | null>(null);
	const onClosedRef = useRef(onClosed);
	onClosedRef.current = onClosed;

	const close = useCallback(() => {
		if (closingRef.current) return;
		closingRef.current = true;
		setShowing(false);
		if (syncHistory && typeof window !== 'undefined' && window.location.hash === '#pswp') {
			window.history.back();
		}
	}, [syncHistory]);

	useImperativeHandle(ref, () => ({ close }), [close]);

	const goTo = useCallback((nextIdx: number) => {
		if (closingRef.current) return;
		const clamped = Math.min(Math.max(nextIdx, 0), contents.length - 1);
		setSliding(animated);
		setDragOffset(0);
		setCurrentIndex(clamped);
		setActivatedIndexes((prev) => {
			if (prev.has(clamped)) return prev;
			const next = new Set(prev);
			next.add(clamped);
			return next;
		});
	}, [animated, contents.length]);

	const handlePrev = useCallback(() => {
		if (currentIndex > 0) goTo(currentIndex - 1);
	}, [currentIndex, goTo]);

	const handleNext = useCallback(() => {
		if (currentIndex < contents.length - 1) goTo(currentIndex + 1);
	}, [contents.length, currentIndex, goTo]);

	const finishClose = useCallback(() => {
		if (closedRef.current) return;
		closedRef.current = true;
		restoreSourceRef.current?.();
		onClosedRef.current?.();
	}, []);

	useEffect(() => {
		if (showing) return;
		const timer = window.setTimeout(finishClose, animated ? CLOSE_MS + SETTLE_MS + 60 : 0);
		return () => window.clearTimeout(timer);
	}, [animated, finishClose, showing]);

	const current = contents.at(currentIndex);
	useLayoutEffect(() => {
		if (!current?.sourceElement?.isConnected) return;
		const source = current.sourceElement;
		const tile = source.closest<HTMLElement>('[data-pakki-lightbox-source]') ?? source;
		if (tile.dataset.pakkiLightboxSource && tile.dataset.pakkiLightboxSource !== current.id) return;
		const previous = tile.style.visibility;
		tile.style.visibility = 'hidden';
		const restore = () => {
			tile.style.visibility = previous;
			restoreSourceRef.current = null;
		};
		restoreSourceRef.current = restore;
		return () => restoreSourceRef.current?.();
	}, [current]);

	useEffect(() => {
		if (typeof window === 'undefined') return undefined;
		const releaseScroll = lockPakkiBodyScroll();
		const releaseTrap = rootElRef.current ? acquirePakkiFocusTrap(rootElRef.current) : () => {};
		rootElRef.current?.focus({ preventScroll: true });

		if (syncHistory) {
			window.history.pushState(null, '', '#pswp');
		}
		const onResize = () => setScreenWidth(window.innerWidth);
		const onPopState = () => {
			closingRef.current = true;
			setShowing(false);
		};

		window.addEventListener('resize', onResize);
		window.addEventListener('popstate', onPopState);
		return () => {
			window.removeEventListener('resize', onResize);
			window.removeEventListener('popstate', onPopState);
			releaseTrap();
			releaseScroll();
		};
	}, [syncHistory]);

	useEffect(() => {
		if (typeof window === 'undefined') return undefined;
		const onKeyDown = (ev: KeyboardEvent) => {
			if (!isTopPakkiFocusTrap(rootElRef.current)) return;
			if (ev.key === 'Escape') {
				ev.preventDefault();
				close();
			} else if (ev.key === 'ArrowLeft') {
				ev.preventDefault();
				handlePrev();
			} else if (ev.key === 'ArrowRight') {
				ev.preventDefault();
				handleNext();
			}
		};

		window.document.addEventListener('keydown', onKeyDown);
		return () => {
			window.document.removeEventListener('keydown', onKeyDown);
		};
	}, [close, handleNext, handlePrev]);

	const handleSwipeOffsetX = useCallback((dx: number | null, vx: number) => {
		if (dx == null) {
			setDragOffset(0);
			return;
		}
		if (vx !== 0) {
			if ((dx > 150 || vx > 0.5) && currentIndex > 0) {
				goTo(currentIndex - 1);
			} else if ((dx < -150 || vx < -0.5) && currentIndex < contents.length - 1) {
				goTo(currentIndex + 1);
			} else {
				setSliding(animated);
				setDragOffset(0);
			}
			return;
		}
		setSliding(false);
		const atStart = currentIndex === 0 && dx > 0;
		const atEnd = currentIndex === contents.length - 1 && dx < 0;
		setDragOffset(atStart || atEnd ? dx / 3 : dx);
	}, [animated, contents.length, currentIndex, goTo]);

	const offsetPx = currentIndex * -screenWidth + dragOffset;

	const node = h('div', {
		ref: rootElRef,
		tabIndex: -1,
		role: 'dialog',
		'aria-modal': true,
		className: cx(styles.lightboxRoot, animated && styles.lightboxAnimated, !showing && styles.lightboxHidden),
		style: { zIndex },
	},
	h('div', { className: cx('_modalBg', styles.lightboxBg), style: { zIndex } }),
	h('div', { className: styles.lightboxMain, style: { zIndex } },
		h('div', {
			className: cx(styles.lightboxItems, sliding && styles.lightboxItemsTransition),
			style: {
				width: `${screenWidth * contents.length}px`,
				translate: `${offsetPx}px 0`,
			},
			onTransitionEnd: (ev) => {
				if (ev.target === ev.currentTarget) setSliding(false);
			},
		},
		contents.map((item, idx) => h('div', { key: item.id, className: styles.lightboxItem, inert: idx !== currentIndex },
			h(PakkiLightboxSlide, {
				content: item,
				activated: activatedIndexes.has(idx),
				active: idx === currentIndex,
				phase: idx !== currentIndex ? 'idle' : !showing ? 'exit' : activatedIndexes.size === 1 ? 'enter' : 'idle',
				animated,
				initiallyRevealed: initiallyRevealedContentIds.includes(item.id),
				pixelatedZoom,
				onTogglePixelatedZoom: () => setPixelatedZoom((prev) => !prev),
				highlightSensitiveMedia,
				forceHideNsfw,
				ignoreNsfw,
				useNativeControls: useNativeVideoAudioControls,
				isSmartphone,
				isTouchUsing,
				onSwipeOffsetX: handleSwipeOffsetX,
				onCloseRequest: close,
				onExitEnd: finishClose,
				onConfirmSensitiveReveal,
				buildExtraMenuItems,
				onOpenMenu: (items, anchorEl) => setActiveMenu({ items, anchorEl }),
			}),
		)),
		),
		!isTouchUsing && currentIndex > 0 && h('button', {
			type: 'button',
			className: cx('_button', styles.lightboxNavPrev),
			'data-testid': 'lightbox-prev-button',
			'aria-label': 'Previous',
			onClick: handlePrev,
		}, h('div', { className: styles.lightboxNavIcon }, h('i', { className: 'ti ti-arrow-left' }))),
		!isTouchUsing && currentIndex < contents.length - 1 && h('button', {
			type: 'button',
			className: cx('_button', styles.lightboxNavNext),
			'data-testid': 'lightbox-next-button',
			'aria-label': 'Next',
			onClick: handleNext,
		}, h('div', { className: styles.lightboxNavIcon }, h('i', { className: 'ti ti-arrow-right' }))),
	),
	activeMenu && h(PakkiPopupMenu, {
		items: activeMenu.items,
		anchorElement: activeMenu.anchorEl,
		onClosed: () => setActiveMenu(null),
	}),
	);

	if (portal && typeof window !== 'undefined' && window.document?.body) {
		return createPortal(node, window.document.body);
	}
	return node;
});
