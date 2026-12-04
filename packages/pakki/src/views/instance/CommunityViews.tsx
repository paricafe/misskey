/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import s from './instance.module.scss';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { goBack, navigateTo, updateDocumentTitle } from '@/core/router.js';
import { useSession } from '@/core/session.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { NoteCard } from '@/note/NoteCard.js';
import { Button, SectionCard, Select, Spinner, SystemIcon, Tabs } from '@/ui/index.js';
import { PageWithHeader } from '@/views/PageWithHeader.js';
import { UserInfoCard } from '@/views/UserCards.js';

export { AchievementsView, AvatarDecorationsView, CustomEmojisManagerView } from './CommunityCatalogViews.js';

type AnnouncementItem = {
	id: string;
	createdAt: string;
	title: string;
	text: string;
	imageUrl: string | null;
	icon: 'info' | 'warning' | 'error' | 'success';
	isRead?: boolean;
};

type RoleDetail = {
	id: string;
	name: string;
	description: string;
	color: string | null;
	iconUrl: string | null;
	usersCount: number;
	isPublic: boolean;
};

type InviteItem = {
	id: string;
	code: string;
	createdAt: string;
	expiresAt: string | null;
	usedAt: string | null;
	usedBy: Misskey.entities.UserLite | null;
};

export function AnnouncementsView({ announcementId }: { announcementId?: string }): ReactElement {
	const { account } = useSession();
	const [items, setItems] = useState<AnnouncementItem[]>([]);
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		updateDocumentTitle(i18n.ts.announcements);
		let cancelled = false;
		pakkiApi<AnnouncementItem[]>('announcements', { limit: 50, isActive: true })
			.then((rows) => {
				if (!cancelled) setItems(rows);
			})
			.catch(() => {})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	async function markRead(id: string): Promise<void> {
		try {
			await pakkiApi('i/read-announcement', { announcementId: id });
			setItems((prev) => prev.map((it) => (it.id === id ? { ...it, isRead: true } : it)));
			showToast(pk('已标记为已读。', 'Marked as read.', '既読にしました。'), 'success');
		} catch (err) {
			showToast(err instanceof Error ? err.message : pk('操作失败。', 'Failed.', '失敗しました。'), 'error');
		}
	}

	return (
		<PageWithHeader title={i18n.ts.announcements}>
			<div className={s.page}>
				{loading ? (
					<Spinner />
				) : items.length === 0 ? (
					<SectionCard title={pk('暂无公告', 'No Announcements', 'お知らせはありません')} icon="bell">
						<div className={s.muted}>{pk('当前没有生效中的公告。', 'There are currently no active announcements.', '現在公開中のお知らせはありません。')}</div>
					</SectionCard>
				) : (
					<div className={s.stack}>
						{items.map((item) => (
							<div
								key={item.id}
								className={`${s.catalogCard} ${announcementId === item.id ? s.announcementActive : ''}`}
							>
								<div className={s.headerRow}>
									<SystemIcon kind={item.icon === 'warning' ? 'warn' : item.icon} size={22} />
									<strong>{item.title}</strong>
									<span className={s.muted}>{new Date(item.createdAt).toLocaleDateString()}</span>
									{account ? (item.isRead ? <span className={s.badge}>{i18n.ts.messageRead}</span> : <span className={`${s.badge} ${s.badgeWarn}`}>{i18n.ts.unread}</span>) : null}
								</div>
								<MfmRenderer text={item.text} />
								{item.imageUrl ? <img className={s.adImage} src={item.imageUrl} alt={item.title} /> : null}
								{account && !item.isRead ? (
									<div>
										<Button size="sm" variant="tonal" pill icon="check" onClick={() => { void markRead(item.id); }}>
											{pk('标记为已读', 'Mark as Read', '既読にする')}
										</Button>
									</div>
								) : null}
							</div>
						))}
					</div>
				)}
			</div>
		</PageWithHeader>
	);
}

