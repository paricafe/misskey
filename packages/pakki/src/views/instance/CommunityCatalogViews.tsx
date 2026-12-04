/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo, useState, type ReactElement } from 'react';
import s from './instance.module.scss';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { confirmDialog, openDrivePicker, showToast } from '@/core/overlay.js';
import { updateDocumentTitle } from '@/core/router.js';
import { patchAccount, useSession } from '@/core/session.js';
import { Avatar } from '@/note/Primitives.js';
import { Button, Icon, Input, Modal, Select, Spinner, Switch } from '@/ui/index.js';
import { PageWithHeader } from '@/views/PageWithHeader.js';

const ACHIEVEMENT_NAMES = [
	'notes1', 'notes10', 'notes100', 'notes500', 'notes1000', 'notes5000', 'notes10000',
	'notes20000', 'notes30000', 'notes40000', 'notes50000', 'notes60000', 'notes70000',
	'notes80000', 'notes90000', 'notes100000', 'login3', 'login7', 'login15', 'login30',
	'login60', 'login100', 'login200', 'login300', 'login400', 'login500', 'login600',
	'login700', 'login800', 'login900', 'login1000', 'passedSinceAccountCreated1',
	'passedSinceAccountCreated2', 'passedSinceAccountCreated3', 'loggedInOnBirthday',
	'loggedInOnNewYearsDay', 'noteClipped1', 'noteFavorited1', 'myNoteFavorited1',
	'profileFilled', 'markedAsCat', 'following1', 'following10', 'following50',
	'following100', 'following300', 'followers1', 'followers10', 'followers50',
	'followers100', 'followers300', 'followers500', 'followers1000', 'collectAchievements30',
	'viewAchievements30min', 'iLoveMisskey', 'foundTreasure', 'client30min', 'client60min',
	'noteDeletedWithin1min', 'postedAtLateNight', 'postedAt0min0sec', 'selfQuote',
	'htl20npm', 'viewInstanceChart', 'outputFound', 'clearForm', 'reactWithoutRead',
	'clickedClickHere', 'justPlainLucky', 'setNameToSyuilo', 'cookieClicked', 'brainDiver',
	'smashThermometer', 'tutorialCompleted', 'bubbleGameExplodingHead', 'bubbleGameDoubleExplodingHead',
] as const;

type AchievementEntry = {
	name: string;
	unlockedAt: number;
};

type EmojiItem = {
	id: string;
	name: string;
	url: string;
	category: string | null;
	aliases: string[];
	license?: string | null;
	isSensitive?: boolean;
	localOnly?: boolean;
};

type DecorationItem = {
	id: string;
	name: string;
	description: string;
	url: string;
	category: string | null;
};

