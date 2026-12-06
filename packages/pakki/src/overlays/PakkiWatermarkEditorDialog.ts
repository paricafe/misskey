/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { url as configUrl } from '@@/js/config.js';
import { useOptionalPakkiSnapshot } from '../core/host-context.js';
import { pakkiI18n } from '../core/runtime.js';
import { useOptionalPakkiSettingsBridge } from '../core/settings-context.js';
import { chooseFileFromPc, selectFile } from '../drive/drive-launchers.js';
import { cx, h } from '../shell/h.js';
import { PakkiButton } from '../ui/PakkiButton.js';
import { PakkiFolder } from '../ui/PakkiFolder.js';
import { PakkiFormSlot } from '../ui/PakkiFormPrimitives.js';
import { PakkiInput } from '../ui/PakkiInput.js';
import { PakkiRange } from '../ui/PakkiRange.js';
import { PakkiSwitch } from '../ui/PakkiSwitch.js';
import { PakkiModalWindow } from './PakkiModalWindow.js';
import {
	mountPakkiOverlay,
	pakkiAlert,
	pakkiConfirm,
	pakkiInputText,
	pakkiPopupMenu,
} from './PakkiOverlayHost.js';
import { renderWatermarkToCanvas } from './pakki-media-renderers.js';
import styles from './pakki-overlays.module.scss';
import type {
	PakkiWatermarkAlign,
	PakkiWatermarkLayer,
	PakkiWatermarkLayers,
	PakkiWatermarkPreset,
} from './pakki-media-renderers.js';
import type { PakkiModalWindowHandle } from './PakkiModalWindow.js';
import type { MouseEvent as ReactMouseEvent } from 'react';

function genId(): string {
	return Math.random().toString(36).slice(2, 10);
}

function cloneLayers(layers: PakkiWatermarkLayers): PakkiWatermarkLayers {
	return JSON.parse(JSON.stringify(layers)) as PakkiWatermarkLayers;
}

function loadImg(src: string): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const img = new Image();
		img.onload = () => resolve(img);
		img.onerror = reject;
		img.src = src;
	});
}

function PositionGrid({
	x,
	y,
	onChange,
}: {
	x: PakkiWatermarkAlign['x'];
	y: PakkiWatermarkAlign['y'];
	onChange: (nextX: PakkiWatermarkAlign['x'], nextY: PakkiWatermarkAlign['y']) => void;
}) {
	const rows: readonly PakkiWatermarkAlign['y'][] = ['top', 'center', 'bottom'];
	const cols: readonly PakkiWatermarkAlign['x'][] = ['left', 'center', 'right'];
	return h('div', { className: styles.positionGrid },
		rows.flatMap((ry) => cols.map((cxVal) => {
			const active = x === cxVal && y === ry;
			return h('button', {
				key: `${ry}-${cxVal}`,
				type: 'button',
				className: cx('_button', styles.positionCell, active && styles.positionCellActive),
				'aria-pressed': active,
				onClick: () => onChange(cxVal, ry),
			}, active ? h('i', { className: 'ti ti-circle-filled' }) : h('i', { className: 'ti ti-point' }));
		})),
	);
}

export type PakkiWatermarkEditorDialogProps = {
	presetEditMode?: boolean;
	preset?: PakkiWatermarkPreset | null;
	layers?: PakkiWatermarkLayers | null;
	image?: File | null;
	onOk?: (layers: PakkiWatermarkLayers) => void;
	onPresetOk?: (preset: PakkiWatermarkPreset) => void;
	onCancel?: () => void;
	onClosed?: () => void;
};

