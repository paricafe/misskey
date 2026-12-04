/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { i18n } from '@/core/i18n.js';
import { Button } from '@/ui/Button.js';
import { Modal } from '@/ui/Modal.js';
import { Slider } from '@/ui/Slider.js';
import styles from '@/ui/ui-modals.module.scss';

type PendingCrop = {
	file: File;
	aspectRatio: number;
	title?: string;
	resolve: (cropped: File | null) => void;
};

let pendingCrop: PendingCrop | null = null;
const cropListeners = new Set<() => void>();

function notifyCrop(): void {
	for (const fn of cropListeners) fn();
}

export function openImageCropper(
	file: File,
	opts: { aspectRatio?: number; title?: string } = {},
): Promise<File | null> {
	return new Promise((resolve) => {
		if (pendingCrop) pendingCrop.resolve(null);
		pendingCrop = {
			file,
			aspectRatio: opts.aspectRatio ?? 1,
			title: opts.title,
			resolve,
		};
		notifyCrop();
	});
}

function finishCrop(result: File | null): void {
	const cur = pendingCrop;
	pendingCrop = null;
	notifyCrop();
	cur?.resolve(result);
}

export const ImageCropModalHost = memo(() => {
	const req = useSyncExternalStore(
		(cb) => {
			cropListeners.add(cb);
			return () => cropListeners.delete(cb);
		},
		() => pendingCrop,
		() => null,
	);
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const imgRef = useRef<HTMLImageElement | null>(null);
	const [zoom, setZoom] = useState(1);
	const [offset, setOffset] = useState({ x: 0, y: 0 });
	const dragRef = useRef<{ active: boolean; x: number; y: number; ox: number; oy: number }>({
		active: false,
		x: 0,
		y: 0,
		ox: 0,
		oy: 0,
	});

	const aspect = req?.aspectRatio ?? 1;
	const viewW = aspect >= 1.5 ? 360 : 280;
	const viewH = Math.round(viewW / aspect);

	const draw = useCallback(() => {
		const canvas = canvasRef.current;
		const img = imgRef.current;
		if (!canvas || !img) return;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;

		ctx.clearRect(0, 0, canvas.width, canvas.height);
		ctx.fillStyle = '#0f0f13';
		ctx.fillRect(0, 0, canvas.width, canvas.height);

		const baseScale = Math.max(canvas.width / img.naturalWidth, canvas.height / img.naturalHeight);
		const scale = baseScale * zoom;
		const drawW = img.naturalWidth * scale;
		const drawH = img.naturalHeight * scale;
		const maxShiftX = Math.max(0, (drawW - canvas.width) / 2);
		const maxShiftY = Math.max(0, (drawH - canvas.height) / 2);
		const clampedX = Math.max(-maxShiftX, Math.min(maxShiftX, offset.x));
		const clampedY = Math.max(-maxShiftY, Math.min(maxShiftY, offset.y));
		const left = (canvas.width - drawW) / 2 + clampedX;
		const top = (canvas.height - drawH) / 2 + clampedY;

		ctx.drawImage(img, left, top, drawW, drawH);

		ctx.strokeStyle = 'rgba(255,255,255,0.28)';
		ctx.lineWidth = 1;
		for (let i = 1; i <= 2; i++) {
			const gx = (canvas.width / 3) * i;
			const gy = (canvas.height / 3) * i;
			ctx.beginPath();
			ctx.moveTo(gx, 0);
			ctx.lineTo(gx, canvas.height);
			ctx.stroke();
			ctx.beginPath();
			ctx.moveTo(0, gy);
			ctx.lineTo(canvas.width, gy);
			ctx.stroke();
		}
	}, [offset.x, offset.y, zoom]);

	const drawRef = useRef(draw);
	drawRef.current = draw;

	useEffect(() => {
		if (!req) {
			imgRef.current = null;
			return;
		}
		let cancelled = false;
		setZoom(1);
		setOffset({ x: 0, y: 0 });
		const url = window.URL.createObjectURL(req.file);
		const img = new window.Image();
		img.onload = () => {
			if (cancelled) return;
			imgRef.current = img;
			drawRef.current();
		};
		img.src = url;
		return () => {
			cancelled = true;
			imgRef.current = null;
			window.URL.revokeObjectURL(url);
		};
	}, [req]);

	useEffect(() => {
		draw();
	}, [draw, viewH, viewW]);

	const commitCrop = () => {
		const img = imgRef.current;
		const canvas = canvasRef.current;
		if (!req || !img || !canvas) return;
		const outW = aspect >= 1.5 ? 1200 : 512;
		const outH = Math.round(outW / aspect);
		const exportCanvas = window.document.createElement('canvas');
		exportCanvas.width = outW;
		exportCanvas.height = outH;
		const ctx = exportCanvas.getContext('2d');
		if (!ctx) return;

		const ratioX = outW / canvas.width;
		const baseScale = Math.max(canvas.width / img.naturalWidth, canvas.height / img.naturalHeight);
		const scale = baseScale * zoom * ratioX;
		const drawW = img.naturalWidth * scale;
		const drawH = img.naturalHeight * scale;
		const maxShiftX = Math.max(0, (drawW - outW) / 2);
		const maxShiftY = Math.max(0, (drawH - outH) / 2);
		const ox = Math.max(-maxShiftX, Math.min(maxShiftX, offset.x * ratioX));
		const oy = Math.max(-maxShiftY, Math.min(maxShiftY, offset.y * ratioX));
		ctx.drawImage(img, (outW - drawW) / 2 + ox, (outH - drawH) / 2 + oy, drawW, drawH);

		exportCanvas.toBlob((blob) => {
			if (!blob) {
				finishCrop(req.file);
				return;
			}
			const baseName = req.file.name.replace(/\.[^.]+$/, '') || 'cropped';
			finishCrop(new File([blob], `${baseName}.png`, { type: 'image/png' }));
		}, 'image/png');
	};

	return (
		<Modal
			open={Boolean(req)}
			tier="dialog"
			width={460}
			title={req?.title ?? i18n.ts.cropImage}
			icon="crop"
			onClose={() => finishCrop(null)}
			footer={(
				<>
					<Button onClick={() => finishCrop(req?.file ?? null)}>{i18n.ts.skip}</Button>
					<Button variant="primary" icon="check" onClick={commitCrop}>{i18n.ts.ok}</Button>
				</>
			)}
		>
			<div className={styles.cropStage}>
				<canvas
					ref={canvasRef}
					width={viewW}
					height={viewH}
					className={styles.cropCanvas}
					onPointerDown={(ev) => {
						ev.currentTarget.setPointerCapture(ev.pointerId);
						dragRef.current = { active: true, x: ev.clientX, y: ev.clientY, ox: offset.x, oy: offset.y };
					}}
					onPointerMove={(ev) => {
						if (!dragRef.current.active) return;
						setOffset({
							x: dragRef.current.ox + (ev.clientX - dragRef.current.x),
							y: dragRef.current.oy + (ev.clientY - dragRef.current.y),
						});
					}}
					onPointerUp={() => { dragRef.current.active = false; }}
					onPointerCancel={() => { dragRef.current.active = false; }}
					onWheel={(ev) => {
						ev.preventDefault();
						setZoom((z) => Math.max(1, Math.min(4, Number((z - ev.deltaY * 0.002).toFixed(2)))));
					}}
				/>
				<div style={{ width: '100%' }}>
					<Slider
						value={zoom}
						onChange={setZoom}
						min={1}
						max={4}
						step={0.05}
						defaultValue={1}
						label={i18n.ts.size}
						formatValue={(v) => `${v.toFixed(2)}x`}
					/>
				</div>
			</div>
		</Modal>
	);
});
