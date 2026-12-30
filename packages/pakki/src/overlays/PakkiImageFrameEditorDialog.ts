/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { url as configUrl } from '@@/js/config.js';
import { readImageFrameExif } from '@@/js/image-upload-preprocess.js';
import type { ImageFrameExif } from '@@/js/image-upload-preprocess.js';
import { useOptionalPakkiSnapshot } from '../core/host-context.js';
import { pakkiI18n } from '../core/runtime.js';
import { useOptionalPakkiSettingsBridge } from '../core/settings-context.js';
import { chooseFileFromPc } from '../drive/drive-launchers.js';
import { cx, h } from '../shell/h.js';
import { PakkiFolder } from '../ui/PakkiFolder.js';
import { PakkiInfo } from '../ui/PakkiInfo.js';
import { PakkiInput } from '../ui/PakkiInput.js';
import { PakkiRange } from '../ui/PakkiRange.js';
import { PakkiSelect } from '../ui/PakkiSelect.js';
import { PakkiSwitch } from '../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../ui/PakkiTextarea.js';
import { PakkiModalWindow } from './PakkiModalWindow.js';
import { mountPakkiOverlay, pakkiConfirm, pakkiInputText } from './PakkiOverlayHost.js';
import { renderImageFrameToCanvas } from './pakki-media-renderers.js';
import styles from './pakki-overlays.module.scss';
import type { PakkiImageFrameParams, PakkiImageFramePreset } from './pakki-media-renderers.js';
import type { PakkiModalWindowHandle } from './PakkiModalWindow.js';

function genId(): string {
	return Math.random().toString(36).slice(2, 10);
}

const DEFAULT_FRAME_PARAMS: PakkiImageFrameParams = {
	borderThickness: 0.05,
	borderRadius: 0,
	labelTop: {
		enabled: false,
		scale: 1.0,
		padding: 0.2,
		textBig: '',
		textSmall: '',
		centered: false,
		withQrCode: false,
	},
	labelBottom: {
		enabled: true,
		scale: 1.0,
		padding: 0.2,
		textBig: '{year}/{0month}/{0day}',
		textSmall: '{camera_mm}mm   f/{camera_f}   {camera_s}s   ISO{camera_iso}',
		centered: false,
		withQrCode: true,
	},
	bgColor: [1, 1, 1],
	fgColor: [0, 0, 0],
	font: 'sans-serif',
};

function rgbToHex(rgb: readonly [number, number, number]): string {
	const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n * 255))).toString(16).padStart(2, '0');
	return `#${toHex(rgb[0])}${toHex(rgb[1])}${toHex(rgb[2])}`;
}

function hexToRgb(hex: string): [number, number, number] | null {
	const cleaned = hex.replace('#', '');
	if (!/^[0-9a-f]{6}$/i.test(cleaned)) return null;
	return [
		Number.parseInt(cleaned.slice(0, 2), 16) / 255,
		Number.parseInt(cleaned.slice(2, 4), 16) / 255,
		Number.parseInt(cleaned.slice(4, 6), 16) / 255,
	];
}

function loadImg(src: string): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const img = new Image();
		img.onload = () => resolve(img);
		img.onerror = reject;
		img.src = src;
	});
}

export type PakkiImageFrameEditorDialogProps = {
	presetEditMode?: boolean;
	preset?: PakkiImageFramePreset | null;
	params?: PakkiImageFrameParams | null;
	image?: File | null;
	imageCaption?: string | null;
	imageFilename?: string | null;
	onOk?: (params: PakkiImageFrameParams) => void;
	onPresetOk?: (preset: PakkiImageFramePreset) => void;
	onCancel?: () => void;
	onClosed?: () => void;
};

