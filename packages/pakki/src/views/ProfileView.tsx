/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useState, type CSSProperties } from 'react';
import * as Misskey from 'misskey-js';
import { dateTimeFormat } from '@@/js/intl-const.js';
import { acct as formatAcct, userPage } from '@@/js/user.js';
import { pakkiApi } from '@/core/api.js';
import { makeDirectConversationPath } from '@/core/direct-message.js';
import { i18n } from '@/core/i18n.js';
import { openContextMenu, openPostForm, showToast } from '@/core/overlay.js';
import { navigateTo } from '@/core/router.js';
import { getAccount, getInstance } from '@/core/session.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { NoteCard } from '@/note/NoteCard.js';
import { formatNumberCount } from '@/note/note-helpers.js';
import { AcctText, Avatar, TimeText, UserNameText } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import { Icon, Spinner } from '@/ui/index.js';
import {
	ProfileAchievementsTab,
	ProfileFollowTab,
	ProfileGalleryTab,
	ProfilePagesTab,
	openAddToListModal,
} from '@/views/features/ProfileExtras.js';
import { openReportAbuseModal } from '@/views/features/ReportAbuseModal.js';
import headerStyles from '@/views/page-header.module.scss';
import { PageWithHeader, PillTabs, type PakkiPageHeaderTab } from '@/views/PageWithHeader.js';
import styles from '@/views/profile.module.scss';
import { PaginatedNoteFeed, UserReactionsFeed } from '@/views/SharedFeed.js';
import { ClipPreviewCard, FollowButton } from '@/views/UserCards.js';

