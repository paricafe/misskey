/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { useCallback, useEffect, useState } from 'react';
import { MfmRenderer } from '../components/mfm/MfmRenderer.js';
import { Acct } from '../components/motion/Acct.js';
import { NoteCard } from '../components/note/NoteCard.js';
import { usePakkiCopy, usePakkiOverlay, usePakkiPreferences, usePakkiRouter, usePakkiSession } from '../core/context.js';
import { canDirectMessageUser } from '../core/direct-message.js';
import { appendStaticFlag } from '../core/emojis.js';
import styles from './views.module.scss';
import type { entities } from 'misskey-js';

type ProfileTab = 'notes' | 'replies' | 'media' | 'reactions' | 'clips' | 'pages' | 'following' | 'followers';

function normalizeProfileTab(raw?: string): ProfileTab {
	switch (raw) {
		case 'replies':
		case 'with-replies':
			return 'replies';
		case 'media':
			return 'media';
		case 'reactions':
			return 'reactions';
		case 'clips':
			return 'clips';
		case 'pages':
			return 'pages';
		case 'following':
			return 'following';
		case 'followers':
			return 'followers';
		default:
			return 'notes';
	}
}

export function ProfileView(props: { acct: string; tab?: string }) {
	const { store: session, state: sessionState } = usePakkiSession();
	const { state: prefs } = usePakkiPreferences();
	const { store: router } = usePakkiRouter();
	const { store: overlay } = usePakkiOverlay();
	const { t } = usePakkiCopy();

	const [user, setUser] = useState<entities.UserDetailed | null>(null);
	const [loadingUser, setLoadingUser] = useState(true);
	const [tab, setTab] = useState<ProfileTab>(() => normalizeProfileTab(props.tab));
	const [loadingTab, setLoadingTab] = useState(false);

	const [notes, setNotes] = useState<entities.Note[]>([]);
	const [clips, setClips] = useState<entities.Clip[]>([]);
	const [pages, setPages] = useState<entities.Page[]>([]);
	const [followUsers, setFollowUsers] = useState<entities.UserDetailedNotMe[]>([]);
	const [memoText, setMemoText] = useState('');
	const [savingMemo, setSavingMemo] = useState(false);
	const [followBusy, setFollowBusy] = useState(false);

	useEffect(() => {
		setTab(normalizeProfileTab(props.tab));
	}, [props.tab]);

	useEffect(() => {
		let canceled = false;
		setLoadingUser(true);
		const parsed = Misskey.acct.parse(props.acct);
		void session.getClient().request('users/show', {
			username: parsed.username,
			...(parsed.host ? { host: parsed.host } : {}),
		})
			.then((res) => {
				if (canceled) return;
				setUser(res);
				setMemoText(res.memo ?? '');
			})
			.catch((err) => {
				if (!canceled) {
					setUser(null);
					overlay.toast(err instanceof Error ? err.message : 'User not found', 'error');
				}
			})
			.finally(() => {
				if (!canceled) setLoadingUser(false);
			});
		return () => {
			canceled = true;
		};
	}, [overlay, props.acct, session]);

	useEffect(() => {
		if (!user) return;
		let canceled = false;
		setLoadingTab(true);
		const client = session.getClient();

		if (tab === 'notes' || tab === 'replies' || tab === 'media') {
			void client.request('users/notes', {
				userId: user.id,
				limit: 20,
				withReplies: tab === 'replies',
				withFiles: tab === 'media',
			})
				.then((res) => { if (!canceled) setNotes(res); })
				.catch(() => {})
				.finally(() => { if (!canceled) setLoadingTab(false); });
		} else if (tab === 'reactions') {
			void client.request('users/reactions', { userId: user.id, limit: 20 })
				.then((res) => { if (!canceled) setNotes(res.map((r) => r.note)); })
				.catch(() => {})
				.finally(() => { if (!canceled) setLoadingTab(false); });
		} else if (tab === 'clips') {
			void client.request('users/clips', { userId: user.id, limit: 20 })
				.then((res) => { if (!canceled) setClips(res); })
				.catch(() => {})
				.finally(() => { if (!canceled) setLoadingTab(false); });
		} else if (tab === 'pages') {
			void client.request('users/pages', { userId: user.id, limit: 20 })
				.then((res) => { if (!canceled) setPages(res); })
				.catch(() => {})
				.finally(() => { if (!canceled) setLoadingTab(false); });
		} else {
			const ep = tab === 'following' ? 'users/following' : 'users/followers';
			void client.request(ep, { userId: user.id, limit: 30 })
				.then((res) => {
					if (canceled) return;
					const users = res
						.map((row) => (tab === 'following' ? row.followee : row.follower))
						.filter((u): u is entities.UserDetailedNotMe => u != null);
					setFollowUsers(users);
				})
				.catch(() => {})
				.finally(() => { if (!canceled) setLoadingTab(false); });
		}

		return () => {
			canceled = true;
		};
	}, [session, tab, user]);

	const handleToggleFollow = useCallback(async () => {
		if (!user || followBusy) return;
		if (!sessionState.account) {
			overlay.openSignInDialog();
			return;
		}
		const target = user as entities.UserDetailedNotMe;
		const currentlyActive = Boolean(target.isFollowing || target.hasPendingFollowRequestFromYou);
		setFollowBusy(true);
		try {
			await session.getClient().request(currentlyActive ? 'following/delete' : 'following/create', {
				userId: user.id,
			});
			setUser((prev) => {
				if (!prev) return prev;
				const prevNotMe = prev as entities.UserDetailedNotMe;
				return {
					...prev,
					isFollowing: currentlyActive ? false : !prev.isLocked,
					hasPendingFollowRequestFromYou: currentlyActive ? false : Boolean(prev.isLocked),
					followersCount: Math.max(0, prev.followersCount + (currentlyActive && prevNotMe.isFollowing ? -1 : !currentlyActive && !prev.isLocked ? 1 : 0)),
				};
			});
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Follow action failed', 'error');
		} finally {
			setFollowBusy(false);
		}
	}, [followBusy, overlay, session, sessionState.account, user]);

	const handleSaveMemo = async () => {
		if (!user || savingMemo) return;
		setSavingMemo(true);
		try {
			await session.getClient().request('users/update-memo', {
				userId: user.id,
				memo: memoText.trim() || null,
			});
			overlay.toast(t('profileMemoSave'), 'success');
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Failed', 'error');
		} finally {
			setSavingMemo(false);
		}
	};

	if (loadingUser) return <div className={styles.emptyMsg}>{t('loading')}</div>;
	if (!user) return <div className={styles.emptyMsg}>{t('searchNoResults')}</div>;

	const isMe = sessionState.account?.id === user.id;
	const other = user as entities.UserDetailedNotMe;
	const canDm = !isMe && Boolean(
		sessionState.account && canDirectMessageUser(user, sessionState.account, sessionState.meta.federation),
	);
	const userBasePath = user.host ? `/@${user.username}@${user.host}` : `/@${user.username}`;

	const switchTab = (nextTab: ProfileTab) => {
		setTab(nextTab);
		router.navigate(nextTab === 'notes' ? userBasePath : `${userBasePath}/${nextTab}`, 'replace');
	};

	return (
		<div className={styles.viewRoot} data-pakki-profile-view="true">
			<section className={styles.profileHero}>
				{user.bannerUrl ? (
					<img src={appendStaticFlag(user.bannerUrl, prefs.disableAnimatedImages)} alt="" className={styles.profileBanner} />
				) : (
					<div className={styles.profileBanner} aria-hidden="true" />
				)}

				<div className={styles.profileBody}>
					<div className={styles.profileTopRow}>
						<div className={styles.profileAvatarWrap}>
							<img
								src={appendStaticFlag(user.avatarUrl, prefs.disableAnimatedImages)}
								alt={user.name || user.username}
								className={styles.profileAvatar}
							/>
						</div>

						<div className={styles.profileActions}>
							{isMe ? (
								<button
									type="button"
									className={styles.secondaryActionBtn}
									data-pakki-profile-edit="true"
									onClick={() => router.navigate('/settings/profile', 'push')}
								>
									<i className="ti ti-edit" aria-hidden="true" />
									<span>{t('profileEditSelf')}</span>
								</button>
							) : (
								<>
									{canDm ? (
										<button
											type="button"
											className={styles.secondaryActionBtn}
											data-pakki-profile-dm="true"
											onClick={() => router.navigate(
												user.host
													? `/chat/direct/${encodeURIComponent(user.id)}`
													: `/chat/user/${encodeURIComponent(user.id)}`,
												'push',
											)}
										>
											<i className="ti ti-message" aria-hidden="true" />
											<span>{t('profileMessage')}</span>
										</button>
									) : null}
									<button
										type="button"
										disabled={followBusy}
										data-pakki-profile-follow="true"
										className={other.isFollowing || other.hasPendingFollowRequestFromYou
											? styles.secondaryActionBtn
											: styles.primaryActionBtn}
										onClick={() => void handleToggleFollow()}
									>
										<span>
											{other.isFollowing
												? t('profileFollowingBtn')
												: other.hasPendingFollowRequestFromYou
													? t('profilePendingBtn')
													: t('profileFollow')}
										</span>
									</button>
								</>
							)}
						</div>
					</div>

					<div>
						<h1 className={styles.profileDisplayName}>
							<MfmRenderer text={user.name || user.username} plain nowrap nyaize={false} emojiUrls={user.emojis} />
						</h1>
						<div className={styles.profileBadges}>
							<Acct user={user} detail />
							{other.isFollowed ? <span className={styles.subtleBadge}>{t('profileFollowsYou')}</span> : null}
							{user.isBot ? <span className={styles.subtleBadge}>BOT</span> : null}
							{user.isCat ? <span className={styles.subtleBadge}>CAT</span> : null}
						</div>
					</div>

					{user.description ? (
						<MfmRenderer text={user.description} nyaize="respect" author={user} emojiUrls={user.emojis} />
					) : null}

					{user.fields && user.fields.length > 0 ? (
						<div className={styles.profileFields}>
							{user.fields.map((field, idx) => (
								<div key={`${idx}-${field.name}`} className={styles.profileFieldBox}>
									<div className={styles.profileFieldName}>
										<MfmRenderer text={field.name} plain nowrap nyaize={false} />
									</div>
									<MfmRenderer text={field.value} author={user} emojiUrls={user.emojis} />
								</div>
							))}
						</div>
					) : null}

					<div className={styles.statsBar}>
						<button type="button" className={styles.statBtn} onClick={() => switchTab('notes')}>
							<strong>{user.notesCount}</strong> {t('profileNotes')}
						</button>
						<button type="button" className={styles.statBtn} onClick={() => switchTab('following')}>
							<strong>{user.followingCount}</strong> {t('profileFollowing')}
						</button>
						<button type="button" className={styles.statBtn} onClick={() => switchTab('followers')}>
							<strong>{user.followersCount}</strong> {t('profileFollowers')}
						</button>
					</div>

					{sessionState.account && !isMe ? (
						<div className={styles.memoBox}>
							<input
								type="text"
								className={styles.memoInput}
								placeholder={t('profileMemoPlaceholder')}
								value={memoText}
								onChange={(ev) => setMemoText(ev.target.value)}
							/>
							<button
								type="button"
								disabled={savingMemo}
								className={styles.secondaryActionBtn}
								onClick={() => void handleSaveMemo()}
							>
								{t('profileMemoSave')}
							</button>
						</div>
					) : null}
				</div>
			</section>

			{user.pinnedPage ? (
				<div
					className={styles.pinnedPageCard}
					data-pakki-pinned-page="true"
					onClick={() => router.navigate(`${userBasePath}/pages/${encodeURIComponent(user.pinnedPage!.name)}`, 'push')}
				>
					<span className={styles.subtleBadge}>{t('profilePinnedBadge')} · Page</span>
					<strong>{user.pinnedPage.title}</strong>
					{user.pinnedPage.summary ? <span style={{ fontSize: '0.84rem', color: 'var(--pakki-fg-muted)' }}>{user.pinnedPage.summary}</span> : null}
				</div>
			) : null}

			{tab === 'notes' && user.pinnedNotes && user.pinnedNotes.length > 0 ? (
				<div>
					<div className={styles.pinnedBanner}>
						<i className="ti ti-pinned" aria-hidden="true" />
						<span>{t('profilePinnedBadge')}</span>
					</div>
					{user.pinnedNotes.map((pinned) => <NoteCard key={`pin-${pinned.id}`} note={pinned} />)}
				</div>
			) : null}

			<div className={styles.viewTabStrip}>
				{(['notes', 'replies', 'media', 'reactions', 'clips', 'pages', 'following', 'followers'] as ProfileTab[]).map((key) => {
					const labelKey = key === 'notes'
						? 'profileNotes'
						: key === 'replies'
							? 'profileReplies'
							: key === 'media'
								? 'profileMedia'
								: key === 'reactions'
									? 'profileReactions'
									: key === 'clips'
										? 'profileClips'
										: key === 'pages'
											? 'profilePages'
											: key === 'following'
												? 'profileFollowing'
												: 'profileFollowers';
					return (
						<button
							key={key}
							type="button"
							data-pakki-profile-tab={key}
							className={`${styles.viewTabBtn} ${tab === key ? styles.viewTabBtnActive : ''}`}
							onClick={() => switchTab(key)}
						>
							{t(labelKey)}
						</button>
					);
				})}
			</div>

			{loadingTab ? <div className={styles.emptyMsg}>{t('loading')}</div> : null}

			{!loadingTab && (tab === 'notes' || tab === 'replies' || tab === 'media' || tab === 'reactions') ? (
				notes.length === 0 ? (
					<div className={styles.emptyMsg}>{t('searchNoResults')}</div>
				) : (
					notes.map((n) => <NoteCard key={n.id} note={n} />)
				)
			) : null}

			{!loadingTab && tab === 'clips' ? (
				clips.length === 0 ? (
					<div className={styles.emptyMsg}>{t('searchNoResults')}</div>
				) : (
					clips.map((clip) => (
						<div key={clip.id} className={styles.userRowCard} onClick={() => router.navigate(`/clips/${clip.id}`, 'push')}>
							<div>
								<strong>{clip.name}</strong>
								{clip.description ? <div style={{ fontSize: '0.82rem', color: 'var(--pakki-fg-muted)' }}>{clip.description}</div> : null}
							</div>
							<i className="ti ti-chevron-right" aria-hidden="true" />
						</div>
					))
				)
			) : null}

			{!loadingTab && tab === 'pages' ? (
				pages.length === 0 ? (
					<div className={styles.emptyMsg}>{t('searchNoResults')}</div>
				) : (
					pages.map((page) => (
						<div
							key={page.id}
							className={styles.userRowCard}
							data-pakki-profile-page-item={page.name}
							onClick={() => router.navigate(`${userBasePath}/pages/${encodeURIComponent(page.name)}`, 'push')}
						>
							<div>
								<strong>{page.title}</strong>
								{page.summary ? <div style={{ fontSize: '0.82rem', color: 'var(--pakki-fg-muted)' }}>{page.summary}</div> : null}
							</div>
							<span className={styles.subtleBadge}>{page.likedCount} ♥</span>
						</div>
					))
				)
			) : null}

			{!loadingTab && (tab === 'following' || tab === 'followers') ? (
				followUsers.length === 0 ? (
					<div className={styles.emptyMsg}>{t('searchNoResults')}</div>
				) : (
					followUsers.map((u) => (
						<div
							key={u.id}
							className={styles.userRowCard}
							onClick={() => router.navigate(u.host ? `/@${u.username}@${u.host}` : `/@${u.username}`, 'push')}
						>
							<div className={styles.userRowMain}>
								<img src={u.avatarUrl} alt="" className={styles.userRowAvatar} />
								<div>
									<MfmRenderer text={u.name || u.username} plain nowrap nyaize={false} />
									<div><Acct user={u} interactiveHost={false} /></div>
								</div>
							</div>
						</div>
					))
				)
			) : null}
		</div>
	);
}
