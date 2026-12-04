/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import * as Misskey from 'misskey-js';
import { url as localUrl } from '@@/js/config.js';
import { dateTimeFormat } from '@@/js/intl-const.js';
import { acct as formatAcct, userPage } from '@@/js/user.js';
import { pakkiApi } from '@/core/api.js';
import { canDirectMessageUser, makeDirectConversationPath } from '@/core/direct-message.js';
import { i18n } from '@/core/i18n.js';
import { openContextMenu, openPostForm, showToast } from '@/core/overlay.js';
import { copyToClipboard } from '@/core/pakki-copy.js';
import { usePref } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { getAccount, getInstance } from '@/core/session.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { SwipeableView } from '@/motion/gestures.js';
import { NoteCard } from '@/note/NoteCard.js';
import { formatNumberCount } from '@/note/note-helpers.js';
import { AcctText, Avatar, TimeText, UserNameText } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import { Button, Icon, Spinner } from '@/ui/index.js';
import { useAutosizeTextarea } from '@/ui/use-autosize-textarea.js';
import {
	ProfileFollowTab,
	openAddToListModal,
} from '@/views/features/ProfileExtras.js';
import { openReportAbuseModal } from '@/views/features/ReportAbuseModal.js';
import headerStyles from '@/views/page-header.module.scss';
import { PageWithHeader, PillTabs, type PakkiPageHeaderTab } from '@/views/PageWithHeader.js';
import styles from '@/views/profile.module.scss';
import { PaginatedNoteFeed, UserReactionsFeed } from '@/views/SharedFeed.js';
import { ClipPreviewCard, FollowButton } from '@/views/UserCards.js';

const EXCLUDED_PROFILE_TABS = new Set(['files', 'activity', 'media', 'pages', 'gallery', 'achievements', 'flashs']);

function normalizeProfileTab(rawTab?: string): string {
	if (!rawTab || EXCLUDED_PROFILE_TABS.has(rawTab)) return 'home';
	return rawTab;
}

