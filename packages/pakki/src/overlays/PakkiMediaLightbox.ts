/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useOptionalPakkiSnapshot } from '../core/host-context.js';
import { pakkiI18n } from '../core/runtime.js';
import { shouldAnimatePakki, schedulePakkiEnterFrame } from '../core/pakki-motion.js';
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
) {
	if (!content.width || !content.height || typeof window === 'undefined') return null;
	const maxW = Math.max(1, window.innerWidth - padding.left - padding.right);
	const maxH = Math.max(1, window.innerHeight - padding.top - padding.bottom);
	const ratio = Math.min(maxW / content.width, maxH / content.height);
	return { width: content.width * ratio, height: content.height * ratio };
}

type SlideProps = {
	content: PakkiLightboxContent;
	activated: boolean;
	active: boolean;
	closing: boolean;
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
	onConfirmSensitiveReveal?: (content: PakkiLightboxContent) => Promise<boolean>;
	buildExtraMenuItems?: (content: PakkiLightboxContent) => PakkiMenuItemInput[];
	onOpenMenu: (items: PakkiMenuItemInput[], anchorEl: HTMLElement | null) => void;
};

function PakkiLightboxSlide({
	content,
	activated,
	active,
	closing,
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
	onConfirmSensitiveReveal,
	buildExtraMenuItems,
	onOpenMenu,
}: SlideProps) {
	const shouldHideByDefault = !initiallyRevealed && (forceHideNsfw || (Boolean(content.isSensitive) && !ignoreNsfw));
	const [hidden, setHidden] = useState(shouldHideByDefault);
	const [thumbLoaded, setThumbLoaded] = useState(!content.thumbnailUrl);
	const [origLoaded, setOrigLoaded] = useState(false);
	const [isPlaying, setIsPlaying] = useState(false);
	const [volume, setVolume] = useState(0.25);

	const mainElRef = useRef<HTMLDivElement | null>(null);
	const videoElRef = useRef<HTMLVideoElement | null>(null);
	const audioElRef = useRef<HTMLAudioElement | null>(null);
	const mediaEl = content.type === 'video' ? videoElRef.current : content.type === 'audio' ? audioElRef.current : null;

	const padding = useMemo(
		() => resolveSlidePadding(content.type, isSmartphone, useNativeControls),
		[content.type, isSmartphone, useNativeControls],
	);
	const renderingSize = useMemo(() => calcRenderingSize(content, padding), [content, padding]);

	const [transform, setTransform] = useState<{ x: number; y: number; scale: number }>(() => {
		if (content.sourceElement && renderingSize && typeof window !== 'undefined') {
			const sourceRect = content.sourceElement.getBoundingClientRect();
			if (sourceRect.width > 0 && sourceRect.height > 0) {
				const contentRect = {
					left: (window.innerWidth - renderingSize.width + padding.left - padding.right) / 2,
					top: (window.innerHeight - renderingSize.height + padding.top - padding.bottom) / 2,
					width: renderingSize.width,
					height: renderingSize.height,
				};
				return computePakkiLightboxSourceTransform({
					fit: window.getComputedStyle(content.sourceElement).objectFit || 'contain',
					contentRenderingRect: contentRect,
					sourceRect: {
						left: sourceRect.left,
						top: sourceRect.top,
						width: sourceRect.width,
						height: sourceRect.height,
					},
				});
			}
		}
		return { x: 0, y: 0, scale: 1 };
	});

	const [transitionOn, setTransitionOn] = useState(Boolean(content.sourceElement && renderingSize));
	const [fallbackHidden, setFallbackHidden] = useState(Boolean(!content.sourceElement || !renderingSize));
	const [isZooming, setIsZooming] = useState(false);

	useEffect(() => {
		if (!activated) return undefined;
		if (!animated) {
			setTransitionOn(false);
			setTransform({ x: 0, y: 0, scale: 1 });
			setFallbackHidden(false);
			return undefined;
		}
		return schedulePakkiEnterFrame(() => {
			setTransitionOn(true);
			setTransform({ x: 0, y: 0, scale: 1 });
			setFallbackHidden(false);
		});
	}, [activated, animated]);

	useEffect(() => {
		if (!closing || !active || !animated) return;
		setIsZooming(false);
		if (content.sourceElement && renderingSize && typeof window !== 'undefined') {
			const sourceRect = content.sourceElement.getBoundingClientRect();
			if (sourceRect.width > 0 && sourceRect.height > 0) {
				const contentRect = {
					left: (window.innerWidth - renderingSize.width + padding.left - padding.right) / 2,
					top: (window.innerHeight - renderingSize.height + padding.top - padding.bottom) / 2,
					width: renderingSize.width,
					height: renderingSize.height,
				};
				const target = computePakkiLightboxSourceTransform({
					fit: window.getComputedStyle(content.sourceElement).objectFit || 'contain',
					contentRenderingRect: contentRect,
					sourceRect: {
						left: sourceRect.left,
						top: sourceRect.top,
						width: sourceRect.width,
						height: sourceRect.height,
					},
				});
				setTransitionOn(true);
				setTransform(target);
				return;
			}
		}
		setTransitionOn(true);
		setFallbackHidden(true);
	}, [active, animated, closing, content.sourceElement, padding.bottom, padding.left, padding.right, padding.top, renderingSize]);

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
				action: () => setHidden(true),
			},
			...(buildExtraMenuItems ? buildExtraMenuItems(content) : []),
		];
		onOpenMenu(menu, anchorEl);
	}, [buildExtraMenuItems, content, onOpenMenu, onTogglePixelatedZoom, pixelatedZoom]);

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
			className: cx(styles.slideTransformer, transitionOn && styles.slideTransition),
			style: {
				padding: `${padding.top}px ${padding.right}px ${padding.bottom}px ${padding.left}px`,
				transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
			} as CSSProperties,
			onTransitionEnd: (ev) => {
				if (ev.target === ev.currentTarget) setTransitionOn(false);
			},
		},
		h('div', {
			className: cx(
				styles.slideContentWrapper,
				fallbackHidden && styles.slideHideFallback,
				!active && !closing && styles.slideInactive,
			),
		},
		hidden
			? h('div', {
				'data-gallery-click-action': 'hidden',
				className: cx(
					styles.slideHiddenCover,
					content.isSensitive && highlightSensitiveMedia && styles.slideHiddenSensitive,
				),
				style: renderingSize
					? { width: `${renderingSize.width}px`, height: `${renderingSize.height}px` }
					: { width: '100%', height: '100%' },
				onClick: (ev: ReactMouseEvent<HTMLDivElement>) => void handleRevealClick(ev),
			},
			h('div', { className: styles.slideHiddenWrapper },
				content.thumbnailUrl
					? h('img', {
						src: content.thumbnailUrl,
						alt: '',
						className: styles.slideHiddenThumbnail,
					})
					: h('div', { className: styles.slideHiddenPlaceholder }),
				h('div', {
					className: cx(styles.slideHiddenText, content.thumbnailUrl && styles.slideHiddenWithBlur),
				},
				h('div', null,
					h('b', { style: { display: 'block' } }, h('i', { className: cx('ti', hiddenIcon) }), ' ', hiddenLabel),
					h('span', { style: { display: 'block' } }, pakkiI18n.ts.clickToShow),
				),
				),
			),
			)
			: [
				(!origLoaded || !thumbLoaded) && content.thumbnailUrl && h('img', {
					key: 'thumb',
					src: content.thumbnailUrl,
					alt: '',
					draggable: false,
					className: styles.slideContent,
					onLoad: () => setThumbLoaded(true),
				}),
				activated && content.type === 'image' && h('img', {
					key: 'img',
					src: content.url,
					alt: content.comment ?? undefined,
					draggable: false,
					className: cx(styles.slideContent, pixelatedZoom && styles.slidePixelatedZoom),
					onLoad: () => setOrigLoaded(true),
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
				activated && !origLoaded && h('div', { key: 'loading', className: styles.slideLoading }, h(PakkiLoading)),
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
	const animated = snapshot ? snapshot.animation : shouldAnimatePakki();
	const isSmartphone = snapshot ? snapshot.viewport === 'mobile' : (typeof window !== 'undefined' && window.innerWidth < 600);
	const isTouchUsing = isSmartphone;

	const [zIndex] = useState(() => claimPakkiZIndex('high'));
	const [currentIndex, setCurrentIndex] = useState(() => Math.min(Math.max(defaultIndex, 0), Math.max(0, contents.length - 1)));
	const [activatedIndexes, setActivatedIndexes] = useState<Set<number>>(() => new Set([defaultIndex]));
	const [pixelatedZoom, setPixelatedZoom] = useState(false);
	const [showing, setShowing] = useState(true);
	const [screenWidth, setScreenWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1280));
	const [dragOffset, setDragOffset] = useState(0);
	const [sliding, setSliding] = useState(false);
	const [activeMenu, setActiveMenu] = useState<{ items: PakkiMenuItemInput[]; anchorEl: HTMLElement | null } | null>(null);

	const rootElRef = useRef<HTMLDivElement | null>(null);
	const onClosedRef = useRef(onClosed);
	onClosedRef.current = onClosed;

	const close = useCallback(() => {
		setShowing(false);
		if (syncHistory && typeof window !== 'undefined' && window.location.hash === '#pswp') {
			window.history.back();
		}
	}, [syncHistory]);

	useImperativeHandle(ref, () => ({ close }), [close]);

	const goTo = useCallback((nextIdx: number) => {
		const clamped = Math.min(Math.max(nextIdx, 0), contents.length - 1);
		setSliding(true);
		setDragOffset(0);
		setCurrentIndex(clamped);
		setActivatedIndexes((prev) => {
			if (prev.has(clamped)) return prev;
			const next = new Set(prev);
			next.add(clamped);
			return next;
		});
	}, [contents.length]);

	const handlePrev = useCallback(() => {
		if (currentIndex > 0) goTo(currentIndex - 1);
	}, [currentIndex, goTo]);

	const handleNext = useCallback(() => {
		if (currentIndex < contents.length - 1) goTo(currentIndex + 1);
	}, [contents.length, currentIndex, goTo]);

	useEffect(() => {
		if (!showing) {
			const timer = window.setTimeout(() => {
				for (const item of contents) {
					if (item.sourceElement) {
						item.sourceElement.style.visibility = '';
					}
				}
				onClosedRef.current?.();
			}, animated ? 200 : 0);
			return () => window.clearTimeout(timer);
		}
		return undefined;
	}, [animated, contents, showing]);

	useEffect(() => {
		contents.forEach((item, idx) => {
			if (!item.sourceElement) return;
			item.sourceElement.style.visibility = idx === currentIndex ? 'hidden' : '';
		});
		return () => {
			for (const item of contents) {
				if (item.sourceElement) item.sourceElement.style.visibility = '';
			}
		};
	}, [contents, currentIndex]);

	useEffect(() => {
		if (typeof window === 'undefined') return undefined;
		const releaseScroll = lockPakkiBodyScroll();
		const releaseTrap = rootElRef.current ? acquirePakkiFocusTrap(rootElRef.current) : () => {};
		rootElRef.current?.focus({ preventScroll: true });

		if (syncHistory) {
			window.history.pushState(null, '', '#pswp');
		}
		const onResize = () => setScreenWidth(window.innerWidth);
		const onPopState = () => setShowing(false);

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
				setSliding(true);
				setDragOffset(0);
			}
			return;
		}
		setSliding(false);
		const atStart = currentIndex === 0 && dx > 0;
		const atEnd = currentIndex === contents.length - 1 && dx < 0;
		setDragOffset(atStart || atEnd ? dx / 3 : dx);
	}, [contents.length, currentIndex, goTo]);

	const offsetPx = currentIndex * -screenWidth + dragOffset;

	const node = h('div', {
		ref: rootElRef,
		tabIndex: -1,
		role: 'dialog',
		'aria-modal': true,
		className: cx(styles.lightboxRoot, !showing && styles.lightboxHidden),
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
			onTransitionEnd: () => setSliding(false),
		},
		contents.map((item, idx) => h('div', { key: item.id, className: styles.lightboxItem },
			h(PakkiLightboxSlide, {
				content: item,
				activated: activatedIndexes.has(idx),
				active: idx === currentIndex,
				closing: !showing,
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