export function PakkiWatermarkEditorDialog({
	presetEditMode = false,
	preset,
	layers: initialLayers,
	image: providedImage = null,
	onOk,
	onPresetOk,
	onCancel,
	onClosed,
}: PakkiWatermarkEditorDialogProps) {
	const snapshot = useOptionalPakkiSnapshot();
	const settingsBridge = useOptionalPakkiSettingsBridge();
	const modalRef = useRef<PakkiModalWindowHandle | null>(null);
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const settledRef = useRef(false);

	const [layers, setLayers] = useState<PakkiWatermarkLayers>(() => cloneLayers(initialLayers ?? preset?.layers ?? []));
	const [sampleType, setSampleType] = useState<'3_2' | '2_3' | 'provided'>(providedImage ? 'provided' : '3_2');
	const [customImageFile, setCustomImageFile] = useState<File | null>(providedImage);

	const updateLayer = useCallback((id: string, updater: (prev: PakkiWatermarkLayer) => PakkiWatermarkLayer) => {
		setLayers((prev) => prev.map((item) => (item.id === id ? updater(item) : item)));
	}, []);

	useEffect(() => {
		let cancelled = false;
		const canvas = canvasRef.current;
		if (!canvas) return undefined;

		void (async () => {
			let source: HTMLImageElement | ImageBitmap | null = null;
			let w = 1500;
			let hPx = 1000;
			let bitmapToClose: ImageBitmap | null = null;
			try {
				if (sampleType === 'provided' && customImageFile) {
					bitmapToClose = await window.createImageBitmap(customImageFile);
					source = bitmapToClose;
					const scale = Math.min(1, 1000 / Math.max(1, bitmapToClose.width), 1000 / Math.max(1, bitmapToClose.height));
					w = Math.floor(bitmapToClose.width * scale);
					hPx = Math.floor(bitmapToClose.height * scale);
				} else if (sampleType === '2_3') {
					source = await loadImg('/client-assets/sample/2-3.jpg');
					w = 1000;
					hPx = 1500;
				} else {
					source = await loadImg('/client-assets/sample/3-2.jpg');
				}
				if (cancelled || !source || !canvasRef.current) return;
				const profileUrl = snapshot?.user?.id
					? `${typeof window !== 'undefined' ? window.location.origin : configUrl}/users/${snapshot.user.id}`
					: configUrl;
				await renderWatermarkToCanvas({
					canvas: canvasRef.current,
					renderWidth: w,
					renderHeight: hPx,
					image: source,
					layers,
					context: {
						profileUrl,
						renderQrCodeSvg: settingsBridge?.renderQrCodeSvg,
					},
				});
			} catch {
			} finally {
				bitmapToClose?.close();
			}
		})();

		return () => {
			cancelled = true;
		};
	}, [customImageFile, layers, sampleType, settingsBridge?.renderQrCodeSvg, snapshot?.user?.id]);

	const handleCancel = useCallback(async () => {
		if (presetEditMode) {
			const { canceled } = await pakkiConfirm({
				type: 'question',
				text: pakkiI18n.ts._watermarkEditor.quitWithoutSaveConfirm,
			});
			if (canceled) return;
		}
		if (!settledRef.current) {
			settledRef.current = true;
			onCancel?.();
		}
		modalRef.current?.close();
	}, [onCancel, presetEditMode]);

	const handleSave = useCallback(async () => {
		if (presetEditMode) {
			const { canceled, result } = await pakkiInputText({
				title: pakkiI18n.ts.name,
				default: preset?.name ?? '',
			});
			if (canceled) return;
			settledRef.current = true;
			onPresetOk?.({
				id: preset?.id ?? genId(),
				name: result || '',
				layers: cloneLayers(layers),
			});
			modalRef.current?.close();
			return;
		}
		settledRef.current = true;
		onOk?.(cloneLayers(layers));
		modalRef.current?.close();
	}, [layers, onOk, onPresetOk, preset?.id, preset?.name, presetEditMode]);

	const handleAddLayer = useCallback((ev: ReactMouseEvent<HTMLElement>) => {
		const username = snapshot?.user?.username ?? 'user';
		const append = (layer: PakkiWatermarkLayer) => setLayers((prev) => [...prev, layer]);
		void pakkiPopupMenu([
			{
				text: pakkiI18n.ts._watermarkEditor.text,
				action: () => append({
					id: genId(),
					type: 'text',
					text: `(c) @${username}`,
					align: { x: 'right', y: 'bottom', margin: 0 },
					scale: 0.3,
					angle: 0,
					opacity: 0.75,
					repeat: false,
					noBoundingBoxExpansion: false,
				}),
			},
			{
				text: pakkiI18n.ts._watermarkEditor.image,
				action: () => append({
					id: genId(),
					type: 'image',
					imageId: null,
					imageUrl: null,
					align: { x: 'right', y: 'bottom', margin: 0 },
					scale: 0.3,
					angle: 0,
					opacity: 0.75,
					repeat: false,
					noBoundingBoxExpansion: false,
					cover: false,
				}),
			},
			{
				text: pakkiI18n.ts._watermarkEditor.qr,
				action: () => append({
					id: genId(),
					type: 'qr',
					data: '',
					align: { x: 'right', y: 'bottom', margin: 0 },
					scale: 0.3,
					opacity: 1,
				}),
			},
			{
				text: pakkiI18n.ts._watermarkEditor.stripe,
				action: () => append({
					id: genId(),
					type: 'stripe',
					angle: 0.5,
					frequency: 10,
					threshold: 0.1,
					color: [1, 1, 1],
					opacity: 0.75,
				}),
			},
			{
				text: pakkiI18n.ts._watermarkEditor.polkadot,
				action: () => append({
					id: genId(),
					type: 'polkadot',
					angle: 0.5,
					scale: 3,
					majorRadius: 0.1,
					minorRadius: 0.25,
					majorOpacity: 0.75,
					minorOpacity: 0.5,
					minorDivisions: 4,
					color: [1, 1, 1],
					opacity: 0.75,
				}),
			},
			{
				text: pakkiI18n.ts._watermarkEditor.checker,
				action: () => append({
					id: genId(),
					type: 'checker',
					angle: 0.5,
					scale: 3,
					color: [1, 1, 1],
					opacity: 0.75,
				}),
			},
		], ev.currentTarget);
	}, [snapshot?.user?.username]);

	const moveLayer = useCallback((id: string, delta: -1 | 1) => {
		setLayers((prev) => {
			const idx = prev.findIndex((item) => item.id === id);
			const nextIdx = idx + delta;
			if (idx < 0 || nextIdx < 0 || nextIdx >= prev.length) return prev;
			const next = [...prev];
			const tmp = next[nextIdx];
			next[nextIdx] = next[idx];
			next[idx] = tmp;
			return next;
		});
	}, []);

	const layerTitle = (layer: PakkiWatermarkLayer): string => {
		switch (layer.type) {
			case 'text': return pakkiI18n.ts._watermarkEditor.text;
			case 'image': return pakkiI18n.ts._watermarkEditor.image;
			case 'qr': return pakkiI18n.ts._watermarkEditor.qr;
			case 'stripe': return pakkiI18n.ts._watermarkEditor.stripe;
			case 'polkadot': return pakkiI18n.ts._watermarkEditor.polkadot;
			case 'checker': return pakkiI18n.ts._watermarkEditor.checker;
		}
	};

	return h(PakkiModalWindow, {
		ref: modalRef,
		width: 1000,
		height: 600,
		withOkButton: true,
		header: h('span', null, h('i', { className: 'ti ti-copyright', style: { marginRight: '0.5em' } }), pakkiI18n.ts._watermarkEditor.title),
		onClick: () => { void handleCancel(); },
		onClose: () => { void handleCancel(); },
		onEsc: () => { void handleCancel(); },
		onOk: () => { void handleSave(); },
		onClosed,
	},
	h('div', { className: styles.previewWithControlsGrid, 'data-pakki-watermark-editor': 'true' },
		h('div', { className: styles.previewStage },
			h('canvas', { ref: canvasRef, className: styles.previewCanvas }),
			h('div', { className: cx('_acrylic', styles.previewBadge) }, pakkiI18n.ts.preview),
			!providedImage && h('div', { className: cx('_acrylic', styles.previewSampleControls) },
				h('button', {
					type: 'button',
					className: cx('_button', styles.previewSampleBtn, sampleType === '3_2' && styles.previewSampleBtnActive),
					onClick: () => setSampleType('3_2'),
				}, h('i', { className: 'ti ti-crop-landscape' })),
				h('button', {
					type: 'button',
					className: cx('_button', styles.previewSampleBtn, sampleType === '2_3' && styles.previewSampleBtnActive),
					onClick: () => setSampleType('2_3'),
				}, h('i', { className: 'ti ti-crop-portrait' })),
				h('button', {
					type: 'button',
					className: cx('_button', styles.previewSampleBtn),
					onClick: () => {
						void chooseFileFromPc({ multiple: false }).then((files) => {
							if (files[0]) {
								setCustomImageFile(files[0]);
								setSampleType('provided');
							}
						});
					},
				}, h('i', { className: 'ti ti-upload' })),
			),
		),
		h('div', { className: styles.previewControlsPane },
			h('div', { className: '_gaps_s' },
				layers.map((layer) => h(PakkiFolder, {
					key: layer.id,
					defaultOpen: false,
					label: layerTitle(layer),
					footer: h('div', { className: '_buttons' },
						h(PakkiButton, {
							iconOnly: true,
							onClick: () => setLayers((prev) => prev.filter((item) => item.id !== layer.id)),
						}, h('i', { className: 'ti ti-trash' })),
						h(PakkiButton, {
							iconOnly: true,
							onClick: () => moveLayer(layer.id, -1),
						}, h('i', { className: 'ti ti-arrow-up' })),
						h(PakkiButton, {
							iconOnly: true,
							onClick: () => moveLayer(layer.id, 1),
						}, h('i', { className: 'ti ti-arrow-down' })),
					),
				},
				h('div', { className: '_gaps_s' },
					layer.type === 'text' && h(PakkiInput, {
						value: layer.text,
						label: pakkiI18n.ts._watermarkEditor.text,
						onChange: (next) => updateLayer(layer.id, (prev) => prev.type === 'text' ? { ...prev, text: String(next ?? '') } : prev),
					}),
					layer.type === 'image' && h(PakkiButton, {
						inline: true,
						rounded: true,
						primary: true,
						onClick: (ev: ReactMouseEvent<HTMLElement>) => {
							void selectFile({
								anchorElement: ev.currentTarget,
								multiple: false,
							}).then((picked) => {
								if (!picked) return;
								if (!picked.type.startsWith('image')) {
									void pakkiAlert({
										type: 'warning',
										title: pakkiI18n.ts._watermarkEditor.driveFileTypeWarn,
										text: pakkiI18n.ts._watermarkEditor.driveFileTypeWarnDescription,
									});
									return;
								}
								updateLayer(layer.id, (prev) => prev.type === 'image' ? { ...prev, imageId: picked.id, imageUrl: picked.url } : prev);
							});
						},
					}, pakkiI18n.ts.selectFile),
					layer.type === 'qr' && h(PakkiInput, {
						value: layer.data,
						label: pakkiI18n.ts._watermarkEditor.text,
						caption: pakkiI18n.ts._watermarkEditor.leaveBlankToAccountUrl,
						onChange: (next) => updateLayer(layer.id, (prev) => prev.type === 'qr' ? { ...prev, data: String(next ?? '') } : prev),
					}),
					(layer.type === 'text' || layer.type === 'image' || layer.type === 'qr') && h(PakkiFormSlot, {
						label: pakkiI18n.ts._watermarkEditor.position,
					}, h(PositionGrid, {
						x: layer.align.x,
						y: layer.align.y,
						onChange: (nx, ny) => updateLayer(layer.id, (prev) => (
							prev.type === 'text' || prev.type === 'image' || prev.type === 'qr'
								? { ...prev, align: { ...prev.align, x: nx, y: ny } }
								: prev
						)),
					})),
					(layer.type === 'text' || layer.type === 'image' || layer.type === 'qr') && h(PakkiRange, {
						value: layer.align.margin ?? 0,
						min: 0,
						max: 0.25,
						step: 0.01,
						label: pakkiI18n.ts._watermarkEditor.margin,
						textConverter: (v) => `${(v * 100).toFixed(1)}%`,
						onChange: (v) => updateLayer(layer.id, (prev) => (
							prev.type === 'text' || prev.type === 'image' || prev.type === 'qr'
								? { ...prev, align: { ...prev.align, margin: v } }
								: prev
						)),
					}),
					layer.type === 'stripe' && h(PakkiRange, {
						value: layer.frequency,
						min: 1,
						max: 30,
						step: 0.01,
						label: pakkiI18n.ts._watermarkEditor.stripeFrequency,
						onChange: (v) => updateLayer(layer.id, (prev) => prev.type === 'stripe' ? { ...prev, frequency: v } : prev),
					}),
					layer.type === 'stripe' && h(PakkiRange, {
						value: layer.threshold,
						min: 0,
						max: 1,
						step: 0.01,
						label: pakkiI18n.ts._watermarkEditor.stripeWidth,
						onChange: (v) => updateLayer(layer.id, (prev) => prev.type === 'stripe' ? { ...prev, threshold: v } : prev),
					}),
					'scale' in layer && h(PakkiRange, {
						value: layer.scale,
						min: 0,
						max: layer.type === 'polkadot' || layer.type === 'checker' ? 10 : 1,
						step: 0.01,
						label: pakkiI18n.ts._watermarkEditor.scale,
						textConverter: layer.type === 'polkadot' || layer.type === 'checker' ? undefined : (v) => `${(v * 100).toFixed(1)}%`,
						onChange: (v) => updateLayer(layer.id, (prev) => ('scale' in prev ? { ...prev, scale: v } as PakkiWatermarkLayer : prev)),
					}),
					'angle' in layer && h(PakkiRange, {
						value: layer.angle,
						min: -1,
						max: 1,
						step: 0.01,
						label: pakkiI18n.ts._watermarkEditor.angle,
						onChange: (v) => updateLayer(layer.id, (prev) => ('angle' in prev ? { ...prev, angle: v } as PakkiWatermarkLayer : prev)),
					}),
					h(PakkiRange, {
						value: layer.opacity,
						min: 0,
						max: 1,
						step: 0.01,
						label: pakkiI18n.ts._watermarkEditor.opacity,
						textConverter: (v) => `${(v * 100).toFixed(1)}%`,
						onChange: (v) => updateLayer(layer.id, (prev) => ({ ...prev, opacity: v })),
					}),
					(layer.type === 'text' || layer.type === 'image') && h(PakkiSwitch, {
						checked: layer.repeat,
						onChange: (checked) => updateLayer(layer.id, (prev) => (prev.type === 'text' || prev.type === 'image' ? { ...prev, repeat: checked } : prev)),
					}, pakkiI18n.ts._watermarkEditor.repeat),
					layer.type === 'image' && h(PakkiSwitch, {
						checked: layer.cover,
						onChange: (checked) => updateLayer(layer.id, (prev) => (prev.type === 'image' ? { ...prev, cover: checked } : prev)),
					}, pakkiI18n.ts._watermarkEditor.cover),
				),
				)),
				h(PakkiButton, {
					rounded: true,
					primary: true,
					style: { margin: '8px auto 0' },
					onClick: handleAddLayer,
				}, h('i', { className: 'ti ti-plus' })),
			),
		),
	),
	);
}

export function pakkiOpenWatermarkEditor(options: Omit<PakkiWatermarkEditorDialogProps, 'onClosed'> = {}): Promise<{
	layers?: PakkiWatermarkLayers;
	preset?: PakkiWatermarkPreset;
} | null> {
	return new Promise((resolve) => {
		let settled = false;
		mountPakkiOverlay((dispose) => h(PakkiWatermarkEditorDialog, {
			...options,
			onOk: (nextLayers) => {
				if (!settled) {
					settled = true;
					options.onOk?.(nextLayers);
					resolve({ layers: nextLayers });
				}
			},
			onPresetOk: (nextPreset) => {
				if (!settled) {
					settled = true;
					options.onPresetOk?.(nextPreset);
					resolve({ preset: nextPreset });
				}
			},
			onCancel: () => {
				if (!settled) {
					settled = true;
					options.onCancel?.();
					resolve(null);
				}
			},
			onClosed: () => {
				if (!settled) {
					settled = true;
					resolve(null);
				}
				dispose();
			},
		}));
	});
}
