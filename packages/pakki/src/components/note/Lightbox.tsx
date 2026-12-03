/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePakkiCopy } from '../../core/context.js';
import { shouldAnimatePakki } from '../../core/motion.js';
import styles from './overlay-controls.module.scss';
import type { PakkiLightboxMediaItem } from '../../core/overlay.js';
import type { TouchEvent, WheelEvent } from 'react';

export function Lightbox(props: {
	items: readonly PakkiLightboxMediaItem[];
	initialIndex: number;
	onClose: () => void;
}) {
	const { t } = usePakkiCopy();
	const [index, setIndex] = useState(() => Math.max(0, Math.min(props.initialIndex, props.items.length - 1)));
	const [zoom, setZoom] = useState(1);
	const [pan, setPan] = useState({ x: 0, y: 0 });
	const imgRef = useRef<HTMLImageElement | null>(null);
	const touchStartXRef = useRef<number | null>(null);
	const dragStartRef = useRef<{ clientX: number; clientY: number; panX: number; panY: number } | null>(null);
	const hashPushedRef = useRef(false);
	const closedByPopstateRef = useRef(false);

	const activeItem = props.items[index] ?? props.items[0];
	const count = props.items.length;

	const requestClose = useCallback(() => {
		if (hashPushedRef.current && !closedByPopstateRef.current && typeof window !== 'undefined' && window.location.hash === '#pswp') {
			closedByPopstateRef.current = true;
			window.history.back();
			return;
		}
		props.onClose();
	}, [props]);

	const goStep = useCallback((delta: number) => {
		if (count <= 1) return;
		setZoom(1);
		setPan({ x: 0, y: 0 });
		setIndex((prev) => (prev + delta + count) % count);
	}, [count]);

	useLayoutEffect(() => {
		const el = imgRef.current;
		const srcRect = activeItem?.sourceRect;
		if (!el || !srcRect || !shouldAnimatePakki() || typeof el.animate !== 'function') return;
		const target = el.getBoundingClientRect();
		if (target.width <= 0 || target.height <= 0) return;
		const dx = srcRect.left + srcRect.width / 2 - (target.left + target.width / 2);
		const dy = srcRect.top + srcRect.height / 2 - (target.top + target.height / 2);
		const sx = Math.max(0.15, srcRect.width / target.width);
		const sy = Math.max(0.15, srcRect.height / target.height);
		el.animate([
			{ transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: 0.7 },
			{ transform: 'translate(0px, 0px) scale(1, 1)', opacity: 1 },
		], {
			duration: 240,
			easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
		});
	}, [activeItem?.id, activeItem?.sourceRect]);

	useEffect(() => {
		if (typeof window === 'undefined') return;
		if (window.location.hash !== '#pswp') {
			window.history.pushState(window.history.state, '', `${window.location.pathname}${window.location.search}#pswp`);
			hashPushedRef.current = true;
		}
		const onPopState = () => {
			if (hashPushedRef.current && window.location.hash !== '#pswp') {
				closedByPopstateRef.current = true;
				props.onClose();
			}
		};
		const onKeyDown = (ev: KeyboardEvent) => {
			if (ev.key === 'Escape') {
				ev.preventDefault();
				requestClose();
			} else if (ev.key === 'ArrowLeft') {
				ev.preventDefault();
				goStep(-1);
			} else if (ev.key === 'ArrowRight') {
				ev.preventDefault();
				goStep(1);
			}
		};
		window.addEventListener('popstate', onPopState);
		window.addEventListener('keydown', onKeyDown);
		return () => {
			window.removeEventListener('popstate', onPopState);
			window.removeEventListener('keydown', onKeyDown);
		};
	}, [goStep, props, requestClose]);

	if (!activeItem) return null;

	const handleWheel = (ev: WheelEvent<HTMLDivElement>) => {
		if (activeItem.type !== 'image') return;
		ev.preventDefault();
		const nextZoom = Math.max(1, Math.min(3, zoom + (ev.deltaY < 0 ? 0.35 : -0.35)));
		setZoom(nextZoom);
		if (nextZoom <= 1) setPan({ x: 0, y: 0 });
	};

	const handleTouchStart = (ev: TouchEvent<HTMLDivElement>) => {
		if (ev.touches.length === 1) {
			touchStartXRef.current = ev.touches[0].clientX;
		}
	};

	const handleTouchEnd = (ev: TouchEvent<HTMLDivElement>) => {
		if (zoom > 1 || touchStartXRef.current == null || ev.changedTouches.length === 0) return;
		const dx = ev.changedTouches[0].clientX - touchStartXRef.current;
		touchStartXRef.current = null;
		if (Math.abs(dx) > 48) {
			goStep(dx < 0 ? 1 : -1);
		}
	};

	return (
		<div
			className={styles.lightboxRoot}
			data-pakki-lightbox="true"
			role="dialog"
			aria-modal="true"
			onClick={(ev) => {
				if (ev.target === ev.currentTarget) requestClose();
			}}
		>
			<div className={styles.lightboxTop}>
				<span>{count > 1 ? `${index + 1} / ${count}` : activeItem.alt || ''}</span>
				<div className={styles.lightboxActions}>
					{activeItem.type === 'image' ? (
						<button
							type="button"
							className={styles.lightboxIconBtn}
							aria-label={zoom > 1 ? 'Zoom out' : 'Zoom in'}
							onClick={() => {
								if (zoom > 1) {
									setZoom(1);
									setPan({ x: 0, y: 0 });
								} else {
									setZoom(2);
								}
							}}
						>
							<i className={`ti ${zoom > 1 ? 'ti-zoom-out' : 'ti-zoom-in'}`} aria-hidden="true" />
						</button>
					) : null}
					<a
						href={activeItem.src}
						download
						className={styles.lightboxIconBtn}
						aria-label="Download"
						onClick={(ev) => ev.stopPropagation()}
					>
						<i className="ti ti-download" aria-hidden="true" />
					</a>
					<button
						type="button"
						className={styles.lightboxIconBtn}
						data-pakki-lightbox-close="true"
						aria-label={t('lightboxClose')}
						onClick={requestClose}
					>
						<i className="ti ti-x" aria-hidden="true" />
					</button>
				</div>
			</div>

			<div
				className={styles.lightboxStage}
				onWheel={handleWheel}
				onTouchStart={handleTouchStart}
				onTouchEnd={handleTouchEnd}
				onClick={(ev) => {
					if (ev.target === ev.currentTarget) requestClose();
				}}
			>
				{count > 1 ? (
					<button
						type="button"
						className={`${styles.lightboxIconBtn} ${styles.lightboxNavBtn} ${styles.lightboxPrev}`}
						aria-label={t('lightboxPrev')}
						onClick={(ev) => {
							ev.stopPropagation();
							goStep(-1);
						}}
					>
						<i className="ti ti-chevron-left" aria-hidden="true" />
					</button>
				) : null}

				{activeItem.type === 'video' ? (
					<video src={activeItem.src} controls autoPlay className={styles.lightboxVideo} />
				) : activeItem.type === 'audio' ? (
					<audio src={activeItem.src} controls autoPlay className={styles.lightboxAudio} />
				) : (
					<img
						ref={imgRef}
						src={activeItem.src}
						alt={activeItem.alt ?? ''}
						className={styles.lightboxImg}
						style={{
							transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
							cursor: zoom > 1 ? 'grab' : 'zoom-in',
						}}
						onDoubleClick={() => {
							if (zoom > 1) {
								setZoom(1);
								setPan({ x: 0, y: 0 });
							} else {
								setZoom(2);
							}
						}}
						onPointerDown={(ev) => {
							if (zoom <= 1) return;
							dragStartRef.current = { clientX: ev.clientX, clientY: ev.clientY, panX: pan.x, panY: pan.y };
						}}
						onPointerMove={(ev) => {
							const d = dragStartRef.current;
							if (!d) return;
							setPan({ x: d.panX + (ev.clientX - d.clientX), y: d.panY + (ev.clientY - d.clientY) });
						}}
						onPointerUp={() => {
							dragStartRef.current = null;
						}}
					/>
				)}

				{count > 1 ? (
					<button
						type="button"
						className={`${styles.lightboxIconBtn} ${styles.lightboxNavBtn} ${styles.lightboxNext}`}
						aria-label={t('lightboxNext')}
						onClick={(ev) => {
							ev.stopPropagation();
							goStep(1);
						}}
					>
						<i className="ti ti-chevron-right" aria-hidden="true" />
					</button>
				) : null}
			</div>

			{activeItem.alt ? (
				<div className={styles.lightboxCaption}>{activeItem.alt}</div>
			) : null}
		</div>
	);
}