export const ProfileView = memo(({ acct, initialTab }: { acct: string; initialTab?: string }) => {
	const [user, setUser] = useState<Misskey.entities.UserDetailed | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);
	const [tab, setTab] = useState(() => normalizeProfileTab(initialTab));
	const [noteSubTab, setNoteSubTab] = useState<'featured' | 'notes' | 'all' | 'files'>('all');
	const [clips, setClips] = useState<Misskey.entities.Clip[] | null>(null);
	const [lists, setLists] = useState<Misskey.entities.UserList[] | null>(null);
	const [memoText, setMemoText] = useState('');
	const [editingMemo, setEditingMemo] = useState(false);
	const [savingMemo, setSavingMemo] = useState(false);
	const [modNote, setModNote] = useState('');
	const [editingModNote, setEditingModNote] = useState(false);
	const [savingModNote, setSavingModNote] = useState(false);
	const memoRef = useRef<HTMLTextAreaElement | null>(null);
	const modNoteRef = useRef<HTMLTextAreaElement | null>(null);

	useEffect(() => {
		setTab(normalizeProfileTab(initialTab));
	}, [initialTab]);

	useEffect(() => {
		if (tab === 'notes' && noteSubTab === 'featured') {
			setNoteSubTab('notes');
		}
	}, [noteSubTab, tab]);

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
		let cancelled = false;
		if (tab === 'clips') {
			setClips(null);
			void pakkiApi<Misskey.entities.Clip[]>('users/clips', { userId: user.id, limit: 30 })
				.then((res) => { if (!cancelled) setClips(Array.isArray(res) ? res : []); })
				.catch(() => { if (!cancelled) setClips([]); });
		} else if (tab === 'lists') {
			setLists(null);
			void pakkiApi<Misskey.entities.UserList[]>('users/lists/list', { userId: user.id })
				.then((res) => { if (!cancelled) setLists(Array.isArray(res) ? res : []); })
				.catch(() => { if (!cancelled) setLists([]); });
		}
		return () => { cancelled = true; };
	}, [tab, user]);

	const me = getAccount();
	const isMe = Boolean(me && user && me.id === user.id);
	const isModerator = Boolean(me && (me.isAdmin || me.isModerator));
	const canDirectMessage = Boolean(user && canDirectMessageUser(user, me, getInstance().federation));
	const enableHorizontalSwipe = usePref('enableHorizontalSwipe');

	useAutosizeTextarea(memoRef, memoText, {
		enabled: Boolean(me && (editingMemo || memoText)),
		minHeight: 34,
		maxHeight: 240,
	});
	useAutosizeTextarea(modNoteRef, modNote, {
		enabled: Boolean(isModerator && (editingModNote || modNote !== '')),
		minHeight: 44,
		maxHeight: 280,
	});

	const saveMemo = async () => {
		if (!user || !me || savingMemo) return;
		setSavingMemo(true);
		try {
			const nextVal = memoText.trim() || null;
			await pakkiApi('users/update-memo', { userId: user.id, memo: nextVal });
			setUser((prev) => (prev ? { ...prev, memo: nextVal } : prev));
			setMemoText(nextVal ?? '');
			setEditingMemo(false);
			showToast(i18n.ts.saved, 'success');
		} catch (err) {
			showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		} finally {
			setSavingMemo(false);
		}
	};

	const cancelMemo = () => {
		setMemoText(user?.memo ?? '');
		setEditingMemo(false);
	};

	const saveModNote = async () => {
		if (!user || !isModerator || savingModNote) return;
		setSavingModNote(true);
		try {
			await pakkiApi('admin/update-user-note', { userId: user.id, text: modNote });
			setUser((prev) => (prev ? { ...prev, moderationNote: modNote } : prev));
			setEditingModNote(false);
			showToast(i18n.ts.saved, 'success');
		} catch (err) {
			showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		} finally {
			setSavingModNote(false);
		}
	};

	const cancelModNote = () => {
		setModNote(user?.moderationNote ?? '');
		setEditingModNote(false);
	};

	const openUserMenu = (ev: React.MouseEvent<HTMLButtonElement>) => {
		if (!user) return;
		const rect = ev.currentTarget.getBoundingClientRect();
		const fullAcct = `@${formatAcct(user)}`;
		const profileUrl = `${localUrl}${userPage(user)}`;
		openContextMenu([
			{
				text: i18n.ts.mention,
				icon: 'ti ti-at',
				action: () => { openPostForm({ mentionUsers: [user] }); },
			},
			...(canDirectMessageUser(user, me, getInstance().federation) ? [{
				text: i18n.ts._chat.chatWithThisUser,
				icon: 'ti ti-messages',
				action: () => { navigateTo(makeDirectConversationPath([user.id])); },
			}] : []),
			{
				text: i18n.ts.copyUsername,
				icon: 'ti ti-copy',
				action: () => {
					copyToClipboard(fullAcct);
					showToast(i18n.ts.copiedToClipboard);
				},
			},
			{
				text: i18n.ts.copyLink,
				icon: 'ti ti-link',
				action: () => {
					copyToClipboard(profileUrl);
					showToast(i18n.ts.copiedToClipboard);
				},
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
						try {
							await pakkiApi(user.isMuted ? 'mute/delete' : 'mute/create', { userId: user.id });
							await fetchUser();
						} catch (err) {
							showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
						}
					},
				},
				{
					text: user.isRenoteMuted ? `${i18n.ts.renoteMute}: ${i18n.ts.clear}` : i18n.ts.renoteMute,
					icon: 'ti ti-repeat-off',
					action: async () => {
						try {
							await pakkiApi(user.isRenoteMuted ? 'renote-mute/delete' : 'renote-mute/create', { userId: user.id });
							await fetchUser();
						} catch (err) {
							showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
						}
					},
				},
				{
					text: user.isBlocking ? i18n.ts.unblock : i18n.ts.block,
					icon: 'ti ti-ban',
					danger: !user.isBlocking,
					action: async () => {
						try {
							await pakkiApi(user.isBlocking ? 'blocking/delete' : 'blocking/create', { userId: user.id });
							await fetchUser();
						} catch (err) {
							showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
						}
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

	const showReactionsTab = Boolean(user && ((isMe || isModerator) || user.publicReactions));
	const tabs = useMemo<PakkiPageHeaderTab[]>(() => [
		{ key: 'home', title: i18n.ts.overview, icon: 'ti ti-home' },
		{ key: 'notes', title: i18n.ts.notes, icon: 'ti ti-pencil' },
		{ key: 'replies', title: i18n.ts.replies, icon: 'ti ti-arrow-back-up' },
		...(showReactionsTab ? [{ key: 'reactions', title: i18n.ts.reaction, icon: 'ti ti-mood-happy' }] : []),
		{ key: 'clips', title: i18n.ts.clips, icon: 'ti ti-paperclip' },
		{ key: 'lists', title: i18n.ts.lists, icon: 'ti ti-list' },
		{ key: 'following', title: i18n.ts.following, icon: 'ti ti-users' },
		{ key: 'followers', title: i18n.ts.followers, icon: 'ti ti-users-group' },
		{ key: 'raw', title: 'Raw', icon: 'ti ti-code' },
	], [showReactionsTab]);
	const tabKeys = useMemo(() => tabs.map((t) => t.key), [tabs]);

	const effectiveNoteSubTab = tab === 'notes' && noteSubTab === 'featured' ? 'notes' : noteSubTab;
	const feedEndpoint = effectiveNoteSubTab === 'featured' ? 'users/featured-notes' : 'users/notes';
	const feedParams = effectiveNoteSubTab === 'featured'
		? { userId: user?.id }
		: {
			userId: user?.id,
			withRenotes: effectiveNoteSubTab === 'all',
			withReplies: effectiveNoteSubTab === 'all',
			withChannelNotes: effectiveNoteSubTab === 'all',
			withFiles: effectiveNoteSubTab === 'files',
		};
	const spacerWidth = tab === 'following' || tab === 'followers' ? '1000px' : '800px';
	const memoDirty = memoText !== (user?.memo ?? '');
	const modNoteDirty = modNote !== (user?.moderationNote ?? '');

	const switchProfileTab = (nextTab: string) => {
		if (nextTab === 'notes' && noteSubTab === 'featured') {
			setNoteSubTab('notes');
		}
		setTab(nextTab);
		navigateTo(userPage(user ?? Misskey.acct.parse(acct), nextTab === 'home' ? undefined : nextTab), { mode: 'replace' });
	};

	return (
		<PageWithHeader
			title={user ? (user.name || `@${user.username}`) : i18n.ts.user}
			subtitle={user ? `@${formatAcct(user)}` : undefined}
			avatar={user}
			hideTitleOnDesktop
			tabs={tabs}
			activeTab={tab}
			onChangeTab={switchProfileTab}
		>
			<div className="_spacer" style={{ '--MI_SPACER-w': spacerWidth } as CSSProperties}>
				{loading ? (
					<div className={headerStyles.moreCenter}><Spinner size="md" /></div>
				) : error || !user ? (
					<div className={headerStyles.moreCenter}>
						<button type="button" className={cx('_button', headerStyles.pakkiBtn)} onClick={() => void fetchUser()}>{i18n.ts.retry}</button>
					</div>
				) : (
					<SwipeableView
						tabs={tabKeys}
						activeTab={tab}
						enabled={enableHorizontalSwipe}
						onChangeTab={switchProfileTab}
					>
						{tab === 'home' ? (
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
											<button
												type="button"
												aria-label={i18n.ts.menu}
												className={cx('menu _button', styles.actionMenuBtn)}
												onClick={openUserMenu}
											>
												<Icon name="dots" />
											</button>
											{isMe && (
												<a
													href="/settings/profile"
													className={cx('_button', styles.editProfileBtn)}
													onClick={(ev) => {
														if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
															ev.preventDefault();
															navigateTo('/settings/profile');
														}
													}}
												>
													<Icon name="edit" size={15} />
													<span>{i18n.ts.editProfile}</span>
												</a>
											)}
											{canDirectMessage && (
												<a
													href={makeDirectConversationPath([user.id])}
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
												{user.isLocked && <span title={i18n.ts.makeFollowManuallyApprove}><Icon name="lock" /></span>}
												{user.isBot && <span title={i18n.ts.flagAsBot}><Icon name="robot" /></span>}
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
										<div className={styles.mobileMeta}>
											<AcctText user={user} detail interactiveHost />
											{user.isLocked && <span title={i18n.ts.makeFollowManuallyApprove}><Icon name="lock" size={14} /></span>}
											{user.isBot && <span title={i18n.ts.flagAsBot}><Icon name="robot" size={14} /></span>}
											{me && !editingMemo && !memoText && (
												<button type="button" className={cx('_button', 'add-note-button', styles.mobileAddNoteButton)} onClick={() => setEditingMemo(true)}>
													<Icon name="edit" size={13} /> {i18n.ts.addMemo}
												</button>
											)}
										</div>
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
														ref={modNoteRef}
														className={styles.memoInput}
														rows={2}
														value={modNote}
														autoFocus={editingModNote}
														onFocus={() => setEditingModNote(true)}
														onChange={(ev) => setModNote(ev.target.value)}
													/>
													{(editingModNote || modNoteDirty) && (
														<div className={styles.memoActions}>
															<Button size="sm" variant="ghost" disabled={savingModNote} onClick={cancelModNote}>
																{i18n.ts.cancel}
															</Button>
															<Button size="sm" variant="primary" icon="check" loading={savingModNote} onClick={() => void saveModNote()}>
																{i18n.ts.save}
															</Button>
														</div>
													)}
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
												ref={memoRef}
												className={styles.memoInput}
												rows={1}
												value={memoText}
												autoFocus={editingMemo}
												placeholder={i18n.ts.memo}
												onFocus={() => setEditingMemo(true)}
												onChange={(ev) => setMemoText(ev.target.value)}
											/>
											{(editingMemo || memoDirty) && (
												<div className={styles.memoActions}>
													<Button size="sm" variant="ghost" disabled={savingMemo} onClick={cancelMemo}>
														{i18n.ts.cancel}
													</Button>
													<Button size="sm" variant="primary" icon="check" loading={savingMemo} onClick={() => void saveMemo()}>
														{i18n.ts.save}
													</Button>
												</div>
											)}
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
										<a href={userPage(user, 'notes')} className={styles.statusItem} onClick={(ev) => { ev.preventDefault(); switchProfileTab('notes'); }}>
											<b className={styles.statusNum}>{formatNumberCount(user.notesCount)}</b>
											<span className={styles.statusLabel}>{i18n.ts.notes}</span>
										</a>
										<a href={userPage(user, 'following')} className={styles.statusItem} onClick={(ev) => { ev.preventDefault(); switchProfileTab('following'); }}>
											<b className={styles.statusNum}>{formatNumberCount(user.followingCount)}</b>
											<span className={styles.statusLabel}>{i18n.ts.following}</span>
										</a>
										<a href={userPage(user, 'followers')} className={styles.statusItem} onClick={(ev) => { ev.preventDefault(); switchProfileTab('followers'); }}>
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
				) : tab === 'following' || tab === 'followers' ? (
					<ProfileFollowTab userId={user.id} kind={tab} />
				) : tab === 'clips' ? (
					clips == null ? (
						<div className={headerStyles.moreCenter}><Spinner size="md" /></div>
					) : clips.length === 0 ? (
						<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts.nothing}</div>
					) : (
						<div className="_gaps">
							{clips.map((c) => <ClipPreviewCard key={c.id} clip={c} />)}
						</div>
					)
				) : tab === 'lists' ? (
					lists == null ? (
						<div className={headerStyles.moreCenter}><Spinner size="md" /></div>
					) : (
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
					)
				) : tab === 'reactions' ? (
					<UserReactionsFeed user={user} />
				) : (
					<pre className={styles.rawCode}>{JSON.stringify(user, null, 2)}</pre>
				)}
					</SwipeableView>
				)}
			</div>
		</PageWithHeader>
	);
});
