/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import s from './admin.module.scss';
import { pakkiApi } from '@/core/api.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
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
		showToast('Announcement saved.', 'success');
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
		showToast('Ad saved.', 'success');
		await loadAll();
	}

	return (
		<div className={s.stack}>
			<Tabs<'announcements' | 'ads'>
				value={subTab}
				onChange={setSubTab}
				items={[
					{ key: 'announcements', label: `Announcements (${announcements.length})`, icon: 'bell' },
					{ key: 'ads', label: `Ads (${ads.length})`, icon: 'speakerphone' },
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
							New Announcement
						</Button>
					</div>
					{announcements.map((a) => (
						<div key={a.id} className={s.card}>
							<div className={s.row} style={{ justifyContent: 'space-between' }}>
								<strong>{a.title}</strong>
								<span className={s.badge}>{a.isActive ? 'Active' : 'Archived'}</span>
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
									Edit
								</Button>
								<Button
									size="sm"
									variant="danger"
									pill
									onClick={() => {
										void confirmDialog(`Delete "${a.title}"?`).then((ok) => {
											if (!ok) return;
											return pakkiApi('admin/announcements/delete', { id: a.id }).then(() => loadAll());
										});
									}}
								>
									Delete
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
							New Ad
						</Button>
					</div>
					{ads.map((ad) => (
						<div key={ad.id} className={s.card}>
							<div className={s.row} style={{ justifyContent: 'space-between' }}>
								<strong>{ad.memo || ad.url}</strong>
								<span className={s.badge}>{ad.place} · x{ad.ratio}</span>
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
									Edit
								</Button>
								<Button
									size="sm"
									variant="danger"
									pill
									onClick={() => {
										void confirmDialog('Delete ad?').then((ok) => {
											if (!ok) return;
											return pakkiApi('admin/ad/delete', { id: ad.id }).then(() => loadAll());
										});
									}}
								>
									Delete
								</Button>
							</div>
						</div>
					))}
				</div>
			)}

			<Modal open={annModal} onClose={() => setAnnModal(false)} title={editAnn ? 'Edit Announcement' : 'New Announcement'} icon="bell">
				<div className={s.stack}>
					<Input label="Title" value={annTitle} onChange={setAnnTitle} />
					<Textarea label="Body (MFM)" value={annText} onChange={setAnnText} />
					<Select<'info' | 'warning' | 'error' | 'success'>
						label="Icon"
						value={annIcon}
						onChange={setAnnIcon}
						options={[
							{ value: 'info', label: 'Info' },
							{ value: 'warning', label: 'Warning' },
							{ value: 'error', label: 'Error' },
							{ value: 'success', label: 'Success' },
						]}
					/>
					<Select<'normal' | 'banner' | 'dialog'>
						label="Display"
						value={annDisplay}
						onChange={setAnnDisplay}
						options={[
							{ value: 'normal', label: 'Normal' },
							{ value: 'banner', label: 'Banner' },
							{ value: 'dialog', label: 'Dialog' },
						]}
					/>
					{editAnn ? <Switch checked={annActive} onChange={setAnnActive} label="Active" /> : null}
					<Button variant="primary" pill icon="check" onClick={() => { void saveAnnouncement(); }}>Save</Button>
				</div>
			</Modal>

			<Modal open={adModal} onClose={() => setAdModal(false)} title={editAd ? 'Edit Ad' : 'Create Ad'} icon="speakerphone">
				<div className={s.stack}>
					<Input label="Target URL" value={adUrl} onChange={setAdUrl} />
					<Input label="Image URL" value={adImageUrl} onChange={setAdImageUrl} />
					<Input label="Memo" value={adMemo} onChange={setAdMemo} />
					<Select<string>
						label="Placement"
						value={adPlace}
						onChange={setAdPlace}
						options={[
							{ value: 'square', label: 'Square' },
							{ value: 'horizontal', label: 'Horizontal' },
							{ value: 'horizontal-big', label: 'Horizontal Big' },
						]}
					/>
					<Input label="Weight Ratio" value={adRatio} onChange={setAdRatio} />
					<Button variant="primary" pill icon="check" onClick={() => { void saveAd(); }}>Save</Button>
				</div>
			</Modal>
		</div>
	);
}