export function AchievementsView({ userId }: { userId?: string }): ReactElement {
	const { account } = useSession();
	const targetId = userId ?? account?.id ?? '';
	const [earned, setEarned] = useState<AchievementEntry[]>([]);
	const [filter, setFilter] = useState<'all' | 'earned' | 'locked'>('all');
	const [search, setSearch] = useState('');
	const [loading, setLoading] = useState(Boolean(targetId));

	useEffect(() => {
		updateDocumentTitle('Achievements');
		if (!targetId) {
			setLoading(false);
			return;
		}
		let cancelled = false;
		setLoading(true);
		pakkiApi<AchievementEntry[]>('users/achievements', { userId: targetId }, null)
			.then((rows) => {
				if (!cancelled) setEarned(rows);
			})
			.catch(() => {})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [targetId]);

	const earnedMap = useMemo(() => {
		const map = new Map<string, number>();
		for (const item of earned) map.set(item.name, item.unlockedAt);
		return map;
	}, [earned]);

	const typesMap = (i18n.ts._achievements?._types ?? {}) as Record<string, { title?: string; description?: string }>;

	const list = useMemo(() => {
		const q = search.trim().toLowerCase();
		return ACHIEVEMENT_NAMES.filter((name) => {
			const has = earnedMap.has(name);
			if (filter === 'earned' && !has) return false;
			if (filter === 'locked' && has) return false;
			if (q) {
				const info = typesMap[`_${name}`];
				const title = (info?.title ?? '').toLowerCase();
				const desc = (info?.description ?? '').toLowerCase();
				if (!name.toLowerCase().includes(q) && !title.includes(q) && !desc.includes(q)) {
					return false;
				}
			}
			return true;
		});
	}, [earnedMap, filter, search, typesMap]);

	const pct = Math.round((earnedMap.size / ACHIEVEMENT_NAMES.length) * 100);

	return (
		<PageWithHeader title={tr((i18n.ts as Record<string, unknown>).achievements, 'Achievements')} subtitle={`${earnedMap.size} / ${ACHIEVEMENT_NAMES.length} (${pct}%)`}>
			<div className={s.page}>
				<div className={s.progressTrack}>
					<div className={s.progressFill} style={{ width: `${pct}%` }} />
				</div>
				<div className={s.toolbar}>
					<div className={s.grow}>
						<Input value={search} onChange={setSearch} placeholder="Filter achievements..." icon="search" clearable />
					</div>
					<Select<'all' | 'earned' | 'locked'>
						value={filter}
						onChange={setFilter}
						options={[
							{ value: 'all', label: `All (${ACHIEVEMENT_NAMES.length})` },
							{ value: 'earned', label: `Unlocked (${earnedMap.size})` },
							{ value: 'locked', label: `Locked (${ACHIEVEMENT_NAMES.length - earnedMap.size})` },
						]}
					/>
				</div>
				{loading ? (
					<Spinner />
				) : (
					<div className={s.gridCards}>
						{list.map((name) => {
							const unlockedAt = earnedMap.get(name);
							const info = typesMap[`_${name}`];
							return (
								<div key={name} className={s.catalogCard} style={{ opacity: unlockedAt ? 1 : 0.58 }}>
									<div className={s.headerRow}>
										<Icon name={unlockedAt ? 'trophy' : 'lock'} size={22} />
										<strong>{info?.title ?? name}</strong>
									</div>
									{info?.description ? <div className={s.muted}>{info.description}</div> : null}
									<div className={s.muted}>
										{unlockedAt ? `${tr(i18n.ts._achievements?.earnedAt, 'Unlocked')}: ${new Date(unlockedAt).toLocaleDateString()}` : 'Locked'}
									</div>
								</div>
							);
						})}
					</div>
				)}
			</div>
		</PageWithHeader>
	);
}

export function CustomEmojisManagerView(): ReactElement {
	const { account } = useSession();
	const canManage = Boolean(account?.isAdmin || account?.isModerator || account?.policies?.canManageCustomEmojis);
	const [emojis, setEmojis] = useState<EmojiItem[]>([]);
	const [search, setSearch] = useState('');
	const [category, setCategory] = useState<string>('ALL');
	const [loading, setLoading] = useState(true);
	const [modalOpen, setModalOpen] = useState(false);
	const [editing, setEditing] = useState<EmojiItem | null>(null);
	const [formName, setFormName] = useState('');
	const [formCat, setFormCat] = useState('');
	const [formAliases, setFormAliases] = useState('');
	const [formLicense, setFormLicense] = useState('');
	const [formSensitive, setFormSensitive] = useState(false);
	const [formLocalOnly, setFormLocalOnly] = useState(false);
	const [formFileId, setFormFileId] = useState('');
	const [saving, setSaving] = useState(false);

	async function loadEmojis(): Promise<void> {
		setLoading(true);
		try {
			if (canManage) {
				const rows = await pakkiApi<EmojiItem[]>('admin/emoji/list', { limit: 100 });
				setEmojis(rows);
			} else {
				const res = await pakkiApi<{ emojis: EmojiItem[] }>('emojis', {}, null);
				setEmojis(res.emojis ?? []);
			}
		} catch {
			const res = await pakkiApi<{ emojis: EmojiItem[] }>('emojis', {}, null).catch(() => ({ emojis: [] }));
			setEmojis(res.emojis ?? []);
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => {
		updateDocumentTitle('Custom Emojis');
		void loadEmojis();
	}, [canManage]);

	const categories = useMemo(() => {
		const set = new Set<string>();
		for (const em of emojis) {
			set.add(em.category || 'Uncategorized');
		}
		return ['ALL', ...Array.from(set).sort()];
	}, [emojis]);

	const filtered = useMemo(() => {
		const q = search.trim().toLowerCase();
		return emojis.filter((em) => {
			const cat = em.category || 'Uncategorized';
			if (category !== 'ALL' && cat !== category) return false;
			if (!q) return true;
			return em.name.toLowerCase().includes(q) || em.aliases.some((a) => a.toLowerCase().includes(q));
		});
	}, [emojis, search, category]);

	function openAdd(): void {
		setEditing(null);
		setFormName('');
		setFormCat('');
		setFormAliases('');
		setFormLicense('');
		setFormSensitive(false);
		setFormLocalOnly(false);
		setFormFileId('');
		setModalOpen(true);
	}

	function openEdit(item: EmojiItem): void {
		setEditing(item);
		setFormName(item.name);
		setFormCat(item.category ?? '');
		setFormAliases((item.aliases ?? []).join(', '));
		setFormLicense(item.license ?? '');
		setFormSensitive(Boolean(item.isSensitive));
		setFormLocalOnly(Boolean(item.localOnly));
		setFormFileId('');
		setModalOpen(true);
	}

	async function pickEmojiFile(): Promise<void> {
		const files = await openDrivePicker(false);
		if (files[0]) setFormFileId(files[0].id);
	}

	async function handleSaveEmoji(): Promise<void> {
		if (!formName.trim()) {
			showToast('Emoji name is required.', 'error');
			return;
		}
		setSaving(true);
		try {
			const aliases = formAliases.split(',').map((v) => v.trim()).filter(Boolean);
			if (editing) {
				await pakkiApi('admin/emoji/update', {
					id: editing.id,
					name: formName.trim(),
					category: formCat.trim() || null,
					aliases,
					license: formLicense.trim() || null,
					isSensitive: formSensitive,
					localOnly: formLocalOnly,
					fileId: formFileId || undefined,
				});
				showToast('Emoji updated.', 'success');
			} else {
				if (!formFileId) {
					showToast('Select an image file from Drive.', 'error');
					setSaving(false);
					return;
				}
				await pakkiApi('admin/emoji/add', {
					name: formName.trim(),
					fileId: formFileId,
					category: formCat.trim() || null,
					aliases,
					license: formLicense.trim() || null,
					isSensitive: formSensitive,
					localOnly: formLocalOnly,
				});
				showToast('Emoji added.', 'success');
			}
			setModalOpen(false);
			await loadEmojis();
		} catch (err) {
			showToast(err instanceof Error ? err.message : 'Save failed.', 'error');
		} finally {
			setSaving(false);
		}
	}

	async function handleDeleteEmoji(item: EmojiItem): Promise<void> {
		const ok = await confirmDialog(`Delete custom emoji :${item.name}:?`);
		if (!ok) return;
		try {
			await pakkiApi('admin/emoji/delete', { id: item.id });
			showToast('Emoji deleted.', 'success');
			await loadEmojis();
		} catch (err) {
			showToast(err instanceof Error ? err.message : 'Delete failed.', 'error');
		}
	}

	return (
		<PageWithHeader title="Custom Emojis" subtitle={`${filtered.length} emojis`}>
			<div className={s.page}>
				<div className={s.toolbar}>
					<div className={s.grow}>
						<Input value={search} onChange={setSearch} placeholder="Search emojis..." icon="search" clearable />
					</div>
					<Select<string>
						value={category}
						onChange={setCategory}
						options={categories.map((c) => ({ value: c, label: c === 'ALL' ? 'All Categories' : c }))}
					/>
					{canManage ? (
						<Button variant="primary" pill icon="plus" onClick={openAdd}>
							Add Emoji
						</Button>
					) : null}
				</div>

				{loading ? (
					<Spinner />
				) : (
					<div className={s.gridCards}>
						{filtered.slice(0, 200).map((em) => (
							<div key={em.id || em.name} className={s.catalogCard}>
								<div className={s.headerRow}>
									<img className={s.emojiThumb} src={em.url} alt={em.name} />
									<div>
										<strong>:{em.name}:</strong>
										<div className={s.muted}>{em.category || 'Uncategorized'}</div>
									</div>
								</div>
								<div className={s.toolbar}>
									<Button
										size="sm"
										variant="tonal"
										pill
										icon="copy"
										onClick={() => {
											void window.navigator.clipboard?.writeText(`:${em.name}:`);
											showToast(`Copied :${em.name}:`, 'success');
										}}
									>
										Copy
									</Button>
									{canManage && em.id ? (
										<>
											<Button size="sm" variant="default" pill icon="edit" onClick={() => openEdit(em)}>
												Edit
											</Button>
											<Button size="sm" variant="danger" pill icon="trash" onClick={() => { void handleDeleteEmoji(em); }}>
												Delete
											</Button>
										</>
									) : null}
								</div>
							</div>
						))}
					</div>
				)}

				<Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? `Edit :${editing.name}:` : 'Add Custom Emoji'} icon="mood-smile">
					<div className={s.stack}>
						<Input label="Shortcode (alphanumeric & _)" value={formName} onChange={setFormName} />
						<Input label="Category" value={formCat} onChange={setFormCat} />
						<Input label="Aliases (comma separated)" value={formAliases} onChange={setFormAliases} />
						<Input label="License" value={formLicense} onChange={setFormLicense} />
						<Switch checked={formSensitive} onChange={setFormSensitive} label="Mark as sensitive" />
						<Switch checked={formLocalOnly} onChange={setFormLocalOnly} label="Local only" />
						<div className={s.toolbar}>
							<Button variant="default" pill icon="photo" onClick={() => { void pickEmojiFile(); }}>
								{formFileId ? `File Selected (${formFileId.slice(0, 8)}...)` : 'Choose Drive Image'}
							</Button>
							<Button variant="primary" pill loading={saving} icon="check" onClick={() => { void handleSaveEmoji(); }}>
								Save
							</Button>
						</div>
					</div>
				</Modal>
			</div>
		</PageWithHeader>
	);
}

export function AvatarDecorationsView(): ReactElement {
	const { account } = useSession();
	const [decorations, setDecorations] = useState<DecorationItem[]>([]);
	const [loading, setLoading] = useState(true);
	const [busyId, setBusyId] = useState<string | null>(null);

	useEffect(() => {
		updateDocumentTitle('Avatar Decorations');
		let cancelled = false;
		pakkiApi<DecorationItem[]>('get-avatar-decorations', {}, null)
			.then((rows) => {
				if (!cancelled) setDecorations(rows);
			})
			.catch(() => {})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const equippedIds = new Set((account?.avatarDecorations ?? []).map((d) => d.id));

	async function toggleDecoration(item: DecorationItem): Promise<void> {
		if (!account) {
			showToast('Sign in to equip decorations.', 'info');
			return;
		}
		setBusyId(item.id);
		try {
			const current = account.avatarDecorations ?? [];
			const next = equippedIds.has(item.id)
				? current.filter((d) => d.id !== item.id)
				: [...current, { id: item.id, angle: 0, flipH: false, offsetX: 0, offsetY: 0 }];
			const payload = next.map((d) => ({
				id: d.id,
				angle: d.angle ?? 0,
				flipH: d.flipH ?? false,
				offsetX: d.offsetX ?? 0,
				offsetY: d.offsetY ?? 0,
			}));
			const updated = await pakkiApi<Record<string, unknown>>('i/update', { avatarDecorations: payload });
			patchAccount(updated);
			showToast(equippedIds.has(item.id) ? 'Decoration removed.' : 'Decoration equipped!', 'success');
		} catch (err) {
			showToast(err instanceof Error ? err.message : 'Failed to update.', 'error');
		} finally {
			setBusyId(null);
		}
	}

	return (
		<PageWithHeader title="Avatar Decorations" subtitle={`${decorations.length} decorations available`}>
			<div className={s.page}>
				{loading ? (
					<Spinner />
				) : (
					<div className={s.gridCards}>
						{decorations.map((dec) => {
							const active = equippedIds.has(dec.id);
							return (
								<div key={dec.id} className={s.catalogCard}>
									<div className={s.decoStage}>
										{account ? <Avatar user={account} className={s.decoAvatar} /> : null}
										<img className={s.decoOverlay} src={dec.url} alt={dec.name} />
									</div>
									<strong>{dec.name}</strong>
									<div className={s.muted}>{dec.category || 'General'}</div>
									{dec.description ? <div className={s.muted}>{dec.description}</div> : null}
									<Button
										size="sm"
										variant={active ? 'danger' : 'primary'}
										pill
										loading={busyId === dec.id}
										onClick={() => { void toggleDecoration(dec); }}
									>
										{active ? 'Unequip' : 'Equip'}
									</Button>
								</div>
							);
						})}
					</div>
				)}
			</div>
		</PageWithHeader>
	);
}
