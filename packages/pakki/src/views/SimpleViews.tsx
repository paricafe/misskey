/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi, pakkiUploadFile } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { openLightbox, showToast } from '@/core/overlay.js';
import { getAccount, getInstance, openInDefaultUi } from '@/core/session.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { NoteCard } from '@/note/NoteCard.js';
import { Avatar, LoadingSpinner, TimeText, UserNameText } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import headerStyles from '@/views/page-header.module.scss';
import { PageWithHeader } from '@/views/PageWithHeader.js';
import { FollowButton } from '@/views/UserCards.js';
import cardStyles from '@/views/user-cards.module.scss';

export const FavoritesView = memo(() => {
	const [notes, setNotes] = useState<Misskey.entities.Note[] | null>(null);

	useEffect(() => {
		void pakkiApi<Array<{ note: Misskey.entities.Note }>>('i/favorites', { limit: 20 })
			.then((res) => setNotes(res.map((x) => x.note)))
			.catch(() => setNotes([]));
	}, []);

	return (
		<PageWithHeader title={i18n.ts.favorites} icon="ti ti-bookmarks">
			<div className="_spacer" style={{ '--MI_SPACER-w': '800px' } as CSSProperties}>
				{notes == null ? (
					<div className={headerStyles.moreCenter}><LoadingSpinner /></div>
				) : notes.length === 0 ? (
					<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts.noNotes}</div>
				) : (
					<div className="_gaps">
						{notes.map((n) => <NoteCard key={n.id} note={n} />)}
					</div>
				)}
			</div>
		</PageWithHeader>
	);
});

export const FollowRequestsView = memo(() => {
	const [reqs, setReqs] = useState<Array<{ id: string; follower: Misskey.entities.UserDetailed }> | null>(null);

	const load = useCallback(async () => {
		const res = await pakkiApi<Array<{ id: string; follower: Misskey.entities.UserDetailed }>>('following/requests/list', { limit: 30 }).catch(() => []);
		setReqs(res);
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	return (
		<PageWithHeader title={i18n.ts.followRequests} icon="ti ti-user-plus">
			<div className="_spacer" style={{ '--MI_SPACER-w': '700px' } as CSSProperties}>
				{reqs == null ? (
					<div className={headerStyles.moreCenter}><LoadingSpinner /></div>
				) : reqs.length === 0 ? (
					<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts.nothing}</div>
				) : (
					<div className="_gaps_s">
						{reqs.map((r) => (
							<div key={r.id} className="_panel" style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '14px 16px' }}>
								<Avatar user={r.follower} link indicator className={cardStyles.userMiniAvatar} />
								<div style={{ flex: 1, minWidth: 0 }}>
									<div style={{ fontWeight: 700 }}><UserNameText user={r.follower} /></div>
								</div>
								<button type="button" className={cx('_button', headerStyles.pakkiBtn, headerStyles.pakkiBtnPrimary)} onClick={async () => {
									await pakkiApi('following/requests/accept', { userId: r.follower.id });
									await load();
								}}>
									<i className="ti ti-check" /> {i18n.ts.accept}
								</button>
								<button type="button" className={cx('_button', headerStyles.pakkiBtn, headerStyles.pakkiBtnDanger)} onClick={async () => {
									await pakkiApi('following/requests/reject', { userId: r.follower.id });
									await load();
								}}>
									<i className="ti ti-x" /> {i18n.ts.reject}
								</button>
							</div>
						))}
					</div>
				)}
			</div>
		</PageWithHeader>
	);
});

export const AnnouncementsView = memo(({ announcementId }: { announcementId?: string }) => {
	const me = getAccount();
	const [items, setItems] = useState<Misskey.entities.Announcement[] | null>(null);

	useEffect(() => {
		void pakkiApi<Misskey.entities.Announcement[]>('announcements', { limit: 20 })
			.then(setItems)
			.catch(() => setItems([]));
	}, []);

	const visible = announcementId && items ? items.filter((a) => a.id === announcementId) : (items ?? []);

	return (
		<PageWithHeader title={i18n.ts.announcements} icon="ti ti-speakerphone">
			<div className="_spacer" style={{ '--MI_SPACER-w': '800px' } as CSSProperties}>
				{items == null ? (
					<div className={headerStyles.moreCenter}><LoadingSpinner /></div>
				) : visible.length === 0 ? (
					<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts.nothing}</div>
				) : (
					<div className="_gaps">
						{visible.map((a) => (
							<article key={a.id} className="_panel" style={{ padding: '20px' }}>
								<h3 style={{ margin: '0 0 8px' }}>{a.title}</h3>
								<MfmRenderer text={a.text} />
								{a.imageUrl && <img src={a.imageUrl} alt="" style={{ maxWidth: '100%', marginTop: '12px', borderRadius: 'var(--pakki-radius-md)' }} />}
								<div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '12px', fontSize: '0.85em', opacity: 0.75 }}>
									<TimeText time={a.createdAt} mode="detail" />
									{me && !a.isRead && (
										<button type="button" className={cx('_button', headerStyles.pakkiBtn)} onClick={async () => {
											await pakkiApi('i/read-announcement', { announcementId: a.id });
											setItems((prev) => prev?.map((x) => (x.id === a.id ? { ...x, isRead: true } : x)) ?? null);
										}}>
											<i className="ti ti-check" /> {i18n.ts.gotIt}
										</button>
									)}
								</div>
							</article>
						))}
					</div>
				)}
			</div>
		</PageWithHeader>
	);
});

