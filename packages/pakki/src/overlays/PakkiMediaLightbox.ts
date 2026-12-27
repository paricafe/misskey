/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { forwardRef, useCallback, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useOptionalPakkiSnapshot } from '../core/host-context.js';
import { isPakkiMobile } from '../core/viewport.js';
import { pakkiI18n } from '../core/runtime.js';
import { PAKKI_EASING, shouldAnimatePakki } from '../core/pakki-motion.js';
import { PAKKI_LAYER_BANDS } from '../core/pakki-layers.js';
import { isSystemPrefersReducedMotion } from '../core/pakki-locks.js';
import { PakkiBlurhashCanvas } from '../note/PakkiBlurhashCanvas.js';
import { PakkiImageRetry, usePakkiImageReveal } from '../note/use-pakki-image-reveal.js';
import { cx, h } from '../shell/h.js';
import { PakkiLoading } from '../ui/PakkiLoading.js';
import { PakkiPopupMenu } from './PakkiPopupMenu.js';
import { PakkiMediaControls } from './PakkiLightboxControls.js';
import { registerLazyPakkiOverlay } from './lazy-overlay.js';
import {
	clampPakkiLightboxPan,
	computePakkiLightboxSourceTransform,
} from './overlay-position.js';
import { acquirePakkiFocusTrap, claimPakkiZIndex, lockPakkiBodyScroll } from './overlay-stack.js';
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

const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_RADIUS = 24;
const OPEN_MS = 250;
const CLOSE_MS = 245;
const RETURN_MS = 305;
const FULL_CLIP = 'inset(0px 0px 0px 0px round 0px)';

function returnStage(source: HTMLElement, rect: DOMRect) {
	const stage = source.closest<HTMLElement>('[data-pakki-stage]');
	if (!stage) return null;
	for (const bar of stage.querySelectorAll('[data-pakki-mobile-dock], [data-pakki-topbar], [data-pakki-mobile-fab]')) {
		const box = bar.getBoundingClientRect();
		if (box.width && box.height && rect.left < box.right && rect.right > box.left && rect.top < box.bottom && rect.bottom > box.top) return stage;
	}
	return null;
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
	const stage = closing && source instanceof HTMLImageElement ? returnStage(source, rect) : null;
	// The slide track can still be moving horizontally when Escape is pressed.
	const left = rect.left;
	const top = rect.top - viewport.top;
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
		stage,
		viewport,
		transform: `translate(${x}px, ${y}px) scale(${scale})`,
		clipPath: `inset(${top}px ${right}px ${bottom}px ${left}px round ${radius}px)`,
	};
}

