/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pakkiI18n } from '../core/runtime.js';
import { isPakkiWebpEncodeSupported } from '../drive/upload-preprocess.js';
import { h } from '../shell/h.js';
import { PakkiLoading } from '../ui/PakkiLoading.js';
import { PakkiModalWindow } from './PakkiModalWindow.js';
import { mountPakkiOverlay } from './PakkiOverlayHost.js';
import styles from './pakki-overlays.module.scss';
import type { PakkiModalWindowHandle } from './PakkiModalWindow.js';

export type PakkiCropperInstance = {
	getCropperImage?: () => { $center?: (fit?: string) => void; clientWidth: number; getBoundingClientRect: () => DOMRect } | null;
	getCropperSelection?: () => {
		themeColor?: string;
		aspectRatio?: number;
		initialAspectRatio?: number;
		outlined?: boolean;
		$center?: () => void;
		$toCanvas: (opts: { width?: number }) => Promise<HTMLCanvasElement>;
		getBoundingClientRect: () => DOMRect;
	} | null;
};

export type PakkiCropperCtor = new (
	el: HTMLImageElement,
	options?: Record<string, unknown>,
) => PakkiCropperInstance;

async function fallbackCenterCrop(
	imageFile: File | Blob,
	aspectRatio: number | null,
): Promise<File | Blob> {
	if (typeof window === 'undefined' || typeof window.document?.createElement !== 'function') {
		return imageFile;
	}
	const url = URL.createObjectURL(imageFile);
	try {
		const img = await new Promise<HTMLImageElement>((resolve, reject) => {
			const el = new Image();
			el.onload = () => resolve(el);
			el.onerror = reject;
			el.src = url;
		});
		const natW = img.naturalWidth || img.width || 1;
		const natH = img.naturalHeight || img.height || 1;
		let sx = 0;
		let sy = 0;
		let sw = natW;
		let sh = natH;
		if (aspectRatio != null && Number.isFinite(aspectRatio) && aspectRatio > 0) {
			const currentRatio = natW / natH;
			if (currentRatio > aspectRatio) {
				sw = Math.round(natH * aspectRatio);
				sx = Math.round((natW - sw) / 2);
			} else if (currentRatio < aspectRatio) {
				sh = Math.round(natW / aspectRatio);
				sy = Math.round((natH - sh) / 2);
			}
		}
		const canvas = window.document.createElement('canvas');
		canvas.width = Math.max(1, sw);
		canvas.height = Math.max(1, sh);
		const ctx = canvas.getContext('2d');
		if (!ctx) return imageFile;
		ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
		const cropMime = isPakkiWebpEncodeSupported() ? 'image/webp' : 'image/png';
		const cropQuality = cropMime === 'image/webp' ? 0.92 : undefined;
		const { promise: blobPromise, resolve: resolveBlob } = Promise.withResolvers<Blob | null>();
		canvas.toBlob((res) => resolveBlob(res), cropMime, cropQuality);
		const blob = await blobPromise;
		if (!blob) return imageFile;
		const resolvedType = blob.type || cropMime;
		return imageFile instanceof File
			? new File([blob], normalizeCroppedFilename(imageFile.name, resolvedType), { type: resolvedType })
			: blob;
	} catch {
		return imageFile;
	} finally {
		URL.revokeObjectURL(url);
	}
}

function normalizeCroppedFilename(name: string, mimeType: string): string {
	const ext = mimeType === 'image/webp' ? '.webp' : mimeType === 'image/jpeg' ? '.jpg' : '.png';
	const base = name || 'cropped';
	if (base.toLowerCase().endsWith(ext)) return base;
	const dotIdx = base.lastIndexOf('.');
	return dotIdx > 0 ? `${base.slice(0, dotIdx)}${ext}` : `${base}${ext}`;
}

export type PakkiCropperDialogProps = {
	imageFile: File | Blob;
	aspectRatio: number | null;
	loadCropper?: () => Promise<PakkiCropperCtor | null>;
	onOk?: (cropped: File | Blob) => void;
	onCancel?: () => void;
	onClosed?: () => void;
};