export const DriveView = memo(() => {
	const [files, setFiles] = useState<Misskey.entities.DriveFile[] | null>(null);

	const load = useCallback(async () => {
		const res = await pakkiApi<Misskey.entities.DriveFile[]>('drive/files', { limit: 40 }).catch(() => []);
		setFiles(res);
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	return (
		<PageWithHeader
			title={i18n.ts.drive}
			icon="ti ti-cloud"
			actions={[{
				icon: 'ti ti-upload',
				text: i18n.ts.upload,
				handler: () => {
					const input = window.document.createElement('input');
					input.type = 'file';
					input.onchange = async () => {
						const f = input.files?.[0];
						if (!f) return;
						await pakkiUploadFile(f);
						showToast(i18n.ts.saved);
						await load();
					};
					input.click();
				},
			}]}
		>
			<div className="_spacer" style={{ '--MI_SPACER-w': '1000px' } as CSSProperties}>
				{files == null ? (
					<div className={headerStyles.moreCenter}><LoadingSpinner /></div>
				) : files.length === 0 ? (
					<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts.nothing}</div>
				) : (
					<div className={cardStyles.userGrid}>
						{files.map((f, idx) => (
							<div key={f.id} className="_panel" style={{ padding: '10px', cursor: 'pointer' }} onClick={() => openLightbox(files, idx)}>
								<img src={f.thumbnailUrl ?? f.url} alt={f.name} style={{ width: '100%', height: '140px', objectFit: 'cover', borderRadius: 'var(--pakki-radius-sm)' }} />
								<div className="_nowrap" style={{ marginTop: '6px', fontSize: '0.85em' }}>{f.name}</div>
							</div>
						))}
					</div>
				)}
			</div>
		</PageWithHeader>
	);
});

export const InstanceInfoView = memo(({ host }: { host?: string }) => {
	const local = getInstance();
	const [remote, setRemote] = useState<Misskey.entities.FederationInstance | null>(null);
	const [maintainers, setMaintainers] = useState<Misskey.entities.UserDetailed[]>([]);

	useEffect(() => {
		if (host) {
			void pakkiApi<Misskey.entities.FederationInstance>('federation/show-instance', { host }).then(setRemote).catch(() => {});
		} else {
			if (local.maintainerName == null) return;
			void pakkiApi<Misskey.entities.UserDetailed[]>('users/search', { query: local.maintainerName, limit: 3 }).then(setMaintainers).catch(() => {});
		}
	}, [host, local.maintainerName]);

	return (
		<PageWithHeader
			title={host || local.name || local.shortName || i18n.ts.instanceInfo}
			icon="ti ti-server"
			actions={[{
				icon: 'ti ti-external-link',
				text: i18n.ts.openInNewTab,
				handler: () => openInDefaultUi(),
			}]}
		>
			<div className="_spacer" style={{ '--MI_SPACER-w': '800px' } as CSSProperties}>
				<div className="_panel" style={{ padding: '20px' }}>
					<h2 style={{ margin: '0 0 8px' }}>{host ? (remote?.name || host) : (local.name || local.shortName)}</h2>
					<div style={{ opacity: 0.75, marginBottom: '12px' }}>
						{host ? `${remote?.softwareName ?? ''} ${remote?.softwareVersion ?? ''}` : `v${local.version ?? ''}`}
					</div>
					{(host ? remote?.description : local.description) && (
						<MfmRenderer text={(host ? remote?.description : local.description) ?? ''} />
					)}
					{maintainers.map((u) => (
						<div key={u.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '14px' }}>
							<Avatar user={u} link className={cardStyles.userMiniAvatar} />
							<UserNameText user={u} />
							<FollowButton user={u} mini />
						</div>
					))}
				</div>
			</div>
		</PageWithHeader>
	);
});
