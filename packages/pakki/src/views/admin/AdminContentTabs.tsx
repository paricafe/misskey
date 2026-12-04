/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import s from './admin.module.scss';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { Button, Input, Modal, Select, Spinner, Switch, Tabs, Textarea } from '@/ui/index.js';

export { EmojisDecorationsTab } from './AdminEmojisTab.js';

type AnnouncementRow = {
	id: string;
	createdAt: string;
	title: string;
	text: string;
	imageUrl: string | null;
	icon: 'info' | 'warning' | 'error' | 'success';
	display: 'normal' | 'banner' | 'dialog';
	isActive: boolean;
};

type AdRow = {
	id: string;
	url: string;
	imageUrl: string;
	memo: string;
	place: string;
	priority: string;
	ratio: number;
	startsAt: string;
	expiresAt: string;
	dayOfWeek: number;
	isSensitive: boolean;
};

export function AnnouncementsAdsTab(): ReactElement {
	const [subTab, setSubTab] = useState<'announcements' | 'ads'>('announcements');
	const [announcements, setAnnouncements] = useState<AnnouncementRow[]>([]);
	const [ads, setAds] = useState<AdRow[]>([]);
	const [loading, setLoading] = useState(true);

	const [annModal, setAnnModal] = useState(false);
	const [editAnn, setEditAnn] = useState<AnnouncementRow | null>(null);
	const [annTitle, setAnnTitle] = useState('');
	const [annText, setAnnText] = useState('');
	const [annIcon, setAnnIcon] = useState<'info' | 'warning' | 'error' | 'success'>('info');
	const [annDisplay, setAnnDisplay] = useState<'normal' | 'banner' | 'dialog'>('normal');
	const [annActive, setAnnActive] = useState(true);

	const [adModal, setAdModal] = useState(false);
	const [editAd, setEditAd] = useState<AdRow | null>(null);
	const [adUrl, setAdUrl] = useState('');
	const [adImageUrl, setAdImageUrl] = useState('');
	const [adMemo, setAdMemo] = useState('');
	const [adPlace, setAdPlace] = useState('square');
	const [adRatio, setAdRatio] = useState('1');

	async function loadAll(): Promise<void> {
		setLoading(true);
		try {
			const [aRows, adRows] = await Promise.all([
				pakkiApi<AnnouncementRow[]>('admin/announcements/list', { limit: 50 }).catch(() => []),
				pakkiApi<AdRow[]>('admin/ad/list', { limit: 50 }).catch(() => []),
			]);
			setAnnouncements(aRows);
			setAds(adRows);
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => {
		void loadAll();
	}, []);

	async function saveAnnouncement(): Promise<void> {
		const imageUrl = editAnn ? (editAnn.imageUrl ?? null) : null;
		if (editAnn) {
			await pakkiApi('admin/announcements/update', {
				id: editAnn.id,
				title: annTitle,
				text: annText,
				imageUrl,
				icon: annIcon,
				display: annDisplay,
				isActive: annActive,
			});
		} else {
			await pakkiApi('admin/announcements/create', {
				title: annTitle,
				text: annText,
				imageUrl,
				icon: annIcon,
				display: annDisplay,
			});
		}
		setAnnModal(false);
		showToast(pk('公告已保存。', 'Announcement saved.', 'お知らせを保存しました。'), 'success');
		await loadAll();
	}

	async function saveAd(): Promise<void> {
		const now = Date.now();
		if (editAd) {
			await pakkiApi('admin/ad/update', {
				id: editAd.id,
				url: adUrl,
				imageUrl: adImageUrl,
				memo: adMemo,
				place: adPlace,
				ratio: Number.parseInt(adRatio, 10) || 1,
			});
		} else {
			await pakkiApi('admin/ad/create', {
				url: adUrl,
				imageUrl: adImageUrl,
				memo: adMemo,
				place: adPlace,
				priority: 'middle',
				ratio: Number.parseInt(adRatio, 10) || 1,
				startsAt: now,
				expiresAt: now + 30 * 86_400_000,
				dayOfWeek: 0,
				isSensitive: false,
			});
		}
		setAdModal(false);
		showToast(pk('广告已保存。', 'Ad saved.', '広告を保存しました。'), 'success');
		await loadAll();
	}

	const placementLabel = (place: string): string => {
		if (place === 'square') return pk('方形', 'Square', '正方形');
		if (place === 'horizontal') return i18n.ts.horizontal;
		if (place === 'horizontal-big') return pk('大横幅', 'Horizontal Big', '横長（大）');
		return place;
	};

	return (
		<div className={s.stack}>
			<Tabs<'announcements' | 'ads'>
				value={subTab}
				onChange={setSubTab}
				items={[
					{ key: 'announcements', label: `${i18n.ts.announcements} (${announcements.length})`, icon: 'bell' },
					{ key: 'ads', label: `${i18n.ts.ads} (${ads.length})`, icon: 'speakerphone' },
				]}
			/>

			{loading ? <Spinner /> : subTab === 'announcements' ? (
				<div className={s.stack}>
					<div>
						<Button
							variant="primary"
							pill
							icon="plus"
							onClick={() => {
								setEditAnn(null);
								setAnnTitle('');
								setAnnText('');
								setAnnIcon('info');
								setAnnDisplay('normal');
								setAnnActive(true);
								setAnnModal(true);
							}}
						>
							{pk('新建公告', 'New Announcement', 'お知らせを作成')}
						</Button>
					</div>
					{announcements.map((a) => (
						<div key={a.id} className={s.card}>
							<div className={s.row} style={{ justifyContent: 'space-between' }}>
								<strong>{a.title}</strong>
								<span className={s.badge}>{a.isActive ? i18n.ts.active : i18n.ts.archived}</span>
							</div>
							<div className={s.muted}>{a.text.slice(0, 140)}</div>
							<div className={s.row}>
								<Button
									size="sm"
									variant="tonal"
									pill
									onClick={() => {
										setEditAnn(a);
										setAnnTitle(a.title);
										setAnnText(a.text);
										setAnnIcon(a.icon);
										setAnnDisplay(a.display);
										setAnnActive(a.isActive);
										setAnnModal(true);
									}}
								>
									{i18n.ts.edit}
								</Button>
								<Button
									size="sm"
									variant="danger"
									pill
									onClick={() => {
										void confirmDialog(i18n.tsx.deleteAreYouSure({ x: a.title })).then((ok) => {
											if (!ok) return;
											return pakkiApi('admin/announcements/delete', { id: a.id }).then(() => loadAll());
										});
									}}
								>
									{i18n.ts.delete}
								</Button>
							</div>
						</div>
					))}
				</div>
			) : (
				<div className={s.stack}>
					<div>
						<Button
							variant="primary"
							pill
							icon="plus"
							onClick={() => {
								setEditAd(null);
								setAdUrl('');
								setAdImageUrl('');
								setAdMemo('');
								setAdPlace('square');
								setAdRatio('1');
								setAdModal(true);
							}}
						>
							{pk('新建广告', 'New Ad', '広告を作成')}
						</Button>
					</div>
					{ads.map((ad) => (
						<div key={ad.id} className={s.card}>
							<div className={s.row} style={{ justifyContent: 'space-between' }}>
								<strong>{ad.memo || ad.url}</strong>
								<span className={s.badge}>{placementLabel(ad.place)} · x{ad.ratio}</span>
							</div>
							<div className={s.row}>
								<Button
									size="sm"
									variant="tonal"
									pill
									onClick={() => {
										setEditAd(ad);
										setAdUrl(ad.url);
										setAdImageUrl(ad.imageUrl);
										setAdMemo(ad.memo);
										setAdPlace(ad.place);
										setAdRatio(String(ad.ratio));
										setAdModal(true);
									}}
								>
									{i18n.ts.edit}
								</Button>
								<Button
									size="sm"
									variant="danger"
									pill
									onClick={() => {
										void confirmDialog(pk('确定要删除这条广告吗？', 'Delete ad?', 'この広告を削除しますか？')).then((ok) => {
											if (!ok) return;
											return pakkiApi('admin/ad/delete', { id: ad.id }).then(() => loadAll());
										});
									}}
								>
									{i18n.ts.delete}
								</Button>
							</div>
						</div>
					))}
				</div>
			)}

			<Modal
				open={annModal}
				onClose={() => setAnnModal(false)}
				title={editAnn ? pk('编辑公告', 'Edit Announcement', 'お知らせを編集') : pk('新建公告', 'New Announcement', 'お知らせを作成')}
				icon="bell"
			>
				<div className={s.stack}>
					<Input label={i18n.ts.title} value={annTitle} onChange={setAnnTitle} />
					<Textarea label={pk('正文（MFM）', 'Body (MFM)', '本文（MFM）')} value={annText} onChange={setAnnText} />
					<Select<'info' | 'warning' | 'error' | 'success'>
						label={pk('图标', 'Icon', 'アイコン')}
						value={annIcon}
						onChange={setAnnIcon}
						options={[
							{ value: 'info', label: pk('信息', 'Info', '情報') },
							{ value: 'warning', label: pk('警告', 'Warning', '警告') },
							{ value: 'error', label: i18n.ts.error },
							{ value: 'success', label: pk('成功', 'Success', '成功') },
						]}
					/>
					<Select<'normal' | 'banner' | 'dialog'>
						label={i18n.ts.display}
						value={annDisplay}
						onChange={setAnnDisplay}
						options={[
							{ value: 'normal', label: i18n.ts.normal },
							{ value: 'banner', label: i18n.ts.banner },
							{ value: 'dialog', label: i18n.ts.dialog },
						]}
					/>
					{editAnn ? <Switch checked={annActive} onChange={setAnnActive} label={i18n.ts.active} /> : null}
					<Button variant="primary" pill icon="check" onClick={() => { void saveAnnouncement(); }}>{i18n.ts.save}</Button>
				</div>
			</Modal>

			<Modal
				open={adModal}
				onClose={() => setAdModal(false)}
				title={editAd ? pk('编辑广告', 'Edit Ad', '広告を編集') : pk('新建广告', 'Create Ad', '広告を作成')}
				icon="speakerphone"
			>
				<div className={s.stack}>
					<Input label={pk('跳转链接', 'Target URL', 'リンク先 URL')} value={adUrl} onChange={setAdUrl} />
					<Input label={i18n.ts.imageUrl} value={adImageUrl} onChange={setAdImageUrl} />
					<Input label={i18n.ts.memo} value={adMemo} onChange={setAdMemo} />
					<Select<string>
						label={pk('展示位置', 'Placement', '表示場所')}
						value={adPlace}
						onChange={setAdPlace}
						options={[
							{ value: 'square', label: pk('方形', 'Square', '正方形') },
							{ value: 'horizontal', label: i18n.ts.horizontal },
							{ value: 'horizontal-big', label: pk('大横幅', 'Horizontal Big', '横長（大）') },
						]}
					/>
					<Input label={i18n.ts.ratio} value={adRatio} onChange={setAdRatio} />
					<Button variant="primary" pill icon="check" onClick={() => { void saveAd(); }}>{i18n.ts.save}</Button>
				</div>
			</Modal>
		</div>
	);
}
