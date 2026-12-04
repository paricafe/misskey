/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type * as Misskey from 'misskey-js';
import { closeLightbox, useOverlaySnapshot } from '@/core/overlay.js';
import styles from '@/modals/modals.module.scss';
import polish from '@/modals/overlay-polish.module.scss';
import { claimZIndex, registerDismissableLayer } from '@/motion/layers.js';
import { Presence } from '@/motion/presence.js';
import { Spring1D, SPRING_PRESETS, hapticTick } from '@/motion/spring.js';
import { cx } from '@/shell/h.js';
import { Icon } from '@/ui/index.js';

const LightboxLayer = memo(({
	files,
	initialIndex,
	entered,
}: {
	files: Misskey.entities.DriveFile[];
	initialIndex: number;
	entered: boolean;
}) => {
	const [idx, setIdx] = useState(initialIndex);
	const [scale, setScale] = useState(1);
	const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
	const [dismissOffsetY, setDismissOffsetY] = useState(0);
	const [swipeOffsetX, setSwipeOffsetX] = useState(0);
	const stageRef = useRef<HTMLDivElement | null>(null);
	const zIndex = useMemo(() => claimZIndex('lightbox'), []);
	const total = files.length;

	const resetTransform = useCallback(() => {
		setScale(1);
		setPan({ x: 0, y: 0 });
		setDismissOffsetY(0);
		setSwipeOffsetX(0);
	}, []);

	useEffect(() => {
		setIdx(initialIndex);
		resetTransform();
	}, [files, initialIndex, resetTransform]);

	useEffect(() => registerDismissableLayer(zIndex, closeLightbox), [zIndex]);

	const stepSlide = useCallback((delta: number) => {
		if (total <= 1) return;
		setIdx((cur) => (cur + delta + total) % total);
		setScale(1);
		setPan({ x: 0, y: 0 });
		setSwipeOffsetX(0);
	}, [total]);

	useEffect(() => {
		const onKey = (ev: KeyboardEvent) => {
			if (ev.key === 'ArrowLeft') stepSlide(-1);
			if (ev.key === 'ArrowRight') stepSlide(1);
			if (ev.key === '+' || ev.key === '=') setScale((s) => Math.min(4, Number((s + 0.4).toFixed(2))));
			if (ev.key === '-') {
				setScale((s) => {
					const next = Math.max(1, Number((s - 0.4).toFixed(2)));
					if (next <= 1.02) setPan({ x: 0, y: 0 });
					return next;
				});
			}
			if (ev.key === '0') resetTransform();
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [resetTransform, stepSlide]);

	useEffect(() => {
		const stage = stageRef.current;
		if (!stage) return;
		const springX = new Spring1D(0);
		const springY = new Spring1D(0);
		let dragging = false;
		let pointerId = -1;
		let mode: 'undecided' | 'pan' | 'swipeX' | 'dismissY' = 'undecided';
		let startX = 0;
		let startY = 0;
		let startPanX = 0;
		let startPanY = 0;
		let lastX = 0;
		let lastY = 0;
		let lastT = 0;
		let velX = 0;
		let velY = 0;

		const onDown = (ev: PointerEvent) => {
			if (ev.button !== 0 || !ev.isPrimary) return;
			springX.stop();
			springY.stop();
			dragging = true;
			pointerId = ev.pointerId;
			mode = scale > 1.05 ? 'pan' : 'undecided';
			startX = ev.clientX;
			startY = ev.clientY;
			lastX = startX;
			lastY = startY;
			startPanX = pan.x;
			startPanY = pan.y;
			lastT = window.performance.now();
			velX = 0;
			velY = 0;
		};

		const onMove = (ev: PointerEvent) => {
			if (!dragging || ev.pointerId !== pointerId) return;
			const dx = ev.clientX - startX;
			const dy = ev.clientY - startY;
			const now = window.performance.now();
			const dt = Math.max(0.004, (now - lastT) / 1000);
			velX = (ev.clientX - lastX) / dt;
			velY = (ev.clientY - lastY) / dt;
			lastX = ev.clientX;
			lastY = ev.clientY;
			lastT = now;

			if (mode === 'pan') {
				setPan({ x: startPanX + dx, y: startPanY + dy });
				return;
			}
			if (mode === 'undecided') {
				if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
				mode = Math.abs(dx) > Math.abs(dy) * 1.15 ? 'swipeX' : 'dismissY';
			}
			if (mode === 'swipeX') {
				setSwipeOffsetX(total > 1 ? dx : dx * 0.25);
			} else {
				setDismissOffsetY(dy);
			}
		};

		const onUp = (ev: PointerEvent) => {
			if (!dragging || ev.pointerId !== pointerId) return;
			dragging = false;
			const dx = ev.clientX - startX;
			const dy = ev.clientY - startY;
			if (mode === 'swipeX') {
				if (total > 1 && (Math.abs(dx) > 72 || Math.abs(velX) > 480)) {
					hapticTick('tap');
					stepSlide(dx < 0 ? 1 : -1);
				} else {
					springX.setImmediate(dx);
					springX.animateTo({
						to: 0,
						velocity: velX,
						config: SPRING_PRESETS.rebound,
						onWrite: (v) => setSwipeOffsetX(v),
					});
				}
			} else if (mode === 'dismissY') {
				if (Math.abs(dy) > 96 || Math.abs(velY) > 540) {
					hapticTick('tap');
					closeLightbox();
				} else {
					springY.setImmediate(dy);
					springY.animateTo({
						to: 0,
						velocity: velY,
						config: SPRING_PRESETS.rebound,
						onWrite: (v) => setDismissOffsetY(v),
					});
				}
			}
			mode = 'undecided';
		};

		stage.addEventListener('pointerdown', onDown);
		window.addEventListener('pointermove', onMove, { passive: true });
		window.addEventListener('pointerup', onUp);
		window.addEventListener('pointercancel', onUp);
		return () => {
			springX.stop();
			springY.stop();
			stage.removeEventListener('pointerdown', onDown);
			window.removeEventListener('pointermove', onMove);
			window.removeEventListener('pointerup', onUp);
			window.removeEventListener('pointercancel', onUp);
		};
	}, [pan.x, pan.y, scale, stepSlide, total]);

	const safeIdx = Math.max(0, Math.min(idx, total - 1));
	const file = files[safeIdx];
	if (!file) return null;

	const isVideo = file.type?.startsWith('video/');
	const isAudio = file.type?.startsWith('audio/');
	const dismissOpacity = Math.max(0.28, 1 - Math.abs(dismissOffsetY) / 360);

	return (
		<div
			className={cx(styles.lightboxRoot, entered && styles.lightboxRootEntered)}
			data-pakki-layer-z={zIndex}
			style={{ zIndex, background: `rgba(8, 8, 12, ${(0.92 * dismissOpacity).toFixed(3)})` }}
			role="dialog"
			aria-modal="true"
			onClick={closeLightbox}
		>
			<div className={polish.lightboxControls} onClick={(ev) => ev.stopPropagation()}>
				{total > 1 && <span className={polish.lightboxChip}>{safeIdx + 1} / {total}</span>}
				{!isVideo && !isAudio && (
					<>
						<button
							type="button"
							className={polish.lightboxChip}
							aria-label="Zoom out"
							onClick={() => setScale((s) => {
								const next = Math.max(1, Number((s - 0.5).toFixed(2)));
								if (next <= 1.02) setPan({ x: 0, y: 0 });
								return next;
							})}
						>
							<Icon name="zoom-out" size={16} />
						</button>
						<button
							type="button"
							className={polish.lightboxChip}
							onClick={resetTransform}
						>
							{scale.toFixed(1)}x
						</button>
						<button
							type="button"
							className={polish.lightboxChip}
							aria-label="Zoom in"
							onClick={() => setScale((s) => Math.min(4, Number((s + 0.5).toFixed(2))))}
						>
							<Icon name="zoom-in" size={16} />
						</button>
					</>
				)}
				<a
					href={file.url}
					target="_blank"
					rel="noopener noreferrer"
					className={polish.lightboxChip}
					style={{ textDecoration: 'none' }}
					aria-label="Open original"
				>
					<Icon name="external-link" size={16} />
				</a>
			</div>

			<button type="button" className={styles.lightboxClose} onClick={closeLightbox} aria-label="Close">
				<Icon name="x" size={18} />
			</button>

			{total > 1 && (
				<button
					type="button"
					className={styles.lightboxNav}
					style={{ left: '16px' }}
					aria-label="Previous"
					onClick={(ev) => {
						ev.stopPropagation();
						stepSlide(-1);
					}}
				>
					<Icon name="chevron-left" size={20} />
				</button>
			)}

			<div
				ref={stageRef}
				className={styles.lightboxStage}
				data-pakki-lightbox-stage="true"
				onClick={(ev) => ev.stopPropagation()}
				onWheel={(ev) => {
					if (isVideo || isAudio) return;
					ev.preventDefault();
					const delta = ev.deltaY < 0 ? 0.22 : -0.22;
					setScale((s) => {
						const next = Math.max(1, Math.min(4, Number((s + delta).toFixed(2))));
						if (next <= 1.02) setPan({ x: 0, y: 0 });
						return next;
					});
				}}
				onDoubleClick={() => {
					if (isVideo || isAudio) return;
					if (scale > 1.05) {
						resetTransform();
					} else {
						setScale(2.2);
					}
				}}
			>
				<div
					className={polish.lightboxCanvas}
					style={{
						transform: `translate3d(${(swipeOffsetX + pan.x).toFixed(1)}px, ${(dismissOffsetY + pan.y).toFixed(1)}px, 0) scale(${scale})`,
						cursor: scale > 1.05 ? 'grab' : 'default',
					}}
				>
					{isVideo ? (
						<video src={file.url} controls autoPlay className={styles.lightboxMedia} />
					) : isAudio ? (
						<audio src={file.url} controls autoPlay />
					) : (
						<img src={file.url} alt={file.comment ?? file.name} className={styles.lightboxMedia} draggable={false} />
					)}
				</div>
			</div>

			{total > 1 && (
				<button
					type="button"
					className={styles.lightboxNav}
					style={{ right: '16px' }}
					aria-label="Next"
					onClick={(ev) => {
						ev.stopPropagation();
						stepSlide(1);
					}}
				>
					<Icon name="chevron-right" size={20} />
				</button>
			)}

			{total > 1 && (
				<div className={styles.lightboxDots} onClick={(ev) => ev.stopPropagation()}>
					{files.map((f, i) => (
						<button
							key={f.id}
							type="button"
							aria-label={`${i + 1}`}
							onClick={() => {
								setIdx(i);
								resetTransform();
							}}
							style={{
								width: i === safeIdx ? '18px' : '8px',
								height: '8px',
								borderRadius: '999px',
								border: 'none',
								cursor: 'pointer',
								background: i === safeIdx ? '#ffffff' : 'rgba(255,255,255,0.4)',
								transition: 'width 180ms ease, background-color 180ms ease',
							}}
						/>
					))}
				</div>
			)}
		</div>
	);
});

export const MediaLightbox = memo(() => {
	const { modals } = useOverlaySnapshot();
	const lightbox = modals.lightbox;
	const lastRef = useRef<{ files: Misskey.entities.DriveFile[]; index: number } | null>(null);
	if (lightbox) lastRef.current = lightbox;
	const active = lightbox ?? lastRef.current;

	return (
		<Presence present={Boolean(lightbox)} exitDurationMs={190}>
			{(stage) => active && createPortal(
				<LightboxLayer
					files={active.files}
					initialIndex={active.index}
					entered={stage === 'entered'}
				/>,
				window.document.body,
			)}
		</Presence>
	);
});
