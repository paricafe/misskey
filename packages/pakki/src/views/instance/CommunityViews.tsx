/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import s from './instance.module.scss';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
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
		updateDocumentTitle('Announcements');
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
			showToast('Marked as read.', 'success');
		} catch (err) {
			showToast(err instanceof Error ? err.message : 'Failed.', 'error');
		}
	}

	return (
		<PageWithHeader title="Announcements">
			<div className={s.page}>
				{loading ? (
					<Spinner />
				) : items.length === 0 ? (
					<SectionCard title="No Announcements" icon="bell">
						<div className={s.muted}>There are currently no active announcements.</div>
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
									{account ? (item.isRead ? <span className={s.badge}>Read</span> : <span className={`${s.badge} ${s.badgeWarn}`}>Unread</span>) : null}
								</div>
								<MfmRenderer text={item.text} />
								{item.imageUrl ? <img className={s.adImage} src={item.imageUrl} alt={item.title} /> : null}
								{account && !item.isRead ? (
									<div>
										<Button size="sm" variant="tonal" pill icon="check" onClick={() => { void markRead(item.id); }}>
											Mark as Read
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
		<PageWithHeader title={role?.name || 'Role'} subtitle={role ? `${role.usersCount} members` : undefined}>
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
								{ key: 'users', label: `Members (${users.length})`, icon: 'users' },
								{ key: 'notes', label: `Notes (${notes.length})`, icon: 'file' },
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
		updateDocumentTitle('Invite Codes');
		void loadInvites();
	}, []);

	async function createInvite(): Promise<void> {
		setCreating(true);
		try {
			await pakkiApi('invite/create', {});
			showToast('Invite code created.', 'success');
			await loadInvites();
		} catch (err) {
			showToast(err instanceof Error ? err.message : 'Failed to create invite.', 'error');
		} finally {
			setCreating(false);
		}
	}

	async function revokeInvite(inviteId: string): Promise<void> {
		const ok = await confirmDialog('Delete this invitation code?');
		if (!ok) return;
		try {
			await pakkiApi('invite/delete', { inviteId });
			showToast('Invite code deleted.', 'success');
			await loadInvites();
		} catch (err) {
			showToast(err instanceof Error ? err.message : 'Delete failed.', 'error');
		}
	}

	return (
		<PageWithHeader title="Invite Friends" subtitle={remaining !== null ? `Remaining: ${remaining}` : undefined}>
			<div className={s.page}>
				<div className={s.toolbar}>
					<Button variant="primary" pill loading={creating} icon="plus" onClick={() => { void createInvite(); }}>
						Create Invite Code
					</Button>
				</div>
				{loading ? (
					<Spinner />
				) : invites.length === 0 ? (
					<SectionCard title="No Invites" icon="ticket">
						<div className={s.muted}>You have not generated any invite codes yet.</div>
					</SectionCard>
				) : (
					<div className={s.tableWrap}>
						<table className={s.table}>
							<thead>
								<tr>
									<th>Code</th>
									<th>Status</th>
									<th>Created</th>
									<th>Actions</th>
								</tr>
							</thead>
							<tbody>
								{invites.map((inv) => (
									<tr key={inv.id}>
										<td><code>{inv.code}</code></td>
										<td>
											{inv.usedBy ? (
												<span className={s.badge}>Used by @{inv.usedBy.username}</span>
											) : (
												<span className={s.badge}>Unused</span>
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
														showToast('Copied invite code.', 'success');
													}}
												>
													Copy
												</Button>
												{!inv.usedBy ? (
													<Button size="sm" variant="danger" pill icon="trash" onClick={() => { void revokeInvite(inv.id); }}>
														Revoke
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

export function AdsView(): ReactElement {
	const { instance } = useSession();
	const [placeFilter, setPlaceFilter] = useState<'all' | 'square' | 'horizontal' | 'horizontal-big'>('all');

	useEffect(() => {
		updateDocumentTitle('Ads');
	}, []);

	const ads = (instance.ads ?? []).filter((ad) => placeFilter === 'all' || ad.place === placeFilter);

	return (
		<PageWithHeader title="Server Advertisements" subtitle={`${ads.length} active placements`}>
			<div className={s.page}>
				<div className={s.toolbar}>
					<Select<'all' | 'square' | 'horizontal' | 'horizontal-big'>
						value={placeFilter}
						onChange={setPlaceFilter}
						options={[
							{ value: 'all', label: 'All Placements' },
							{ value: 'square', label: 'Square' },
							{ value: 'horizontal', label: 'Horizontal' },
							{ value: 'horizontal-big', label: 'Horizontal Large' },
						]}
					/>
				</div>
				{ads.length === 0 ? (
					<SectionCard title="No Advertisements" icon="speakerphone">
						<div className={s.muted}>No active advertisements match this filter.</div>
					</SectionCard>
				) : (
					<div className={s.gridCards}>
						{ads.map((ad) => (
							<div key={ad.id} className={s.catalogCard}>
								{ad.imageUrl ? <img className={s.adImage} src={ad.imageUrl} alt={ad.place} /> : null}
								<div className={s.toolbar}>
									<span className={s.badge}>{ad.place}</span>
									<span className={s.badge}>Ratio: {ad.ratio}</span>
								</div>
								<Button variant="tonal" pill icon="external-link" onClick={() => window.open(ad.url, '_blank', 'noopener,noreferrer')}>
									Visit Link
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
		updateDocumentTitle('404 Not Found');
	}, []);

	return (
		<div className={s.page}>
			<div className={s.notFoundBox}>
				<SystemIcon kind="question" size={56} />
				<h1 className={s.title}>404 · Page Not Found</h1>
				<div className={s.muted}>
					{path ? `No route matched "${path}".` : 'The page you requested could not be found.'}
				</div>
				<div className={s.toolbar}>
					<Button variant="primary" pill icon="home" onClick={() => navigateTo('/')}>
						Home
					</Button>
					<Button variant="tonal" pill icon="arrow-left" onClick={() => goBack()}>
						Go Back
					</Button>
					<Button variant="default" pill icon="search" onClick={() => navigateTo('/search')}>
						Search
					</Button>
				</div>
			</div>
		</div>
	);
}
