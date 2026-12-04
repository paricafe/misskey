/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useMemo, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { patchAccount, useSession } from '@/core/session.js';
import { Button, Icon, SectionCard, Slider, Switch } from '@/ui/index.js';
import { Avatar } from '@/note/Primitives.js';
import { CenterLoading, InfoBanner, normalizeApiError } from '@/views/settings/helpers.js';
import styles from '@/views/settings/settings.module.scss';
import widgetStyles from '@/views/settings/settings-widgets.module.scss';

type DecorationCatalogItem = {
	id: string;
	name: string;
	description: string;
	url: string;
	roleIdsThatCanBeUsedThisDecoration: string[];
	category?: string | null;
};

type EquippedDecoration = {
	id: string;
	angle?: number;
	flipH?: boolean;
	offsetX?: number;
	offsetY?: number;
	url?: string;
};

export const AvatarDecorationSection = memo(() => {
	const { account: me } = useSession();
	const [catalog, setCatalog] = useState<DecorationCatalogItem[]>([]);
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const [equipped, setEquipped] = useState<EquippedDecoration[]>([]);
	const [selectedIdx, setSelectedIdx] = useState(0);

	useEffect(() => {
		if (me) {
			setEquipped((me.avatarDecorations ?? []).map((d) => ({ ...d })));
		}
	}, [me?.id]);

	useEffect(() => {
		let alive = true;
		setLoading(true);
		void pakkiApi<DecorationCatalogItem[]>('get-avatar-decorations')
			.then((res) => { if (alive && Array.isArray(res)) setCatalog(res); })
			.catch((err) => { if (alive) showToast(normalizeApiError(err), 'error'); })
			.finally(() => { if (alive) setLoading(false); });
		return () => { alive = false; };
	}, []);

	const myRoleIds = useMemo(() => new Set((me?.roles ?? []).map((r) => r.id)), [me?.roles]);
	const limit = me?.policies?.avatarDecorationLimit ?? 1;

	if (!me) return null;
	if (loading) return <CenterLoading />;

	const canUseDecoration = (item: DecorationCatalogItem) => {
		if (!item.roleIdsThatCanBeUsedThisDecoration || item.roleIdsThatCanBeUsedThisDecoration.length === 0) {
			return true;
		}
		return item.roleIdsThatCanBeUsedThisDecoration.some((id) => myRoleIds.has(id));
	};

	const saveDecorations = async (next: EquippedDecoration[]) => {
		setSaving(true);
		try {
			const payload = next.map((d) => ({
				id: d.id,
				angle: d.angle ?? 0,
				flipH: Boolean(d.flipH),
				offsetX: d.offsetX ?? 0,
				offsetY: d.offsetY ?? 0,
			}));
			const updated = await pakkiApi<Misskey.entities.MeDetailed>('i/update', {
				avatarDecorations: payload,
			});
			patchAccount(updated);
			setEquipped((updated.avatarDecorations ?? []).map((d) => ({ ...d })));
			showToast(tr(i18n.ts.saved, 'Saved'), 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setSaving(false);
		}
	};

	const equipDecoration = (item: DecorationCatalogItem) => {
		if (!canUseDecoration(item)) {
			showToast(pk('需要本服务器中符合条件的角色才能使用', 'Requires an eligible role on this server', 'このサーバーの対応ロールが必要です'), 'info');
			return;
		}
		if (equipped.length >= limit) {
			showToast(pk(`已达到上限 (${limit})`, `Limit reached (${limit})`, `上限に達しました (${limit})`), 'info');
			return;
		}
		const next = [...equipped, { id: item.id, url: item.url, angle: 0, flipH: false, offsetX: 0, offsetY: 0 }];
		setEquipped(next);
		setSelectedIdx(next.length - 1);
		void saveDecorations(next);
	};

	const activeItem = equipped[selectedIdx] ?? null;
	const activeCatalog = activeItem ? catalog.find((c) => c.id === activeItem.id) : undefined;

	return (
		<div className={styles.stack}>
			<InfoBanner icon="sparkles">
				{pk(`已使用槽位：${equipped.length} / ${limit}`, `Slots used: ${equipped.length} / ${limit}`, `使用中の枠: ${equipped.length} / ${limit}`)}
			</InfoBanner>

			{equipped.length > 0 && (
				<SectionCard
					title={pk('已装备挂件', 'Equipped Decorations', '装着中のデコレーション')}
					icon="check"
					actions={(
						<Button size="sm" variant="danger" disabled={saving} onClick={() => void saveDecorations([])}>
							{tr(i18n.ts.clear, 'Clear All')}
						</Button>
					)}
				>
					<div className={styles.stack}>
						<div className={widgetStyles.decorGrid}>
							{equipped.map((dec, idx) => {
								const meta = catalog.find((c) => c.id === dec.id);
								const transform = `rotate(${(dec.angle ?? 0) * 360}deg) scaleX(${dec.flipH ? -1 : 1}) translate(${(dec.offsetX ?? 0) * 100}%, ${(dec.offsetY ?? 0) * 100}%)`;
								return (
									<button
										key={`${dec.id}-${idx}`}
										type="button"
										className={`${widgetStyles.decorCard} ${idx === selectedIdx ? widgetStyles.decorCardActive : ''}`}
										onClick={() => setSelectedIdx(idx)}
									>
										<div className={widgetStyles.decorPreview}>
											<Avatar user={me} className={widgetStyles.decorAvatar} />
											{(meta?.url || dec.url) && (
												<img
													src={meta?.url ?? dec.url}
													alt={meta?.name ?? dec.id}
													className={widgetStyles.decorOverlay}
													style={{ transform }}
												/>
											)}
										</div>
										<span className={widgetStyles.decorName}>{meta?.name ?? dec.id}</span>
									</button>
								);
							})}
						</div>

						{activeItem && (
							<div className={styles.listCard}>
								<div className={styles.rowBetween}>
									<strong>{activeCatalog?.name ?? activeItem.id}</strong>
									<Button
										size="sm"
										variant="danger"
										icon="trash"
										disabled={saving}
										onClick={() => {
											const next = equipped.filter((_, i) => i !== selectedIdx);
											setSelectedIdx(Math.max(0, selectedIdx - 1));
											void saveDecorations(next);
										}}
									>
										{tr(i18n.ts.remove, 'Remove')}
									</Button>
								</div>
								<Slider
									label={i18n.ts.angle}
									min={-0.5}
									max={0.5}
									step={0.05}
									value={activeItem.angle ?? 0}
									formatValue={(v) => `${Math.round(v * 360)}°`}
									onChange={(nextAngle) => setEquipped((prev) => prev.map((it, i) => (i === selectedIdx ? { ...it, angle: nextAngle } : it)))}
								/>
								<Slider
									label={pk('水平偏移 (X)', 'Offset X', '横オフセット (X)')}
									min={-0.25}
									max={0.25}
									step={0.01}
									value={activeItem.offsetX ?? 0}
									formatValue={(v) => `${Math.round(v * 100)}%`}
									onChange={(nextX) => setEquipped((prev) => prev.map((it, i) => (i === selectedIdx ? { ...it, offsetX: nextX } : it)))}
								/>
								<Slider
									label={pk('垂直偏移 (Y)', 'Offset Y', '縦オフセット (Y)')}
									min={-0.25}
									max={0.25}
									step={0.01}
									value={activeItem.offsetY ?? 0}
									formatValue={(v) => `${Math.round(v * 100)}%`}
									onChange={(nextY) => setEquipped((prev) => prev.map((it, i) => (i === selectedIdx ? { ...it, offsetY: nextY } : it)))}
								/>
								<Switch
									label={i18n.ts.flip}
									checked={Boolean(activeItem.flipH)}
									onChange={(nextFlip) => setEquipped((prev) => prev.map((it, i) => (i === selectedIdx ? { ...it, flipH: nextFlip } : it)))}
								/>
								<div className={styles.row}>
									<Button variant="primary" icon="check" loading={saving} onClick={() => void saveDecorations(equipped)}>
										{tr(i18n.ts.save, 'Apply Transform')}
									</Button>
								</div>
							</div>
						)}
					</div>
				</SectionCard>
			)}

			<SectionCard title={tr(i18n.ts.avatarDecorations, 'Available Decorations')} icon="sparkles">
				{catalog.length === 0 ? (
					<span className={styles.mutedText}>
						{pk('此服务器暂无可用头像挂件。', 'No avatar decorations available on this server.', 'このサーバーで利用できるアイコンデコレーションはありません。')}
					</span>
				) : (
					<div className={widgetStyles.decorGrid}>
						{catalog.map((item) => {
							const allowed = canUseDecoration(item);
							return (
								<button
									key={item.id}
									type="button"
									className={widgetStyles.decorCard}
									disabled={!allowed || saving}
									title={item.description}
									onClick={() => equipDecoration(item)}
								>
									{!allowed && <Icon name="lock" size={14} className={widgetStyles.decorLock} />}
									<div className={widgetStyles.decorPreview}>
										<Avatar user={me} className={widgetStyles.decorAvatar} />
										<img src={item.url} alt={item.name} className={widgetStyles.decorOverlay} />
									</div>
									<span className={widgetStyles.decorName}>{item.name}</span>
								</button>
							);
						})}
					</div>
				)}
			</SectionCard>
		</div>
	);
});