export function PakkiImageFrameEditorDialog({
	presetEditMode = false,
	preset,
	params: initialParams,
	image: providedImage = null,
	imageCaption = 'Example caption',
	imageFilename = 'example_file_name.jpg',
	onOk,
	onPresetOk,
	onCancel,
	onClosed,
}: PakkiImageFrameEditorDialogProps) {
	const snapshot = useOptionalPakkiSnapshot();
	const settingsBridge = useOptionalPakkiSettingsBridge();
	const modalRef = useRef<PakkiModalWindowHandle | null>(null);
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const settledRef = useRef(false);

	const [params, setParams] = useState<PakkiImageFrameParams>(() => (
		JSON.parse(JSON.stringify(initialParams ?? preset?.params ?? DEFAULT_FRAME_PARAMS)) as PakkiImageFrameParams
	));
	const [sampleType, setSampleType] = useState<'3_2' | '2_3' | 'provided'>(providedImage ? 'provided' : '3_2');
	const [customFile, setCustomFile] = useState<File | null>(providedImage);

	useEffect(() => {
		let cancelled = false;
		if (!canvasRef.current) return undefined;

		void (async () => {
			let source: HTMLImageElement | ImageBitmap | null = null;
			let bitmapToClose: ImageBitmap | null = null;
			let exif: ImageFrameExif | null = null;
			let effectiveFilename: string | null = imageFilename;
			try {
				if (sampleType === 'provided' && customFile) {
					const [bitmap, parsedExif] = await Promise.all([
						window.createImageBitmap(customFile),
						readImageFrameExif(customFile),
					]);
					bitmapToClose = bitmap;
					source = bitmap;
					exif = parsedExif ?? {};
					effectiveFilename = providedImage ? imageFilename : customFile.name;
				} else if (sampleType === '2_3') {
					source = await loadImg('/client-assets/sample/2-3.jpg');
				} else {
					source = await loadImg('/client-assets/sample/3-2.jpg');
				}
				if (cancelled || !source || !canvasRef.current) return;
				const profileUrl = snapshot?.user?.id
					? `${typeof window !== 'undefined' ? window.location.origin : configUrl}/users/${snapshot.user.id}`
					: configUrl;
				await renderImageFrameToCanvas({
					canvas: canvasRef.current,
					image: source,
					params,
					caption: imageCaption,
					filename: effectiveFilename,
					exif,
					renderAsPreview: true,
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
	}, [customFile, imageCaption, imageFilename, params, providedImage, sampleType, settingsBridge?.renderQrCodeSvg, snapshot?.user?.id]);

	const handleCancel = useCallback(async () => {
		if (presetEditMode) {
			const { canceled } = await pakkiConfirm({
				type: 'question',
				text: pakkiI18n.ts._imageFrameEditor.quitWithoutSaveConfirm,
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
		const copy = JSON.parse(JSON.stringify(params)) as PakkiImageFrameParams;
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
				params: copy,
			});
			modalRef.current?.close();
			return;
		}
		settledRef.current = true;
		onOk?.(copy);
		modalRef.current?.close();
	}, [onOk, onPresetOk, params, preset?.id, preset?.name, presetEditMode]);

	const renderBandControls = (bandKey: 'labelTop' | 'labelBottom', title: string) => {
		const band = params[bandKey];
		const patchBand = (patch: Partial<PakkiImageFrameParams['labelTop']>) => {
			setParams((prev) => ({
				...prev,
				[bandKey]: { ...prev[bandKey], ...patch },
			}));
		};
		return h(PakkiFolder, { label: title, defaultOpen: band.enabled },
			h('div', { className: '_gaps_s' },
				h(PakkiSwitch, {
					checked: band.enabled,
					onChange: (enabled) => patchBand({ enabled }),
				}, pakkiI18n.ts.show),
				h(PakkiRange, {
					value: band.padding,
					min: 0.01,
					max: 0.5,
					step: 0.01,
					label: pakkiI18n.ts._imageFrameEditor.labelThickness,
					onChange: (padding) => patchBand({ padding }),
				}),
				h(PakkiRange, {
					value: band.scale,
					min: 0.5,
					max: 2.0,
					step: 0.01,
					label: pakkiI18n.ts._imageFrameEditor.labelScale,
					onChange: (scale) => patchBand({ scale }),
				}),
				h(PakkiSwitch, {
					checked: band.centered,
					onChange: (centered) => patchBand({ centered }),
				}, pakkiI18n.ts._imageFrameEditor.centered),
				h(PakkiInput, {
					value: band.textBig,
					label: pakkiI18n.ts._imageFrameEditor.captionMain,
					onChange: (next) => patchBand({ textBig: String(next ?? '') }),
				}),
				h(PakkiTextarea, {
					value: band.textSmall,
					label: pakkiI18n.ts._imageFrameEditor.captionSub,
					onChange: (next) => patchBand({ textSmall: next }),
				}),
				h(PakkiSwitch, {
					checked: band.withQrCode,
					onChange: (withQrCode) => patchBand({ withQrCode }),
				}, pakkiI18n.ts._imageFrameEditor.withQrCode),
			),
		);
	};

	return h(PakkiModalWindow, {
		ref: modalRef,
		width: 1000,
		height: 600,
		withOkButton: true,
		header: h('span', null, h('i', { className: 'ti ti-device-ipad-horizontal', style: { marginRight: '0.5em' } }), pakkiI18n.ts._imageFrameEditor.title),
		onClick: () => { void handleCancel(); },
		onClose: () => { void handleCancel(); },
		onEsc: () => { void handleCancel(); },
		onOk: () => { void handleSave(); },
		onClosed,
	},
	h('div', { className: styles.previewWithControlsGrid, 'data-pakki-image-frame-editor': 'true' },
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
								setCustomFile(files[0]);
								setSampleType('provided');
							}
						});
					},
				}, h('i', { className: 'ti ti-upload' })),
			),
		),
		h('div', { className: styles.previewControlsPane },
			h('div', { className: '_gaps' },
				h(PakkiRange, {
					value: params.borderThickness,
					min: 0,
					max: 0.2,
					step: 0.01,
					label: pakkiI18n.ts._imageFrameEditor.borderThickness,
					onChange: (borderThickness) => setParams((prev) => ({ ...prev, borderThickness })),
				}),
				h(PakkiInput, {
					value: rgbToHex(params.bgColor),
					type: 'color',
					label: pakkiI18n.ts._imageFrameEditor.backgroundColor,
					onChange: (next) => {
						const parsed = hexToRgb(String(next ?? ''));
						if (parsed) setParams((prev) => ({ ...prev, bgColor: parsed }));
					},
				}),
				h(PakkiInput, {
					value: rgbToHex(params.fgColor),
					type: 'color',
					label: pakkiI18n.ts._imageFrameEditor.textColor,
					onChange: (next) => {
						const parsed = hexToRgb(String(next ?? ''));
						if (parsed) setParams((prev) => ({ ...prev, fgColor: parsed }));
					},
				}),
				h(PakkiSelect, {
					items: [
						{ label: pakkiI18n.ts._imageFrameEditor.fontSansSerif, value: 'sans-serif' },
						{ label: pakkiI18n.ts._imageFrameEditor.fontSerif, value: 'serif' },
					],
					value: params.font,
					label: pakkiI18n.ts._imageFrameEditor.font,
					onChange: (font) => setParams((prev) => ({ ...prev, font: font === 'serif' ? 'serif' : 'sans-serif' })),
				}),
				renderBandControls('labelTop', pakkiI18n.ts._imageFrameEditor.header),
				renderBandControls('labelBottom', pakkiI18n.ts._imageFrameEditor.footer),
				h(PakkiInfo, null,
					h('div', null, `${pakkiI18n.ts._imageFrameEditor.availableVariables}:`),
					h('div', null, h('code', { className: '_selectableAtomic' }, '{filename}'), ' - ', pakkiI18n.ts._imageEditing._vars.filename),
					h('div', null, h('code', { className: '_selectableAtomic' }, '{caption}'), ' - ', pakkiI18n.ts._imageEditing._vars.caption),
					h('div', null, h('code', { className: '_selectableAtomic' }, '{year}/{0month}/{0day}'), ' ', pakkiI18n.ts._imageEditing._vars.year),
					h('div', null, h('code', { className: '_selectableAtomic' }, '{camera_model} / {camera_mm} / {camera_f} / {camera_s} / {camera_iso}')),
				),
			),
		),
	),
	);
}

export function pakkiOpenImageFrameEditor(options: Omit<PakkiImageFrameEditorDialogProps, 'onClosed'> = {}): Promise<{
	params?: PakkiImageFrameParams;
	preset?: PakkiImageFramePreset;
} | null> {
	return new Promise((resolve) => {
		let settled = false;
		mountPakkiOverlay((dispose) => h(PakkiImageFrameEditorDialog, {
			...options,
			onOk: (nextParams) => {
				if (!settled) {
					settled = true;
					options.onOk?.(nextParams);
					resolve({ params: nextParams });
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