// Run the same crop and transform below the bars while the foreground fades away.
function mirrorReturn(stage: HTMLElement, viewport: DOMRect, transformer: HTMLElement) {
	const origin = stage.getBoundingClientRect();
	const layer = window.document.createElement('div');
	layer.setAttribute('aria-hidden', 'true');
	layer.inert = true;
	Object.assign(layer.style, {
		position: 'absolute',
		pointerEvents: 'none',
		zIndex: PAKKI_LAYER_BANDS.inPagePopover,
		left: String(-origin.left) + 'px',
		top: String(viewport.top - origin.top) + 'px',
		width: String(viewport.width) + 'px',
		height: String(viewport.height) + 'px',
	});
	const image = transformer.cloneNode(true) as HTMLElement;
	layer.appendChild(image);
	stage.appendChild(layer);
	return { layer, image };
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
	const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null);
	const [audioEl, setAudioEl] = useState<HTMLAudioElement | null>(null);
	const mediaEl = content.type === 'video' ? videoEl : content.type === 'audio' ? audioEl : null;

	useEffect(() => {
		if (activated) return;
		setIsPlaying(false);
		if (content.type === 'video' || content.type === 'audio') {
			setOrigLoaded(false);
		}
	}, [activated, content.type]);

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
			duration: source?.stage ? RETURN_MS : closing ? CLOSE_MS : OPEN_MS,
			easing: closing ? PAKKI_EASING.exit : PAKKI_EASING.move,
			fill: closing ? 'both' : 'backwards',
		};
		if (source) {
			// Read both animated values before interrupting an entrance or closing a zoomed image.
			const current = closing ? window.getComputedStyle(transformer).transform : '';
			const clip = closing ? window.getComputedStyle(main).clipPath : '';
			const full = current && current !== 'none' ? current : 'translate(0px, 0px) scale(1)';
			const fullClip = clip && clip !== 'none' ? clip : FULL_CLIP;
			cancelMotion();
			const movement = { transform: closing ? [full, source.transform] : [source.transform, full] };
			const crop = { clipPath: closing ? [fullClip, source.clipPath] : [source.clipPath, fullClip] };
			motionRef.current = [transformer.animate(movement, timing), main.animate(crop, timing)];
			if (source.stage) {
				const { layer, image } = mirrorReturn(source.stage, source.viewport, transformer);
				motionRef.current.push(
					image.animate(movement, timing),
					layer.animate(crop, timing),
					main.animate({ opacity: [1, 0] }, { delay: 100, duration: 105, easing: 'ease-in-out', fill: 'both' }),
				);
				motionRef.current[0].onfinish = () => {
					layer.remove();
					onExitEnd();
				};
				return () => layer.remove();
			}
		} else {
			const opacity = closing ? window.getComputedStyle(main).opacity || '1' : '0';
			for (const animation of motionRef.current) {
				if (animation.playState === 'running') animation.pause();
			}
			motionRef.current.unshift(main.animate({ opacity: [opacity, closing ? '0' : '1'] }, timing));
		}
		if (closing) motionRef.current[0].onfinish = onExitEnd;
		return undefined;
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

	const pendingTap = useRef<{ timer: number | null; x: number; y: number } | null>(null);
	const cancelTap = useCallback(() => {
		if (!pendingTap.current) return;
		if (pendingTap.current.timer != null) window.clearTimeout(pendingTap.current.timer);
		pendingTap.current = null;
	}, []);
	useLayoutEffect(() => cancelTap, [active, cancelTap, content.id]);

	useEffect(() => {
		const el = mainElRef.current;
		if (!el) return undefined;
		const onWheel = (ev: WheelEvent) => {
			ev.preventDefault();
			ev.stopPropagation();
			if (ev.deltaY === 0) return;
			cancelTap();
			const factor = ev.deltaY < 0 ? 1.1 : 1 / 1.1;
			zoomAt(ev.clientX, ev.clientY, factor, false);
		};
		el.addEventListener('wheel', onWheel, { passive: false });
		return () => el.removeEventListener('wheel', onWheel);
	}, [cancelTap, zoomAt]);

	const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
	const gestureRef = useRef<{
		mode: 'idle' | 'pan' | 'swipeX' | 'swipeY' | 'pinch';
		startX: number;
		startY: number;
		lastX: number;
		lastY: number;
		startTime: number;
		pinchDist: number;
		moved: boolean;
	}>({
		mode: 'idle',
		startX: 0,
		startY: 0,
		lastX: 0,
		lastY: 0,
		startTime: 0,
		pinchDist: 0,
		moved: false,
	});

	const handlePointerDown = useCallback((ev: ReactPointerEvent<HTMLDivElement>) => {
		pointersRef.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
		const g = gestureRef.current;
		g.moved = false;
		// Don't close between the second press and its click.
		const first = pendingTap.current;
		if (first) {
			if (first.timer == null) cancelTap();
			else {
				window.clearTimeout(first.timer);
				first.timer = null;
			}
		}
		if (pointersRef.current.size === 2) {
			const pts = Array.from(pointersRef.current.values());
			cancelTap();
			g.moved = true;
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
	}, [cancelTap, isZooming]);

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
		if (!g.moved && Math.hypot(totalDx, totalDy) > 5) {
			g.moved = true;
			cancelTap();
		}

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
	}, [cancelTap, isZooming, onSwipeOffsetX, zoomAt]);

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
		}
		g.mode = 'idle';
	}, [onCloseRequest, onSwipeOffsetX]);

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
		const singleTap = () => {
			if (isZooming) resetZoom(true);
			else onCloseRequest();
		};
		if (content.type === 'image' && !hidden && !imageFailed) {
			const { clientX: x, clientY: y } = ev;
			const first = pendingTap.current;
			cancelTap();
			if (first && Math.hypot(x - first.x, y - first.y) <= DOUBLE_TAP_RADIUS) {
				if (isZooming) resetZoom(true);
				else zoomAt(x, y, 2, true);
				return;
			}
			const timer = window.setTimeout(() => {
				pendingTap.current = null;
				singleTap();
			}, DOUBLE_TAP_MS);
			pendingTap.current = { timer, x, y };
			return;
		}
		singleTap();
	}, [cancelTap, content.type, hidden, imageFailed, isZooming, mediaEl, onCloseRequest, resetZoom, useNativeControls, zoomAt]);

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
			onPointerCancel: () => {
				cancelTap();
				pointersRef.current.clear();
				gestureRef.current.moved = true;
			},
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
					decoding: 'async',
					draggable: false,
					className: cx(styles.slideContent, !origLoaded && styles.slideImagePending, pixelatedZoom && styles.slidePixelatedZoom),
					onLoad: () => setOrigLoaded(true),
					onError: () => setImageFailed(true),
				}),
				activated && content.type === 'video' && !imageFailed && [
					h('video', {
						key: 'vid',
						ref: setVideoEl,
						src: content.url,
						controls: useNativeControls,
						playsInline: true,
						draggable: false,
						'data-gallery-click-action': 'media',
						className: cx(styles.slideVideo, videoRatio != null && styles.slideVideoSized),
						style: videoRatio != null ? { width: `min(100cqw, calc(100cqh * ${videoRatio}))`, aspectRatio: String(videoRatio) } : undefined,
						onLoadedMetadata: () => setOrigLoaded(true),
						onError: () => setImageFailed(true),
						onPlay: () => setIsPlaying(true),
						onPause: () => setIsPlaying(false),
					}),
					!useNativeControls && !isPlaying && h('div', { key: 'playOverlay', className: styles.slidePlayIconWrapper },
						h('div', { className: styles.slidePlayIcon }, h('i', { className: 'ti ti-player-play' })),
					),
				],
				activated && content.type === 'audio' && !imageFailed && h('div', { key: 'aud', className: styles.slideAudioRoot },
					h('audio', {
						ref: setAudioEl,
						src: content.url,
						controls: useNativeControls,
						className: styles.slideAudio,
						'data-gallery-click-action': 'media',
						onLoadedMetadata: () => setOrigLoaded(true),
						onError: () => setImageFailed(true),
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
	}, []);

	useImperativeHandle(ref, () => ({ close }), [close]);

	const pruneActivatedAround = useCallback((center: number) => {
		setActivatedIndexes((prev) => {
			let changed = !prev.has(center);
			if (!changed) {
				for (const idx of prev) {
					if (Math.abs(idx - center) > 1) {
						changed = true;
						break;
					}
				}
			}
			if (!changed) return prev;
			const next = new Set<number>();
			for (const idx of prev) {
				if (Math.abs(idx - center) <= 1) next.add(idx);
			}
			next.add(center);
			return next;
		});
	}, []);

	const goTo = useCallback((nextIdx: number) => {
		if (closingRef.current) return;
		const clamped = Math.min(Math.max(nextIdx, 0), contents.length - 1);
		setSliding(animated);
		setDragOffset(0);
		setCurrentIndex(clamped);
		setActivatedIndexes((prev) => {
			if (!animated) {
				const next = new Set<number>();
				for (const idx of prev) {
					if (Math.abs(idx - clamped) <= 1) next.add(idx);
				}
				next.add(clamped);
				return next;
			}
			if (prev.has(clamped)) return prev;
			const next = new Set(prev);
			next.add(clamped);
			return next;
		});
	}, [animated, contents.length]);

	useEffect(() => {
		if (sliding) return;
		pruneActivatedAround(currentIndex);
	}, [currentIndex, pruneActivatedAround, sliding]);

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
		const timer = window.setTimeout(finishClose, animated ? RETURN_MS + 60 : 0);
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

	const handleKey = useEffectEvent((ev: KeyboardEvent) => {
		if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
		ev.preventDefault();
		if (ev.key === 'ArrowLeft') handlePrev();
		else handleNext();
	});

	useLayoutEffect(() => {
		const root = rootElRef.current;
		if (!showing || !root) return;
		const releaseScroll = lockPakkiBodyScroll();
		const releaseTrap = acquirePakkiFocusTrap(root, { onBack: close, onKeyDown: handleKey, syncHistory });
		root.focus({ preventScroll: true });
		const onResize = () => setScreenWidth(window.innerWidth);
		window.addEventListener('resize', onResize);
		return () => {
			window.removeEventListener('resize', onResize);
			releaseTrap();
			releaseScroll();
		};
	}, [close, showing, syncHistory]);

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
		inert: !showing,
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
				if (ev.target === ev.currentTarget) {
					setSliding(false);
					pruneActivatedAround(currentIndex);
				}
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
			'aria-label': pakkiI18n.ts._pakki.previous,
			onClick: handlePrev,
		}, h('div', { className: styles.lightboxNavIcon }, h('i', { className: 'ti ti-arrow-left' }))),
		!isTouchUsing && currentIndex < contents.length - 1 && h('button', {
			type: 'button',
			className: cx('_button', styles.lightboxNavNext),
			'data-testid': 'lightbox-next-button',
			'aria-label': pakkiI18n.ts.next,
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

registerLazyPakkiOverlay('media-lightbox', PakkiMediaLightbox);