export function PakkiCropperDialog({
	imageFile,
	aspectRatio,
	loadCropper,
	onOk,
	onCancel,
	onClosed,
}: PakkiCropperDialogProps) {
	const modalRef = useRef<PakkiModalWindowHandle | null>(null);
	const imgRef = useRef<HTMLImageElement | null>(null);
	const cropperRef = useRef<PakkiCropperInstance | null>(null);
	const settledRef = useRef(false);
	const userInteractedRef = useRef(false);
	const centerTimersRef = useRef<number[]>([]);
	const [loading, setLoading] = useState(true);
	const [submitting, setSubmitting] = useState(false);

	const imgUrl = useMemo(() => URL.createObjectURL(imageFile), [imageFile]);

	const clearCenterTimers = useCallback(() => {
		for (const id of centerTimersRef.current) {
			window.clearTimeout(id);
		}
		centerTimersRef.current = [];
	}, []);

	const markUserInteracted = useCallback(() => {
		userInteractedRef.current = true;
		clearCenterTimers();
	}, [clearCenterTimers]);

	useEffect(() => () => {
		URL.revokeObjectURL(imgUrl);
	}, [imgUrl]);

	useEffect(() => {
		let cancelled = false;
		userInteractedRef.current = false;
		clearCenterTimers();
		const img = imgRef.current;
		if (!img || !loadCropper) {
			setLoading(false);
			return undefined;
		}
		setLoading(true);
		void loadCropper().then((Cropper) => {
			if (cancelled || !Cropper || !imgRef.current) {
				if (!cancelled) setLoading(false);
				return;
			}
			const instance = new Cropper(imgRef.current, {});
			cropperRef.current = instance;
			const selection = instance.getCropperSelection?.();
			if (selection) {
				if (aspectRatio != null) selection.aspectRatio = aspectRatio;
				selection.initialAspectRatio = aspectRatio ?? 1;
				selection.outlined = true;
			}
			const centerSelection = () => {
				if (cancelled || userInteractedRef.current) return;
				cropperRef.current?.getCropperImage?.()?.$center?.('contain');
				cropperRef.current?.getCropperSelection?.()?.$center?.();
			};
			centerSelection();
			centerTimersRef.current = [
				window.setTimeout(centerSelection, 100),
				window.setTimeout(centerSelection, 450),
			];
			setLoading(false);
		}).catch(() => {
			if (!cancelled) setLoading(false);
		});
		return () => {
			cancelled = true;
			clearCenterTimers();
		};
	}, [aspectRatio, clearCenterTimers, loadCropper]);

	const handleCancel = useCallback(() => {
		if (!settledRef.current) {
			settledRef.current = true;
			onCancel?.();
		}
		modalRef.current?.close();
	}, [onCancel]);

	const handleOk = useCallback(async () => {
		if (loading || submitting) return;
		setSubmitting(true);
		try {
			let result: File | Blob;
			const cropper = cropperRef.current;
			const croppedImage = cropper?.getCropperImage?.();
			const croppedSection = cropper?.getCropperSelection?.();
			if (croppedImage && croppedSection) {
				const zoomedRate = croppedImage.getBoundingClientRect().width / Math.max(1, croppedImage.clientWidth);
				const widthToRender = croppedSection.getBoundingClientRect().width / Math.max(0.01, zoomedRate);
				const canvas = await croppedSection.$toCanvas({ width: Math.max(1, Math.round(widthToRender)) });
				const cropMime = isPakkiWebpEncodeSupported() ? 'image/webp' : 'image/png';
				const cropQuality = cropMime === 'image/webp' ? 0.92 : undefined;
				const blob = await new Promise<Blob>((resolve, reject) => {
					canvas.toBlob(
						(out) => (out ? resolve(out) : reject(new Error('Failed to render cropped blob'))),
						cropMime,
						cropQuality,
					);
				});
				const resolvedType = blob.type || cropMime;
				result = imageFile instanceof File
					? new File([blob], normalizeCroppedFilename(imageFile.name, resolvedType), { type: resolvedType })
					: blob;
			} else {
				result = await fallbackCenterCrop(imageFile, aspectRatio);
			}
			settledRef.current = true;
			onOk?.(result);
			modalRef.current?.close();
		} finally {
			setSubmitting(false);
		}
	}, [aspectRatio, imageFile, loading, onOk, submitting]);

	return h(PakkiModalWindow, {
		ref: modalRef,
		width: 800,
		height: 500,
		withOkButton: true,
		okButtonDisabled: loading || submitting,
		header: pakkiI18n.ts.cropImage,
		onClick: handleCancel,
		onClose: handleCancel,
		onEsc: handleCancel,
		onOk: () => {
			void handleOk();
		},
		onClosed,
	},
	h('div', { className: styles.cropperStage, 'data-pakki-cropper-dialog': 'true' },
		loading && h('div', { className: styles.previewLoadingMask }, h(PakkiLoading)),
		h('div', {
			className: styles.cropperContainer,
			onPointerDownCapture: markUserInteracted,
			onTouchStartCapture: markUserInteracted,
			onWheelCapture: markUserInteracted,
			onKeyDownCapture: markUserInteracted,
		},
			h('img', {
				ref: imgRef,
				src: imgUrl,
				alt: '',
				className: loadCropper ? styles.cropperSourceHidden : styles.cropperFallbackImg,
				onLoad: () => {
					if (!loadCropper) {
						setLoading(false);
						return;
					}
					if (!userInteractedRef.current) {
						cropperRef.current?.getCropperImage?.()?.$center?.('contain');
						cropperRef.current?.getCropperSelection?.()?.$center?.();
					}
				},
			}),
		),
	),
	);
}

export function pakkiOpenCropperDialog(options: {
	imageFile: File | Blob;
	aspectRatio: number | null;
	loadCropper?: () => Promise<PakkiCropperCtor | null>;
}): Promise<File | Blob> {
	return new Promise((resolve) => {
		let settled = false;
		mountPakkiOverlay((dispose) => h(PakkiCropperDialog, {
			imageFile: options.imageFile,
			aspectRatio: options.aspectRatio,
			loadCropper: options.loadCropper,
			onOk: (cropped) => {
				if (!settled) {
					settled = true;
					resolve(cropped);
				}
			},
			onCancel: () => {
				if (!settled) {
					settled = true;
					resolve(options.imageFile);
				}
			},
			onClosed: () => {
				if (!settled) {
					settled = true;
					resolve(options.imageFile);
				}
				dispose();
			},
		}));
	});
}