export const ProfileView = memo(({ acct, initialTab }: { acct: string; initialTab?: string }) => {
	const [user, setUser] = useState<Misskey.entities.UserDetailed | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);
	const [tab, setTab] = useState(initialTab ?? 'home');
	const [noteSubTab, setNoteSubTab] = useState<'featured' | 'notes' | 'all' | 'files'>('all');
	const [clips, setClips] = useState<Misskey.entities.Clip[]>([]);
	const [lists, setLists] = useState<Misskey.entities.UserList[]>([]);
	const [memoText, setMemoText] = useState('');
	const [editingMemo, setEditingMemo] = useState(false);
	const [modNote, setModNote] = useState('');
	const [editingModNote, setEditingModNote] = useState(false);

	useEffect(() => {
		setTab(initialTab ?? 'home');
	}, [initialTab]);

	const fetchUser = useCallback(async () => {
		setLoading(true);
		setError(false);
		try {
			const res = await pakkiApi<Misskey.entities.UserDetailed>('users/show', Misskey.acct.parse(acct));
			setUser(res);
			setMemoText(res.memo ?? '');
			setEditingMemo(false);
			setModNote(res.moderationNote ?? '');
			setEditingModNote(false);
		} catch {
			setError(true);
		} finally {
			setLoading(false);
		}
	}, [acct]);

	useEffect(() => {
		void fetchUser();
	}, [fetchUser]);

	useEffect(() => {
		if (!user) return;
		if (tab === 'clips') {
			void pakkiApi<Misskey.entities.Clip[]>('users/clips', { userId: user.id, limit: 30 })
				.then(setClips)
				.catch(() => setClips([]));
		} else if (tab === 'lists') {
			void pakkiApi<Misskey.entities.UserList[]>('users/lists/list', { userId: user.id })
				.then(setLists)
				.catch(() => setLists([]));
		}
	}, [tab, user]);

	const me = getAccount();
	const instance = getInstance();
	const isMe = Boolean(me && user && me.id === user.id);
	const isModerator = Boolean(me && (me.isAdmin || me.isModerator));

	const saveMemo = async () => {
		setEditingMemo(false);
		if (!user || !me) return;
		await pakkiApi('users/update-memo', { userId: user.id, memo: memoText || null });
		showToast(i18n.ts.saved);
	};

	const saveModNote = async () => {
		setEditingModNote(false);
		if (!user || !isModerator) return;
		await pakkiApi('admin/update-user-note', { userId: user.id, text: modNote });
		showToast(i18n.ts.saved);
	};

	const openUserMenu = (ev: React.MouseEvent<HTMLButtonElement>) => {
		if (!user) return;
		const rect = ev.currentTarget.getBoundingClientRect();
		openContextMenu([
			{
				text: i18n.ts.mention,
				icon: 'ti ti-at',
				action: () => { openPostForm({ mentionUsers: [user] }); },
			},
			...(me ? [{
				text: i18n.ts.memo,
				icon: 'ti ti-notes',
				action: () => { setEditingMemo(true); },
			}] : []),
			...(me && !isMe ? [
				{
					text: i18n.ts.addToList,
					icon: 'ti ti-list',
					action: () => { openAddToListModal(user); },
				},
				{
					text: user.isMuted ? i18n.ts.unmute : i18n.ts.mute,
					icon: 'ti ti-eye-off',
					action: async () => {
						await pakkiApi(user.isMuted ? 'mute/delete' : 'mute/create', { userId: user.id });
						await fetchUser();
					},
				},
				{
					text: user.isRenoteMuted ? `${i18n.ts.renoteMute}: ${i18n.ts.clear}` : i18n.ts.renoteMute,
					icon: 'ti ti-repeat-off',
					action: async () => {
						await pakkiApi(user.isRenoteMuted ? 'renote-mute/delete' : 'renote-mute/create', { userId: user.id });
						await fetchUser();
					},
				},
				{
					text: user.isBlocking ? i18n.ts.unblock : i18n.ts.block,
					icon: 'ti ti-ban',
					danger: !user.isBlocking,
					action: async () => {
						await pakkiApi(user.isBlocking ? 'blocking/delete' : 'blocking/create', { userId: user.id });
						await fetchUser();
					},
				},
				{ type: 'divider' as const },
				{
					text: i18n.ts.reportAbuse,
					icon: 'ti ti-exclamation-circle',
					danger: true,
					action: () => { openReportAbuseModal({ user }); },
				},
			] : []),
		], rect.left, rect.bottom + 6);
	};

	const tabs: PakkiPageHeaderTab[] = [
		{ key: 'home', title: i18n.ts.overview, icon: 'ti ti-home' },
		{ key: 'notes', title: i18n.ts.notes, icon: 'ti ti-pencil' },
		{ key: 'replies', title: i18n.ts.replies, icon: 'ti ti-arrow-back-up' },
		{ key: 'media', title: i18n.ts.withFiles, icon: 'ti ti-photo' },
		...((user && ((isMe || isModerator) || user.publicReactions)) ? [{ key: 'reactions', title: i18n.ts.reaction, icon: 'ti ti-mood-happy' }] : []),
		{ key: 'clips', title: i18n.ts.clips, icon: 'ti ti-paperclip' },
		{ key: 'pages', title: i18n.ts.pages, icon: 'ti ti-file-text' },
		{ key: 'gallery', title: i18n.ts.gallery, icon: 'ti ti-icons' },
		{ key: 'lists', title: i18n.ts.lists, icon: 'ti ti-list' },
		{ key: 'following', title: i18n.ts.following, icon: 'ti ti-users' },
		{ key: 'followers', title: i18n.ts.followers, icon: 'ti ti-users-group' },
		{ key: 'achievements', title: i18n.ts.achievements, icon: 'ti ti-medal' },
		{ key: 'raw', title: 'Raw', icon: 'ti ti-code' },
	];

	const feedEndpoint = noteSubTab === 'featured' ? 'users/featured-notes' : 'users/notes';
	const feedParams = noteSubTab === 'featured'
		? { userId: user?.id }
		: {
			userId: user?.id,
			withRenotes: noteSubTab === 'all',
			withReplies: noteSubTab === 'all',
			withChannelNotes: noteSubTab === 'all',
			withFiles: noteSubTab === 'files',
		};
	const spacerWidth = tab === 'following' || tab === 'followers' || tab === 'pages' || tab === 'gallery' ? '1000px' : '800px';

	return (
		<PageWithHeader
			title={user ? (user.name || `@${user.username}`) : i18n.ts.user}
			subtitle={user ? `@${formatAcct(user)}` : undefined}
			avatar={user}
			tabs={tabs}
			activeTab={tab}
			onChangeTab={(nextTab) => {
				setTab(nextTab);
				navigateTo(userPage(user ?? Misskey.acct.parse(acct), nextTab === 'home' ? undefined : nextTab), { mode: 'replace' });
			}}
		>
			<div className="_spacer" style={{ '--MI_SPACER-w': spacerWidth } as CSSProperties}>
				{loading ? (
					<div className={headerStyles.moreCenter}><Spinner size="md" /></div>
				) : error || !user ? (
					<div className={headerStyles.moreCenter}>
						<button type="button" className={cx('_button', headerStyles.pakkiBtn)} onClick={() => void fetchUser()}>{i18n.ts.retry}</button>
					</div>
				) : tab === 'home' ? (
					<div className="ftskorzw">
						<div className="main _gaps">
							<div className="profile _gaps">
								<div className="main _panel" style={{ position: 'relative', overflow: 'clip' }}>
									<div className={cx('banner-container', styles.bannerContainer)}>
										<div className={cx('banner', styles.banner)} style={user.bannerUrl ? { backgroundImage: `url(${user.bannerUrl})` } : undefined} />
										<div className={cx('fade', styles.fade)} />
										{me && me.id !== user.id && user.isFollowed && (
											<div className={cx('followed', styles.followed)}>{i18n.ts.followsYou}</div>
										)}
										<div className={cx('actions', styles.actions)}>
											<button type="button" className={cx('menu _button', styles.actionMenuBtn)} onClick={openUserMenu}>
												<Icon name="dots" />
											</button>
											{me && me.id !== user.id && (
												<a
													href={`/chat/user/${user.id}`}
													className="dm _button"
													data-pakki-user-dm-button="true"
													title={i18n.ts._chat.chatWithThisUser}
													onClick={(ev) => {
														if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
															ev.preventDefault();
															navigateTo(makeDirectConversationPath([user.id]));
														}
													}}
												>
													<Icon name="messages" />
												</a>
											)}
											{me && me.id !== user.id && <FollowButton user={user} className="koudoku" onUpdated={setUser} />}
										</div>
										<div className={cx('title', styles.title)}>
											<span className={cx('name', styles.titleName)}><UserNameText user={user} /></span>
											<div className={cx('bottom', styles.titleBottom)}>
												<span className="username"><AcctText user={user} detail interactiveHost /></span>
												{user.isLocked && <span><Icon name="lock" /></span>}
												{user.isBot && <span><Icon name="robot" /></span>}
												{me && !editingMemo && !memoText && (
													<button type="button" className={cx('_button', 'add-note-button', styles.addNoteButton)} onClick={() => setEditingMemo(true)}>
														<Icon name="edit" /> {i18n.ts.addMemo}
													</button>
												)}
											</div>
										</div>
									</div>

									<div className={cx('title', styles.mobileTitle)}>
										<UserNameText user={user} />
										<div style={{ fontSize: '0.85em', opacity: 0.75 }}><AcctText user={user} detail interactiveHost /></div>
									</div>

									<Avatar user={user} indicator className={cx('avatar', styles.avatar)} />

									{user.roles && user.roles.length > 0 && (
										<div className={cx('roles', styles.roles)}>
											{user.roles.map((r) => (
												<span key={r.id} className={cx('role', styles.role)} style={r.color ? { borderColor: r.color } : undefined}>
													{r.iconUrl && <img src={r.iconUrl} alt="" style={{ height: '1.1em' }} />}
													<span>{r.name}</span>
												</span>
											))}
										</div>
									)}

									{isModerator && (
										<div className={cx('moderationNote', styles.moderationNote)}>
											{editingModNote || modNote !== '' ? (
												<div className={styles.memoBox} style={{ margin: 0 }}>
													<div className={styles.memoHeading}>{i18n.ts.moderationNote}</div>
													<textarea
														className={styles.memoInput}
														rows={2}
														value={modNote}
														onChange={(ev) => setModNote(ev.target.value)}
														onBlur={() => { void saveModNote(); }}
													/>
												</div>
											) : (
												<button type="button" className={cx('_button', headerStyles.pakkiBtn, headerStyles.pakkiBtnSmall)} onClick={() => setEditingModNote(true)}>
													{i18n.ts.addModerationNote}
												</button>
											)}
										</div>
									)}

									{me && (editingMemo || Boolean(memoText)) && (
										<div className={cx('memo', styles.memoBox)}>
											<div className={styles.memoHeading}>{i18n.ts.memo}</div>
											<textarea
												className={styles.memoInput}
												rows={1}
												value={memoText}
												autoFocus={editingMemo}
												placeholder={i18n.ts.memo}
												onChange={(ev) => setMemoText(ev.target.value)}
												onBlur={() => { void saveMemo(); }}
											/>
										</div>
									)}

									{user.description && (
										<div className={cx('description', styles.description)}>
											<MfmRenderer text={user.description} isNote={false} author={user} />
										</div>
									)}

									<div className={cx('fields system', styles.fields)}>
										{user.location && (
											<dl className={cx('field', styles.fieldRow)}>
												<dt className={cx('name', styles.fieldName)}><Icon name="map-pin" /> {i18n.ts.location}</dt>
												<dd className={cx('value', styles.fieldValue)}>{user.location}</dd>
											</dl>
										)}
										{user.birthday && (
											<dl className={cx('field', styles.fieldRow)}>
												<dt className={cx('name', styles.fieldName)}><Icon name="cake" /> {i18n.ts.birthday}</dt>
												<dd className={cx('value', styles.fieldValue)}>{user.birthday.replace(/-/g, '/')}</dd>
											</dl>
										)}
										<dl className={cx('field', styles.fieldRow)}>
											<dt className={cx('name', styles.fieldName)}><Icon name="calendar" /> {i18n.ts.registeredDate}</dt>
											<dd className={cx('value', styles.fieldValue)}>
												{dateTimeFormat.format(new Date(user.createdAt))} (<TimeText time={user.createdAt} />)
											</dd>
										</dl>
									</div>

									{user.fields && user.fields.length > 0 && (
										<div className={cx('fields', styles.fields)}>
											{user.fields.map((f, idx) => (
												<dl key={idx} className={cx('field', styles.fieldRow)}>
													<dt className={cx('name', styles.fieldName)}><MfmRenderer text={f.name} plain author={user} /></dt>
													<dd className={cx('value', styles.fieldValue)}>
														<MfmRenderer text={f.value} author={user} />
														{user.verifiedLinks?.includes(f.value) && <Icon name="circle-check" className={styles.verifiedLink} />}
													</dd>
												</dl>
											))}
										</div>
									)}

									<div className={cx('status', styles.status)}>
										<a href={userPage(user, 'notes')} className={styles.statusItem} onClick={(ev) => { ev.preventDefault(); setTab('notes'); }}>
											<b className={styles.statusNum}>{formatNumberCount(user.notesCount)}</b>
											<span className={styles.statusLabel}>{i18n.ts.notes}</span>
										</a>
										<a href={userPage(user, 'following')} className={styles.statusItem} onClick={(ev) => { ev.preventDefault(); setTab('following'); }}>
											<b className={styles.statusNum}>{formatNumberCount(user.followingCount)}</b>
											<span className={styles.statusLabel}>{i18n.ts.following}</span>
										</a>
										<a href={userPage(user, 'followers')} className={styles.statusItem} onClick={(ev) => { ev.preventDefault(); setTab('followers'); }}>
											<b className={styles.statusNum}>{formatNumberCount(user.followersCount)}</b>
											<span className={styles.statusLabel}>{i18n.ts.followers}</span>
										</a>
									</div>
								</div>
							</div>

							{user.pinnedNotes && user.pinnedNotes.length > 0 && (
								<div className="contents _gaps">
									<div className="_gaps">
										{user.pinnedNotes.map((pn) => (
											<div key={pn.id} className="content"><NoteCard note={pn} pinned /></div>
										))}
									</div>
								</div>
							)}

							<div>
								<div style={{ padding: 'calc(var(--MI-margin, 16px) / 2) 0', background: 'var(--MI_THEME-bg)' }}>
									<PillTabs
										items={[
											{ key: 'featured', title: i18n.ts.featured },
											{ key: 'notes', title: i18n.ts.notes },
											{ key: 'all', title: i18n.ts.all },
											{ key: 'files', title: i18n.ts.withFiles },
										]}
										activeKey={noteSubTab}
										onChange={(k) => setNoteSubTab(k as typeof noteSubTab)}
									/>
								</div>
								<PaginatedNoteFeed
									endpoint={feedEndpoint}
									params={feedParams}
									withControl
									limit={10}
								/>
							</div>
						</div>
					</div>
				) : tab === 'notes' ? (
					<div className="_gaps">
						<PillTabs
							items={[
								{ key: 'notes', title: i18n.ts.notes },
								{ key: 'all', title: i18n.ts.all },
								{ key: 'files', title: i18n.ts.withFiles },
							]}
							activeKey={noteSubTab === 'featured' ? 'notes' : noteSubTab}
							onChange={(k) => setNoteSubTab(k as typeof noteSubTab)}
						/>
						<PaginatedNoteFeed endpoint={feedEndpoint} params={feedParams} withControl={false} limit={10} />
					</div>
				) : tab === 'replies' ? (
					<PaginatedNoteFeed endpoint="users/notes" params={{ userId: user.id, withReplies: true, withRenotes: false }} withControl={false} limit={10} />
				) : tab === 'media' ? (
					<PaginatedNoteFeed endpoint="users/notes" params={{ userId: user.id, withFiles: true }} withControl={false} limit={10} />
				) : tab === 'following' || tab === 'followers' ? (
					<ProfileFollowTab userId={user.id} kind={tab} />
				) : tab === 'pages' ? (
					<ProfilePagesTab userId={user.id} />
				) : tab === 'gallery' ? (
					<ProfileGalleryTab userId={user.id} />
				) : tab === 'achievements' ? (
					<ProfileAchievementsTab userId={user.id} />
				) : tab === 'clips' ? (
					<div className="_gaps">
						{clips.map((c) => <ClipPreviewCard key={c.id} clip={c} />)}
					</div>
				) : tab === 'lists' ? (
					<div className="_gaps_s">
						{lists.length === 0 ? (
							<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts.nothing}</div>
						) : lists.map((list) => (
							<a
								key={list.id}
								href={`/my/lists/${list.id}`}
								className={cx('_panel')}
								style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '14px 16px' }}
								onClick={(ev) => {
									if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
										ev.preventDefault();
										navigateTo(`/my/lists/${list.id}`);
									}
								}}
							>
								<Icon name="list" />
								<span>{list.name}</span>
							</a>
						))}
					</div>
				) : tab === 'reactions' ? (
					<UserReactionsFeed user={user} />
				) : (
					<pre className={styles.rawCode}>{JSON.stringify(user, null, 2)}</pre>
				)}
			</div>
		</PageWithHeader>
	);
});
