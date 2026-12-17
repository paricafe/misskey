/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import {
	pakkiAlert,
	pakkiApiWithDialog,
	pakkiConfirm,
} from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiFormSplit } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiRadios } from '../../../ui/PakkiRadios.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../../../ui/PakkiTextarea.js';
import { PakkiAdPreviewCard } from '../../shared/PakkiAdPreview.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { formatDateTimeLocalInput, genAdminLocalId, toEpochMsFromLocalInput } from '../shared/admin-format.js';
import styles from './pakki-admin-content.module.scss';
import type { PakkiPageHeaderAction } from '../../../ui/PakkiPageHeader.js';
import type * as Misskey from 'misskey-js';

type AdPlace = 'square' | 'horizontal' | 'horizontal-big';

type EditableAd = Omit<Misskey.entities.Ad, 'place'> & {
	localKey: string;
	place: AdPlace;
};

type AdFilterType = 'all' | 'publishing' | 'expired';

function filterTypeToPublishing(filterType: AdFilterType): boolean | null {
	if (filterType === 'publishing') return true;
	if (filterType === 'expired') return false;
	return null;
}

function toEditableAd(raw: Misskey.entities.Ad): EditableAd {
	const place: AdPlace = raw.place === 'horizontal' || raw.place === 'horizontal-big'
		? raw.place
		: 'square';
	return {
		...raw,
		localKey: raw.id,
		place,
		startsAt: formatDateTimeLocalInput(raw.startsAt),
		expiresAt: formatDateTimeLocalInput(raw.expiresAt),
	};
}