export function RoleDetailView({ roleId }: { roleId: string }): ReactElement {
	const [role, setRole] = useState<RoleDetail | null>(null);
	const [tab, setTab] = useState<'users' | 'notes'>('users');
	const [users, setUsers] = useState<Misskey.entities.UserDetailed[]>([]);
	const [notes, setNotes] = useState<Misskey.entities.Note[]>([]);
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		void Promise.all([
			pakkiApi<RoleDetail>('roles/show', { roleId }, null).catch(() => null),
			pakkiApi<Array<{ user: Misskey.entities.UserDetailed }>>('roles/users', { roleId, limit: 40 }, null).catch(() => []),
			pakkiApi<Misskey.entities.Note[]>('roles/notes', { roleId, limit: 20 }, null).catch(() => []),
		]).then(([r, u, n]) => {
			if (!cancelled) {
				setRole(r);
				if (r) updateDocumentTitle(r.name);
				setUsers(u.map((entry) => entry.user).filter(Boolean));
				setNotes(n);
				setLoading(false);
			}
		});
		return () => {
			cancelled = true;
		};
	}, [roleId]);

	return (
		<PageWithHeader title={role?.name || i18n.ts.role} subtitle={role ? pk(`${role.usersCount} 位成员`, `${role.usersCount} members`, `${role.usersCount} 人のメンバー`) : undefined}>
			<div className={s.page}>
				{loading ? (
					<Spinner />
				) : (
					<div className={s.stack}>
						{role?.description ? (
							<SectionCard title={role.name} icon="shield">
								<MfmRenderer text={role.description} />
							</SectionCard>
						) : null}
						<Tabs<'users' | 'notes'>
							value={tab}
							onChange={setTab}
							items={[
								{ key: 'users', label: `${i18n.ts.members} (${users.length})`, icon: 'users' },
								{ key: 'notes', label: `${i18n.ts.notes} (${notes.length})`, icon: 'file' },
							]}
						/>
						{tab === 'users' ? (
							<div className={s.gridCards}>
								{users.map((u) => (
									<UserInfoCard key={u.id} user={u} />
								))}
							</div>
						) : (
							<div className={s.stack}>
								{notes.map((note) => (
									<NoteCard key={note.id} note={note} />
								))}
							</div>
						)}
					</div>
				)}
			</div>
		</PageWithHeader>
	);
}

