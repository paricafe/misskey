/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo, useState, type ReactElement } from 'react';
import s from './instance.module.scss';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { confirmDialog, openDrivePicker, showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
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
		updateDocumentTitle(i18n.ts.achievements);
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
		<PageWithHeader title={i18n.ts.achievements} subtitle={`${earnedMap.size} / ${ACHIEVEMENT_NAMES.length} (${pct}%)`}>
			<div className={s.page}>
				<div className={s.progressTrack}>
					<div className={s.progressFill} style={{ width: `${pct}%` }} />
				</div>
				<div className={s.toolbar}>
					<div className={s.grow}>
						<Input value={search} onChange={setSearch} placeholder={pk('筛选成就…', 'Filter achievements...', '実績を絞り込み…')} icon="search" clearable />
					</div>
					<Select<'all' | 'earned' | 'locked'>
						value={filter}
						onChange={setFilter}
						options={[
							{ value: 'all', label: `${i18n.ts.all} (${ACHIEVEMENT_NAMES.length})` },
							{ value: 'earned', label: `${pk('已解锁', 'Unlocked', '獲得済み')} (${earnedMap.size})` },
							{ value: 'locked', label: `${pk('未解锁', 'Locked', '未獲得')} (${ACHIEVEMENT_NAMES.length - earnedMap.size})` },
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
										{unlockedAt ? `${i18n.ts._achievements.earnedAt}: ${new Date(unlockedAt).toLocaleDateString()}` : pk('未解锁', 'Locked', '未獲得')}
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
		updateDocumentTitle(i18n.ts.customEmojis);
		void loadEmojis();
	}, [canManage]);

	const categories = useMemo(() => {
		const set = new Set<string>();
		for (const em of emojis) {
			set.add(em.category || '__UNCATEGORIZED__');
		}
		return ['ALL', ...Array.from(set).sort()];
	}, [emojis]);

	const filtered = useMemo(() => {
		const q = search.trim().toLowerCase();
		return emojis.filter((em) => {
			const cat = em.category || '__UNCATEGORIZED__';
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
			showToast(pk('请输入表情名称。', 'Emoji name is required.', '絵文字名を入力してください。'), 'error');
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
				showToast(pk('表情已更新。', 'Emoji updated.', '絵文字を更新しました。'), 'success');
			} else {
				if (!formFileId) {
					showToast(pk('请从网盘选择一张图片。', 'Select an image file from Drive.', 'ドライブから画像ファイルを選択してください。'), 'error');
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
				showToast(pk('表情已添加。', 'Emoji added.', '絵文字を追加しました。'), 'success');
			}
			setModalOpen(false);
			await loadEmojis();
		} catch (err) {
			showToast(err instanceof Error ? err.message : pk('保存失败。', 'Save failed.', '保存に失敗しました。'), 'error');
		} finally {
			setSaving(false);
		}
	}

	async function handleDeleteEmoji(item: EmojiItem): Promise<void> {
		const ok = await confirmDialog(i18n.tsx.deleteAreYouSure({ x: `:${item.name}:` }));
		if (!ok) return;
		try {
			await pakkiApi('admin/emoji/delete', { id: item.id });
			showToast(pk('表情已删除。', 'Emoji deleted.', '絵文字を削除しました。'), 'success');
			await loadEmojis();
		} catch (err) {
			showToast(err instanceof Error ? err.message : pk('删除失败。', 'Delete failed.', '削除に失敗しました。'), 'error');
		}
	}

	return (
		<PageWithHeader title={i18n.ts.customEmojis} subtitle={pk(`${filtered.length} 个表情`, `${filtered.length} emojis`, `${filtered.length} 個の絵文字`)}>
			<div className={s.page}>
				<div className={s.toolbar}>
					<div className={s.grow}>
						<Input value={search} onChange={setSearch} placeholder={pk('搜索表情…', 'Search emojis...', '絵文字を検索…')} icon="search" clearable />
					</div>
					<Select<string>
						value={category}
						onChange={setCategory}
						options={categories.map((c) => ({
							value: c,
							label: c === 'ALL'
								? pk('全部分类', 'All Categories', 'すべてのカテゴリ')
								: c === '__UNCATEGORIZED__'
									? pk('未分类', 'Uncategorized', '未分類')
									: c,
						}))}
					/>
					{canManage ? (
						<Button variant="primary" pill icon="plus" onClick={openAdd}>
							{i18n.ts.addEmoji}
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
										<div className={s.muted}>{em.category || pk('未分类', 'Uncategorized', '未分類')}</div>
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
											showToast(pk(`已复制 :${em.name}:`, `Copied :${em.name}:`, `:${em.name}: をコピーしました`), 'success');
										}}
									>
										{i18n.ts.copy}
									</Button>
									{canManage && em.id ? (
										<>
											<Button size="sm" variant="default" pill icon="edit" onClick={() => openEdit(em)}>
												{i18n.ts.edit}
											</Button>
											<Button size="sm" variant="danger" pill icon="trash" onClick={() => { void handleDeleteEmoji(em); }}>
												{i18n.ts.delete}
											</Button>
										</>
									) : null}
								</div>
							</div>
						))}
					</div>
				)}

				<Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? `${i18n.ts.edit} :${editing.name}:` : i18n.ts.addEmoji} icon="mood-smile">
					<div className={s.stack}>
						<Input label={pk('短代码（字母、数字和下划线）', 'Shortcode (alphanumeric & _)', 'ショートコード（英数字と _）')} value={formName} onChange={setFormName} />
						<Input label={i18n.ts.category} value={formCat} onChange={setFormCat} />
						<Input label={pk('别名（用逗号分隔）', 'Aliases (comma separated)', 'エイリアス（カンマ区切り）')} value={formAliases} onChange={setFormAliases} />
						<Input label={i18n.ts.license} value={formLicense} onChange={setFormLicense} />
						<Switch checked={formSensitive} onChange={setFormSensitive} label={i18n.ts.markAsSensitive} />
						<Switch checked={formLocalOnly} onChange={setFormLocalOnly} label={i18n.ts.localOnly} />
						<div className={s.toolbar}>
							<Button variant="default" pill icon="photo" onClick={() => { void pickEmojiFile(); }}>
								{formFileId
									? pk(`已选文件 (${formFileId.slice(0, 8)}...)`, `File Selected (${formFileId.slice(0, 8)}...)`, `ファイル選択済み (${formFileId.slice(0, 8)}...)`)
									: pk('选择网盘图片', 'Choose Drive Image', 'ドライブから画像を選択')}
							</Button>
							<Button variant="primary" pill loading={saving} icon="check" onClick={() => { void handleSaveEmoji(); }}>
								{i18n.ts.save}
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
		updateDocumentTitle(i18n.ts.avatarDecorations);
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
			showToast(pk('请先登录后再佩戴挂件。', 'Sign in to equip decorations.', 'デコレーションを装着するにはログインしてください。'), 'info');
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
			showToast(
				equippedIds.has(item.id)
					? pk('已卸下挂件。', 'Decoration removed.', 'デコレーションを外しました。')
					: pk('已佩戴挂件！', 'Decoration equipped!', 'デコレーションを装着しました！'),
				'success',
			);
		} catch (err) {
			showToast(err instanceof Error ? err.message : pk('更新失败。', 'Failed to update.', '更新に失敗しました。'), 'error');
		} finally {
			setBusyId(null);
		}
	}

	return (
		<PageWithHeader title={i18n.ts.avatarDecorations} subtitle={pk(`${decorations.length} 款可用挂件`, `${decorations.length} decorations available`, `${decorations.length} 件のデコレーション`)}>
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
									<div className={s.muted}>{dec.category || i18n.ts.general}</div>
									{dec.description ? <div className={s.muted}>{dec.description}</div> : null}
									<Button
										size="sm"
										variant={active ? 'danger' : 'primary'}
										pill
										loading={busyId === dec.id}
										onClick={() => { void toggleDecoration(dec); }}
									>
										{active ? pk('卸下', 'Unequip', '外す') : pk('佩戴', 'Equip', '装着する')}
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