export function PakkiAdminAdsPage() {
	const [filterType, setFilterType] = useState<AdFilterType>('all');
	const [ads, setAds] = useState<EditableAd[]>([]);
	const [loading, setLoading] = useState(true);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.ads,
		icon: 'ti ti-ad',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const filterItems = useMemo(() => [
		{ label: pakkiI18n.ts.all, value: 'all' },
		{ label: pakkiI18n.ts.publishing, value: 'publishing' },
		{ label: pakkiI18n.ts.expired, value: 'expired' },
	], []);

	const placeOptions = useMemo(() => [
		{ value: 'square' },
		{ value: 'horizontal' },
		{ value: 'horizontal-big' },
	], []);

	const daysOfWeek = useMemo(() => [
		pakkiI18n.ts._weekday.sunday,
		pakkiI18n.ts._weekday.monday,
		pakkiI18n.ts._weekday.tuesday,
		pakkiI18n.ts._weekday.wednesday,
		pakkiI18n.ts._weekday.thursday,
		pakkiI18n.ts._weekday.friday,
		pakkiI18n.ts._weekday.saturday,
	], []);

	const refresh = useCallback(async (targetFilter: AdFilterType = filterType) => {
		setLoading(true);
		try {
			const res = await pakkiApi<Misskey.entities.Ad[]>('admin/ad/list', {
				publishing: filterTypeToPublishing(targetFilter),
			});
			setAds((Array.isArray(res) ? res : []).map(toEditableAd));
		} catch {
			setAds([]);
		} finally {
			setLoading(false);
		}
	}, [filterType]);

	useEffect(() => {
		void refresh(filterType);
	}, [filterType, refresh]);

	const patchAd = (localKey: string, patch: Partial<EditableAd>) => {
		setAds((prev) => prev.map((ad) => (
			ad.localKey === localKey ? { ...ad, ...patch } : ad
		)));
	};

	const toggleDayOfWeek = (localKey: string, index: number) => {
		setAds((prev) => prev.map((ad) => (
			ad.localKey === localKey ? { ...ad, dayOfWeek: ad.dayOfWeek ^ (1 << index) } : ad
		)));
	};

	const handleAdd = useCallback(() => {
		const nowFormatted = formatDateTimeLocalInput(new Date());
		setAds((prev) => [
			{
				localKey: genAdminLocalId(),
				id: '',
				memo: '',
				place: 'square',
				priority: 'middle',
				ratio: 1,
				url: '',
				imageUrl: '',
				expiresAt: nowFormatted,
				startsAt: nowFormatted,
				dayOfWeek: 0,
				isSensitive: false,
			},
			...prev,
		]);
	}, []);

	const handleRemove = async (ad: EditableAd) => {
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.tsx.removeAreYouSure({ x: ad.url }),
		});
		if (canceled) return;
		setAds((prev) => prev.filter((item) => item.localKey !== ad.localKey));
		if (ad.id === '') return;
		try {
			await pakkiApiWithDialog('admin/ad/delete', { id: ad.id });
			await refresh(filterType);
		} catch {
		}
	};

	const handleSave = async (ad: EditableAd) => {
		const startsAtMs = toEpochMsFromLocalInput(ad.startsAt) ?? Date.now();
		const expiresAtMs = toEpochMsFromLocalInput(ad.expiresAt) ?? Date.now();
		try {
			if (ad.id === '') {
				await pakkiApi('admin/ad/create', {
					memo: ad.memo,
					place: ad.place,
					priority: ad.priority,
					ratio: ad.ratio,
					url: ad.url,
					imageUrl: ad.imageUrl,
					dayOfWeek: ad.dayOfWeek,
					isSensitive: ad.isSensitive,
					startsAt: startsAtMs,
					expiresAt: expiresAtMs,
				});
				await pakkiAlert({ type: 'success', text: pakkiI18n.ts.saved });
				await refresh(filterType);
			} else {
				await pakkiApi('admin/ad/update', {
					id: ad.id,
					memo: ad.memo,
					place: ad.place,
					priority: ad.priority,
					ratio: ad.ratio,
					url: ad.url,
					imageUrl: ad.imageUrl,
					dayOfWeek: ad.dayOfWeek,
					isSensitive: ad.isSensitive,
					startsAt: startsAtMs,
					expiresAt: expiresAtMs,
				});
				await pakkiAlert({ type: 'success', text: pakkiI18n.ts.saved });
			}
		} catch (err) {
			await pakkiAlert({
				type: 'error',
				text: err instanceof Error ? err.message : String(err),
			});
		}
	};

	const handleMore = async () => {
		const saved = ads.filter((ad) => ad.id !== '');
		const lastId = saved.at(-1)?.id;
		if (!lastId) return;
		try {
			const res = await pakkiApi<Misskey.entities.Ad[]>('admin/ad/list', {
				untilId: lastId,
				publishing: filterTypeToPublishing(filterType),
			});
			const rows = (Array.isArray(res) ? res : []).map(toEditableAd);
			setAds((prev) => [...prev, ...rows]);
		} catch {
		}
	};

	const headerActions = useMemo<readonly PakkiPageHeaderAction[]>(() => [{
		icon: 'ti ti-plus',
		text: pakkiI18n.ts.add,
		handler: handleAdd,
	}], [handleAdd]);

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: [],
		actions: headerActions,
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '900px' },
		'data-pakki-admin-ads': 'true',
	},
	h('div', { className: '_gaps' },
		h(PakkiSelect, {
			value: filterType,
			items: filterItems,
			label: pakkiI18n.ts.state,
			onChange: (next) => setFilterType(
				next === 'publishing' || next === 'expired' ? next : 'all',
			),
		}),
		loading
			? h(PakkiLoading)
			: h('div', { className: '_gaps' },
				ads.map((ad) => h('div', {
					key: ad.localKey,
					className: cx('_panel _gaps_m', styles.adCard),
					'data-pakki-admin-ad-card': ad.id || 'new',
				},
				ad.url !== '' && h(PakkiAdPreviewCard, { ad, previewOnly: true }),
				h(PakkiInput, {
					type: 'url',
					value: ad.url,
					label: 'URL',
					onChange: (v) => patchAd(ad.localKey, { url: String(v ?? '') }),
				}),
				h(PakkiInput, {
					type: 'url',
					value: ad.imageUrl,
					label: pakkiI18n.ts.imageUrl,
					onChange: (v) => patchAd(ad.localKey, { imageUrl: String(v ?? '') }),
				}),
				h(PakkiRadios, {
					value: ad.place,
					options: placeOptions,
					label: pakkiI18n.ts._pakki.adminForm,
					onChange: (v) => patchAd(ad.localKey, { place: v as AdPlace }),
				}),
				h(PakkiFormSplit, null,
					h(PakkiInput, {
						type: 'number',
						value: ad.ratio,
						label: pakkiI18n.ts.ratio,
						onChange: (v) => {
							const parsed = Number(v);
							patchAd(ad.localKey, { ratio: Number.isFinite(parsed) ? parsed : 1 });
						},
					}),
					h(PakkiInput, {
						type: 'datetime-local',
						value: ad.startsAt,
						label: pakkiI18n.ts.startingperiod,
						onChange: (v) => patchAd(ad.localKey, { startsAt: String(v ?? '') }),
					}),
					h(PakkiInput, {
						type: 'datetime-local',
						value: ad.expiresAt,
						label: pakkiI18n.ts.expiration,
						onChange: (v) => patchAd(ad.localKey, { expiresAt: String(v ?? '') }),
					}),
				),
				h(PakkiSwitch, {
					checked: ad.isSensitive,
					label: pakkiI18n.ts.sensitive,
					onChange: (next) => patchAd(ad.localKey, { isSensitive: next }),
				}),
				h(PakkiFolder, { label: pakkiI18n.ts.advancedSettings },
					h('div', null,
						h('div', null, pakkiI18n.ts._ad.timezoneinfo),
						h('div', { className: styles.adWeekdays },
							daysOfWeek.map((day, idx) => h('label', {
								key: idx,
								className: styles.adWeekdayLabel,
							},
							h('input', {
								type: 'checkbox',
								checked: (ad.dayOfWeek & (1 << idx)) !== 0,
								'data-pakki-ad-weekday': String(idx),
								onChange: () => toggleDayOfWeek(ad.localKey, idx),
							}),
							h('span', null, day),
							)),
						),
					),
				),
				h(PakkiTextarea, {
					value: ad.memo,
					label: pakkiI18n.ts.memo,
					onChange: (v) => patchAd(ad.localKey, { memo: String(v ?? '') }),
				}),
				h('div', { className: styles.buttonRow },
					h(PakkiButton, {
						inline: true,
						primary: true,
						dataTestId: `ad-save-${ad.id || 'new'}`,
						onClick: () => {
							void handleSave(ad);
						},
					}, h('i', { className: 'ti ti-device-floppy', 'aria-hidden': true }), ' ', pakkiI18n.ts.save),
					h(PakkiButton, {
						inline: true,
						danger: true,
						dataTestId: `ad-remove-${ad.id || 'new'}`,
						onClick: () => {
							void handleRemove(ad);
						},
					}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' ', pakkiI18n.ts.remove),
				),
				)),
				h(PakkiButton, {
					onClick: () => {
						void handleMore();
					},
				}, h('i', { className: 'ti ti-reload', 'aria-hidden': true }), pakkiI18n.ts.more),
			),
	),
	),
	);
}