export function InviteView(): ReactElement {
	const [remaining, setRemaining] = useState<number | null>(null);
	const [invites, setInvites] = useState<InviteItem[]>([]);
	const [loading, setLoading] = useState(true);
	const [creating, setCreating] = useState(false);

	async function loadInvites(): Promise<void> {
		setLoading(true);
		try {
			const [limitRes, listRes] = await Promise.all([
				pakkiApi<{ remaining: number }>('invite/limit', {}).catch(() => ({ remaining: 0 })),
				pakkiApi<InviteItem[]>('invite/list', { limit: 100 }).catch(() => []),
			]);
			setRemaining(limitRes.remaining);
			setInvites(listRes);
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => {
		updateDocumentTitle(i18n.ts.invites);
		void loadInvites();
	}, []);

	async function createInvite(): Promise<void> {
		setCreating(true);
		try {
			await pakkiApi('invite/create', {});
			showToast(i18n.ts.inviteCodeCreated, 'success');
			await loadInvites();
		} catch (err) {
			showToast(err instanceof Error ? err.message : pk('生成邀请码失败。', 'Failed to create invite.', '招待コードの作成に失敗しました。'), 'error');
		} finally {
			setCreating(false);
		}
	}

	async function revokeInvite(inviteId: string): Promise<void> {
		const ok = await confirmDialog(pk('确定删除此邀请码吗？', 'Delete this invitation code?', 'この招待コードを削除しますか？'));
		if (!ok) return;
		try {
			await pakkiApi('invite/delete', { inviteId });
			showToast(pk('已删除邀请码。', 'Invite code deleted.', '招待コードを削除しました。'), 'success');
			await loadInvites();
		} catch (err) {
			showToast(err instanceof Error ? err.message : pk('删除失败。', 'Delete failed.', '削除に失敗しました。'), 'error');
		}
	}

	return (
		<PageWithHeader title={i18n.ts.invite} subtitle={remaining !== null ? i18n.tsx.remainingN({ n: remaining }) : undefined}>
			<div className={s.page}>
				<div className={s.toolbar}>
					<Button variant="primary" pill loading={creating} icon="plus" onClick={() => { void createInvite(); }}>
						{i18n.ts.createInviteCode}
					</Button>
				</div>
				{loading ? (
					<Spinner />
				) : invites.length === 0 ? (
					<SectionCard title={pk('暂无邀请码', 'No Invites', '招待コードはありません')} icon="ticket">
						<div className={s.muted}>{pk('你尚未生成任何邀请码。', 'You have not generated any invite codes yet.', 'まだ招待コードを作成していません。')}</div>
					</SectionCard>
				) : (
					<div className={s.tableWrap}>
						<table className={s.table}>
							<thead>
								<tr>
									<th>{i18n.ts.code}</th>
									<th>{i18n.ts.state}</th>
									<th>{i18n.ts.createdAt}</th>
									<th>{i18n.ts.operations}</th>
								</tr>
							</thead>
							<tbody>
								{invites.map((inv) => (
									<tr key={inv.id}>
										<td><code>{inv.code}</code></td>
										<td>
											{inv.usedBy ? (
												<span className={s.badge}>{pk(`已由 @${inv.usedBy.username} 使用`, `Used by @${inv.usedBy.username}`, `@${inv.usedBy.username} が使用済み`)}</span>
											) : (
												<span className={s.badge}>{i18n.ts.unused}</span>
											)}
										</td>
										<td>{new Date(inv.createdAt).toLocaleDateString()}</td>
										<td>
											<div className={s.toolbar}>
												<Button
													size="sm"
													variant="tonal"
													pill
													icon="copy"
													onClick={() => {
														void window.navigator.clipboard?.writeText(inv.code);
														showToast(i18n.ts.copiedToClipboard, 'success');
													}}
												>
													{i18n.ts.copy}
												</Button>
												{!inv.usedBy ? (
													<Button size="sm" variant="danger" pill icon="trash" onClick={() => { void revokeInvite(inv.id); }}>
														{pk('撤销', 'Revoke', '取り消す')}
													</Button>
												) : null}
											</div>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</div>
		</PageWithHeader>
	);
}

function formatAdPlace(place: string): string {
	if (place === 'square') return pk('方形', 'Square', '正方形');
	if (place === 'horizontal') return i18n.ts.horizontal;
	if (place === 'horizontal-big') return pk('大横幅', 'Horizontal Large', '横長（大）');
	return place;
}

export function AdsView(): ReactElement {
	const { instance } = useSession();
	const [placeFilter, setPlaceFilter] = useState<'all' | 'square' | 'horizontal' | 'horizontal-big'>('all');

	useEffect(() => {
		updateDocumentTitle(i18n.ts.ads);
	}, []);

	const ads = (instance.ads ?? []).filter((ad) => placeFilter === 'all' || ad.place === placeFilter);

	return (
		<PageWithHeader title={i18n.ts.ads} subtitle={pk(`${ads.length} 个生效中的广告位`, `${ads.length} active placements`, `${ads.length} 件の有効な広告`)}>
			<div className={s.page}>
				<div className={s.toolbar}>
					<Select<'all' | 'square' | 'horizontal' | 'horizontal-big'>
						value={placeFilter}
						onChange={setPlaceFilter}
						options={[
							{ value: 'all', label: pk('全部广告位', 'All Placements', 'すべての配置') },
							{ value: 'square', label: pk('方形', 'Square', '正方形') },
							{ value: 'horizontal', label: i18n.ts.horizontal },
							{ value: 'horizontal-big', label: pk('大横幅', 'Horizontal Large', '横長（大）') },
						]}
					/>
				</div>
				{ads.length === 0 ? (
					<SectionCard title={pk('暂无广告', 'No Advertisements', '広告はありません')} icon="speakerphone">
						<div className={s.muted}>{pk('当前筛选条件下没有生效中的广告。', 'No active advertisements match this filter.', 'この条件に一致する有効な広告はありません。')}</div>
					</SectionCard>
				) : (
					<div className={s.gridCards}>
						{ads.map((ad) => (
							<div key={ad.id} className={s.catalogCard}>
								{ad.imageUrl ? <img className={s.adImage} src={ad.imageUrl} alt={formatAdPlace(ad.place)} /> : null}
								<div className={s.toolbar}>
									<span className={s.badge}>{formatAdPlace(ad.place)}</span>
									<span className={s.badge}>{i18n.ts.ratio}: {ad.ratio}</span>
								</div>
								<Button variant="tonal" pill icon="external-link" onClick={() => window.open(ad.url, '_blank', 'noopener,noreferrer')}>
									{pk('访问链接', 'Visit Link', 'リンクを開く')}
								</Button>
							</div>
						))}
					</div>
				)}
			</div>
		</PageWithHeader>
	);
}

export function NotFoundView({ path }: { path?: string }): ReactElement {
	useEffect(() => {
		updateDocumentTitle(`404 ${i18n.ts.notFound}`);
	}, []);

	return (
		<div className={s.page}>
			<div className={s.notFoundBox}>
				<SystemIcon kind="question" size={56} />
				<h1 className={s.title}>404 · {i18n.ts.notFound}</h1>
				<div className={s.muted}>
					{path
						? pk(`未找到路径 "${path}" 对应的页面。`, `No route matched "${path}".`, `パス「${path}」に一致するページが見つかりません。`)
						: i18n.ts.notFoundDescription}
				</div>
				<div className={s.toolbar}>
					<Button variant="primary" pill icon="home" onClick={() => navigateTo('/')}>
						{i18n.ts.home}
					</Button>
					<Button variant="tonal" pill icon="arrow-left" onClick={() => goBack()}>
						{i18n.ts.goBack}
					</Button>
					<Button variant="default" pill icon="search" onClick={() => navigateTo('/search')}>
						{i18n.ts.search}
					</Button>
				</div>
			</div>
		</div>
	);
}
