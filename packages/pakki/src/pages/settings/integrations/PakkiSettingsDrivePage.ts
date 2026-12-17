/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import {
	useOptionalPakkiSettingsBridge,
	usePakkiAccountDetails,
	usePakkiPref,
	usePakkiPrefMeta,
} from '../../../core/settings-context.js';
import { emitPakkiDriveEvent } from '../../../drive/PakkiDriveProvider.js';
import { selectDriveFolder } from '../../../drive/drive-launchers.js';
import { getDefaultPakkiDriveLaunchers } from '../../../drive/drive-types.js';
import { pakkiAlert, pakkiSuccess } from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { formatPakkiFileBytes } from '../../../ui/PakkiDisplayPrimitives.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiFormLink, PakkiFormSection, PakkiFormSplit, PakkiKeyValue, PakkiPreferenceContainer } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import styles from './pakki-settings-integrations.module.scss';
import type { PakkiSelectOption } from '../../../ui/PakkiSelect.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';

export type PakkiSettingsDrivePageProps = {
	onNavigate?: (path: string) => void;
};

type DriveInfo = {
	capacity: number;
	usage: number;
};

type DrivePresetRecord = {
	id: string;
	name: string;
	[key: string]: unknown;
};

function clonePreset(preset: DrivePresetRecord): DrivePresetRecord {
	try {
		return globalThis.structuredClone(preset);
	} catch {
		return JSON.parse(JSON.stringify(preset)) as DrivePresetRecord;
	}
}

function renderLineBreaks(raw: string): ReactNode {
	const parts = raw.split(/<br\s*\/?>/i);
	if (parts.length <= 1) return raw;
	return h(Fragment, null, parts.map((part, idx) => (
		idx === 0 ? part : [h('br', { key: `br-${idx}` }), part]
	)));
}

function getMeterColor(usage: number, capacity: number): string {
	if (capacity <= 0) return 'var(--MI_THEME-accent)';
	const ratio = Math.max(0, Math.min(1, usage / capacity));
	const hue = Math.round(180 - ratio * 180);
	return `hsl(${hue}, 70%, 45%)`;
}

function PresetPreviewCanvas({
	preset,
	renderPreview,
	testId,
}: {
	preset: DrivePresetRecord;
	renderPreview?: (canvas: HTMLCanvasElement, preset: Record<string, unknown>) => Promise<void>;
	testId: string;
}) {
	const canvasRef = useRef<HTMLCanvasElement | null>(null);

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas || !renderPreview) return undefined;
		let cancelled = false;
		void Promise.resolve(renderPreview(canvas, preset)).catch(() => {
			if (cancelled) return;
		});
		return () => {
			cancelled = true;
		};
	}, [preset, renderPreview]);

	return h('div', { className: styles.presetPreviewWrap },
		h('canvas', {
			ref: canvasRef,
			className: styles.presetPreviewCanvas,
			'data-testid': testId,
		}),
	);
}

function PresetItemCard({
	preset,
	kind,
	renderPreview,
	onEdit,
	onDelete,
}: {
	preset: DrivePresetRecord;
	kind: 'watermark' | 'frame';
	renderPreview?: (canvas: HTMLCanvasElement, preset: Record<string, unknown>) => Promise<void>;
	onEdit: (preset: DrivePresetRecord) => void;
	onDelete: (id: string) => void;
}) {
	const displayName = preset.name === '' ? `(${pakkiI18n.ts.noName})` : preset.name;
	return h(PakkiFolder, {
		defaultOpen: true,
		icon: h('i', { className: 'ti ti-pencil', 'aria-hidden': true }),
		label: `${pakkiI18n.ts.preset}: ${displayName}`,
		footer: h('div', { className: styles.presetFooterActions },
			h(PakkiButton, {
				dataTestId: `${kind}-edit-${preset.id}`,
				onClick: () => onEdit(preset),
			}, h('i', { className: 'ti ti-pencil', 'aria-hidden': true }), ' ', pakkiI18n.ts.edit),
			h(PakkiButton, {
				danger: true,
				iconOnly: true,
				className: styles.presetDeleteSpacer,
				ariaLabel: pakkiI18n.ts.delete,
				dataTestId: `${kind}-delete-${preset.id}`,
				onClick: () => onDelete(preset.id),
			}, h('i', { className: 'ti ti-trash', 'aria-hidden': true })),
		),
	},
	h(PresetPreviewCanvas, {
		preset,
		renderPreview,
		testId: `${kind}-canvas-${preset.id}`,
	}),
	);
}

export function PakkiSettingsDrivePage({ onNavigate }: PakkiSettingsDrivePageProps = {}) {
	const bridge = useOptionalPakkiBridge();
	const settingsBridge = useOptionalPakkiSettingsBridge();
	const account = usePakkiAccountDetails();

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.drive,
		icon: 'ti ti-cloud',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const [driveInfo, setDriveInfo] = useState<DriveInfo | null>(null);
	const [driveLoading, setDriveLoading] = useState(true);
	const [driveError, setDriveError] = useState(false);
	const [reloadSeq, setReloadSeq] = useState(0);

	const [uploadFolderId, setUploadFolderId] = usePakkiPref<string | null>('uploadFolder', null);
	const [uploadFolder, setUploadFolder] = useState<Misskey.entities.DriveFolder | null>(null);
	const [keepOriginalFilename, setKeepOriginalFilename] = usePakkiPref<boolean>('keepOriginalFilename', true);
	const [watermarkPresets, setWatermarkPresets] = usePakkiPref<DrivePresetRecord[]>('watermarkPresets', []);
	const [defaultWatermarkPresetId, setDefaultWatermarkPresetId] = usePakkiPref<string | null>('defaultWatermarkPresetId', null);
	const [imageFramePresets, setImageFramePresets] = usePakkiPref<DrivePresetRecord[]>('imageFramePresets', []);
	const [defaultImageCompressionLevel, setDefaultImageCompressionLevel] = usePakkiPref<0 | 1 | 2 | 3>('defaultImageCompressionLevel', 2);
	const [defaultVideoCompressionLevel, setDefaultVideoCompressionLevel] = usePakkiPref<0 | 1 | 2 | 3>('defaultVideoCompressionLevel', 2);

	const watermarkMeta = usePakkiPrefMeta('watermarkPresets');
	const imageFrameMeta = usePakkiPrefMeta('imageFramePresets');

	const [alwaysMarkNsfw, setAlwaysMarkNsfw] = useState<boolean>(account?.alwaysMarkNsfw ?? false);
	const [autoSensitive, setAutoSensitive] = useState<boolean>(account?.autoSensitive ?? false);

	useEffect(() => {
		if (!account) return;
		setAlwaysMarkNsfw(Boolean(account.alwaysMarkNsfw));
		setAutoSensitive(Boolean(account.autoSensitive));
	}, [account?.alwaysMarkNsfw, account?.autoSensitive]);

	useEffect(() => {
		let cancelled = false;
		setDriveLoading(true);
		setDriveError(false);

		void pakkiApi<DriveInfo>('drive').then((info) => {
			if (cancelled) return;
			setDriveInfo({
				capacity: Number(info?.capacity ?? 0),
				usage: Number(info?.usage ?? 0),
			});
			setDriveLoading(false);
		}).catch(() => {
			if (cancelled) return;
			setDriveError(true);
			setDriveLoading(false);
		});

		return () => {
			cancelled = true;
		};
	}, [reloadSeq]);

	useEffect(() => {
		if (!uploadFolderId) {
			setUploadFolder(null);
			return undefined;
		}
		let cancelled = false;
		void pakkiApi<Misskey.entities.DriveFolder>('drive/folders/show', {
			folderId: uploadFolderId,
		}).then((folder) => {
			if (!cancelled) {
				setUploadFolder(folder ?? null);
			}
		}).catch(() => {
			if (!cancelled) {
				setUploadFolder(null);
			}
		});
		return () => {
			cancelled = true;
		};
	}, [uploadFolderId]);

	const handleNavigate = useCallback((ev: ReactMouseEvent<HTMLElement>, path: string) => {
		if (onNavigate) {
			ev.preventDefault();
			onNavigate(path);
		} else if (bridge) {
			ev.preventDefault();
			bridge.actions.navigate(path);
		}
	}, [bridge, onNavigate]);

	const handleChooseUploadFolder = useCallback(async () => {
		const folderPicker = getDefaultPakkiDriveLaunchers()?.selectDriveFolder ?? selectDriveFolder;
		const res = await folderPicker(uploadFolderId ?? null);
		if (res.canceled) return;
		const chosen = res.folders[0] ?? null;
		const nextId = chosen ? chosen.id : null;
		setUploadFolderId(nextId);
		setUploadFolder(chosen);
		emitPakkiDriveEvent('uploadFolderChanged', nextId);
		void pakkiSuccess();
	}, [setUploadFolderId, uploadFolderId]);

	const updateAccountNsfw = useCallback(async (nextAlwaysMarkNsfw: boolean, nextAutoSensitive: boolean) => {
		const prevAlways = alwaysMarkNsfw;
		const prevAuto = autoSensitive;
		setAlwaysMarkNsfw(nextAlwaysMarkNsfw);
		setAutoSensitive(nextAutoSensitive);
		try {
			await pakkiApi('i/update', {
				alwaysMarkNsfw: nextAlwaysMarkNsfw,
				autoSensitive: nextAutoSensitive,
			});
			settingsBridge?.account.updateLocally({
				alwaysMarkNsfw: nextAlwaysMarkNsfw,
				autoSensitive: nextAutoSensitive,
			});
		} catch (err: unknown) {
			setAlwaysMarkNsfw(prevAlways);
			setAutoSensitive(prevAuto);
			void pakkiAlert({
				type: 'error',
				title: pakkiI18n.ts.error,
				text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
			});
		}
	}, [alwaysMarkNsfw, autoSensitive, settingsBridge]);

	const handleAddWatermark = useCallback(async () => {
		const created = await settingsBridge?.drivePresets.editWatermarkPreset();
		if (!created) return;
		const current = Array.isArray(watermarkPresets) ? watermarkPresets : [];
		setWatermarkPresets([...current, created as DrivePresetRecord]);
	}, [setWatermarkPresets, settingsBridge, watermarkPresets]);

	const handleEditWatermark = useCallback(async (preset: DrivePresetRecord) => {
		const updated = await settingsBridge?.drivePresets.editWatermarkPreset(clonePreset(preset));
		if (!updated) return;
		const current = Array.isArray(watermarkPresets) ? watermarkPresets : [];
		setWatermarkPresets(current.map((item) => (item.id === preset.id ? updated as DrivePresetRecord : item)));
	}, [setWatermarkPresets, settingsBridge, watermarkPresets]);

	const handleDeleteWatermark = useCallback((id: string) => {
		const current = Array.isArray(watermarkPresets) ? watermarkPresets : [];
		setWatermarkPresets(current.filter((item) => item.id !== id));
		if (defaultWatermarkPresetId === id) {
			setDefaultWatermarkPresetId(null);
		}
	}, [defaultWatermarkPresetId, setDefaultWatermarkPresetId, setWatermarkPresets, watermarkPresets]);

	const handleAddImageFrame = useCallback(async () => {
		const created = await settingsBridge?.drivePresets.editImageFramePreset();
		if (!created) return;
		const current = Array.isArray(imageFramePresets) ? imageFramePresets : [];
		setImageFramePresets([...current, created as DrivePresetRecord]);
	}, [imageFramePresets, setImageFramePresets, settingsBridge]);

	const handleEditImageFrame = useCallback(async (preset: DrivePresetRecord) => {
		const updated = await settingsBridge?.drivePresets.editImageFramePreset(clonePreset(preset));
		if (!updated) return;
		const current = Array.isArray(imageFramePresets) ? imageFramePresets : [];
		setImageFramePresets(current.map((item) => (item.id === preset.id ? updated as DrivePresetRecord : item)));
	}, [imageFramePresets, setImageFramePresets, settingsBridge]);

	const handleDeleteImageFrame = useCallback((id: string) => {
		const current = Array.isArray(imageFramePresets) ? imageFramePresets : [];
		setImageFramePresets(current.filter((item) => item.id !== id));
	}, [imageFramePresets, setImageFramePresets]);

	const compressionOptions = useMemo<PakkiSelectOption<0 | 1 | 2 | 3>[]>(() => [
		{ label: pakkiI18n.ts.none, value: 0 },
		{ label: `${pakkiI18n.ts.low} (${pakkiI18n.ts._compression._quality.high}; ${pakkiI18n.ts._compression._size.large})`, value: 1 },
		{ label: `${pakkiI18n.ts.medium} (${pakkiI18n.ts._compression._quality.medium}; ${pakkiI18n.ts._compression._size.medium})`, value: 2 },
		{ label: `${pakkiI18n.ts.high} (${pakkiI18n.ts._compression._quality.low}; ${pakkiI18n.ts._compression._size.small})`, value: 3 },
	], []);

	const safeWatermarks = Array.isArray(watermarkPresets) ? watermarkPresets : [];
	const safeFrames = Array.isArray(imageFramePresets) ? imageFramePresets : [];
	const watermarkOptions = useMemo<PakkiSelectOption<string | null>[]>(() => [
		{ label: pakkiI18n.ts.none, value: null },
		...safeWatermarks.map((p) => ({
			label: p.name || pakkiI18n.ts.noName,
			value: p.id,
		})),
	], [safeWatermarks]);

	const canWatermark = account ? Boolean(account.policies?.watermarkAvailable) : true;
	const capacity = driveInfo?.capacity ?? 0;
	const usage = driveInfo?.usage ?? 0;
	const usagePercent = capacity > 0 ? Math.min(100, (usage / capacity) * 100) : 0;

	return h('div', { className: styles.pageRoot, 'data-pakki-settings-page': 'drive' },
		h(PakkiFormSection, {
			first: true,
			label: pakkiI18n.ts.usageAmount,
		},
		driveError
			? h(PakkiResult, { type: 'error' },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					inline: true,
					onClick: () => setReloadSeq((n) => n + 1),
				}, pakkiI18n.ts.retry),
			)
			: h('div', { className: styles.sectionStack, 'aria-busy': driveLoading },
				driveLoading && h(PakkiLoading, { className: styles.storageLoading }),
				h('div', { className: styles.storageMeterBlock },
					h('div', { className: styles.storageHeader },
						h('span', { className: styles.storageLabel },
							`${formatPakkiFileBytes(usage, 1)} / ${formatPakkiFileBytes(capacity, 1)}`,
						),
						h('span', { className: styles.storagePercent, 'data-testid': 'drive-usage-percent' },
							`${usagePercent.toFixed(1)}%`,
						),
					),
					h('div', {
						className: styles.meterTrack,
						role: 'progressbar',
						'aria-valuemin': 0,
						'aria-valuemax': capacity,
						'aria-valuenow': usage,
						'aria-label': pakkiI18n.ts.usageAmount,
					},
					h('div', {
						className: styles.meterFill,
						style: {
							transform: `scaleX(${Math.max(0, Math.min(1, usagePercent / 100)).toFixed(4)})`,
							backgroundColor: getMeterColor(usage, capacity),
						},
					}),
					),
				),
				h(PakkiFormSplit, null,
					h(PakkiKeyValue, {
						keyLabel: pakkiI18n.ts.capacity,
						value: formatPakkiFileBytes(capacity, 1),
					}),
					h(PakkiKeyValue, {
						keyLabel: pakkiI18n.ts.inUse,
						value: formatPakkiFileBytes(usage, 1),
					}),
				),
			),
		),
		h(PakkiFormSection, {
			label: pakkiI18n.ts.general,
		},
		h('div', { className: styles.sectionStack },
			h(PakkiFormLink, {
				icon: h('i', { className: 'ti ti-folder', 'aria-hidden': true }),
				suffix: uploadFolder ? uploadFolder.name : '-',
				onClick: () => {
					void handleChooseUploadFolder();
				},
			}, pakkiI18n.ts.uploadFolder),
			h(PakkiFormLink, {
				to: '/settings/drive/cleaner',
				icon: h('i', { className: 'ti ti-trash', 'aria-hidden': true }),
				onClick: (ev) => handleNavigate(ev, '/settings/drive/cleaner'),
			}, pakkiI18n.ts.drivecleaner),
			h(PakkiPreferenceContainer, { prefKey: 'keepOriginalFilename' },
				h(PakkiSwitch, {
					checked: Boolean(keepOriginalFilename),
					label: pakkiI18n.ts.keepOriginalFilename,
					caption: pakkiI18n.ts.keepOriginalFilenameDescription,
					onChange: (next) => setKeepOriginalFilename(next),
				}),
			),
			h(PakkiSwitch, {
				checked: alwaysMarkNsfw,
				label: pakkiI18n.ts.alwaysMarkSensitive,
				onChange: (next) => {
					void updateAccountNsfw(next, autoSensitive);
				},
			}),
			h(PakkiSwitch, {
				checked: autoSensitive,
				label: pakkiI18n.ts.enableAutoSensitive,
				caption: pakkiI18n.ts.enableAutoSensitiveDescription,
				onChange: (next) => {
					void updateAccountNsfw(alwaysMarkNsfw, next);
				},
			}),
		),
		),
		h(PakkiFormSection, {
			label: pakkiI18n.ts.image,
		},
		h('div', { className: styles.sectionStack },
			canWatermark && h(PakkiFolder, {
				defaultOpen: true,
				icon: h('i', { className: 'ti ti-copyright', 'aria-hidden': true }),
				label: pakkiI18n.ts.watermark,
			},
			h('div', { className: styles.sectionStack },
				h('div', { className: styles.tightStack },
					safeWatermarks.map((preset) => h(PresetItemCard, {
						key: preset.id,
						preset,
						kind: 'watermark',
						renderPreview: settingsBridge?.drivePresets.renderWatermarkPreview,
						onEdit: (target) => {
							void handleEditWatermark(target);
						},
						onDelete: handleDeleteWatermark,
					})),
					h('div', { className: styles.addPresetButtonWrap },
						h(PakkiButton, {
							iconOnly: true,
							rounded: true,
							ariaLabel: pakkiI18n.ts.add,
							dataTestId: 'watermark-add-btn',
							onClick: () => {
								void handleAddWatermark();
							},
						}, h('i', { className: 'ti ti-plus', 'aria-hidden': true })),
					),
					h(PakkiSwitch, {
						checked: watermarkMeta.isSyncEnabled,
						label: [
							h('i', { key: 'icon', className: 'ti ti-cloud-cog', 'aria-hidden': true }),
							' ',
							pakkiI18n.ts.syncBetweenDevices,
						],
						onChange: (next) => {
							void settingsBridge?.prefs.setSyncEnabled('watermarkPresets', next);
						},
					}),
				),
				h('div', { className: styles.divider }),
				h(PakkiPreferenceContainer, { prefKey: 'defaultWatermarkPresetId' },
					h(PakkiSelect<string | null>, {
						items: watermarkOptions,
						value: defaultWatermarkPresetId ?? null,
						label: pakkiI18n.ts.defaultPreset,
						onChange: (next) => setDefaultWatermarkPresetId(next),
					}),
				),
			),
			),
			h(PakkiFolder, {
				defaultOpen: true,
				icon: h('i', { className: 'ti ti-device-ipad-horizontal', 'aria-hidden': true }),
				label: pakkiI18n.ts.frame,
			},
			h('div', { className: styles.tightStack },
				safeFrames.map((preset) => h(PresetItemCard, {
					key: preset.id,
					preset,
					kind: 'frame',
					renderPreview: settingsBridge?.drivePresets.renderImageFramePreview,
					onEdit: (target) => {
						void handleEditImageFrame(target);
					},
					onDelete: handleDeleteImageFrame,
				})),
				h('div', { className: styles.addPresetButtonWrap },
					h(PakkiButton, {
						iconOnly: true,
						rounded: true,
						ariaLabel: pakkiI18n.ts.add,
						dataTestId: 'frame-add-btn',
						onClick: () => {
							void handleAddImageFrame();
						},
					}, h('i', { className: 'ti ti-plus', 'aria-hidden': true })),
				),
				h(PakkiSwitch, {
					checked: imageFrameMeta.isSyncEnabled,
					label: [
						h('i', { key: 'icon', className: 'ti ti-cloud-cog', 'aria-hidden': true }),
						' ',
						pakkiI18n.ts.syncBetweenDevices,
					],
					onChange: (next) => {
						void settingsBridge?.prefs.setSyncEnabled('imageFramePresets', next);
					},
				}),
			),
			),
			h(PakkiPreferenceContainer, { prefKey: 'defaultImageCompressionLevel' },
				h(PakkiSelect<0 | 1 | 2 | 3>, {
					items: compressionOptions,
					value: defaultImageCompressionLevel ?? 2,
					label: pakkiI18n.ts.defaultCompressionLevel,
					caption: renderLineBreaks(pakkiI18n.ts.defaultCompressionLevel_description),
					onChange: (next) => setDefaultImageCompressionLevel(next),
				}),
			),
		),
		),
		h(PakkiFormSection, {
			label: pakkiI18n.ts.video,
		},
		h(PakkiPreferenceContainer, { prefKey: 'defaultVideoCompressionLevel' },
			h(PakkiSelect<0 | 1 | 2 | 3>, {
				items: compressionOptions,
				value: defaultVideoCompressionLevel ?? 2,
				label: pakkiI18n.ts.defaultCompressionLevel,
				caption: renderLineBreaks(pakkiI18n.ts.defaultCompressionLevel_description),
				onChange: (next) => setDefaultVideoCompressionLevel(next),
			}),
		),
		),
	);
}
