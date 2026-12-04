/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { openDrivePicker, openPostForm, showToast } from '@/core/overlay.js';
import { getAccount } from '@/core/session.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { SwipeableView } from '@/motion/gestures.js';
import { PullToRefresh } from '@/motion/pull-to-refresh.js';
import { NoteCard } from '@/note/NoteCard.js';
import { cx } from '@/shell/h.js';
import { Button, Icon, Input, Select, Spinner, Switch, Tabs, Textarea } from '@/ui/index.js';
import styles from '@/views/features/features.module.scss';
import { PageWithHeader, type PakkiPageHeaderAction } from '@/views/PageWithHeader.js';
import { PaginatedNoteFeed } from '@/views/SharedFeed.js';

type ChannelMode = 'hub' | 'new' | 'detail' | 'edit';
type HubTab = 'featured' | 'followed' | 'favorites' | 'owned' | 'search';

const HUB_TABS = ['featured', 'followed', 'favorites', 'owned', 'search'] as const;

export const ChannelsView = memo(({
	mode: propMode,
	channelId: propChannelId,
}: {
	mode?: ChannelMode;
	channelId?: string;
}) => {
	const me = getAccount();
	const [mode, setMode] = useState<ChannelMode>(propMode ?? (propChannelId ? 'detail' : 'hub'));
	const [activeId, setActiveId] = useState<string | undefined>(propChannelId);
	const [tab, setTab] = useState<HubTab>('featured');
	const [channels, setChannels] = useState<Misskey.entities.Channel[] | null>(null);
	const [searchQuery, setSearchQuery] = useState('');
	const [searchType, setSearchType] = useState<'nameAndDescription' | 'nameOnly'>('nameAndDescription');
	const [detail, setDetail] = useState<Misskey.entities.Channel | null>(null);

	const [name, setName] = useState('');
	const [desc, setDesc] = useState('');
	const [color, setColor] = useState('#86b300');
	const [bannerId, setBannerId] = useState<string | null>(null);
	const [bannerUrl, setBannerUrl] = useState<string | null>(null);
	const [isSensitive, setIsSensitive] = useState(false);
	const [allowExternal, setAllowExternal] = useState(true);
	const [isArchived, setIsArchived] = useState(false);
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		setMode(propMode ?? (propChannelId ? 'detail' : 'hub'));
		setActiveId(propChannelId);
	}, [propChannelId, propMode]);

	const syncFormFromChannel = useCallback((ch: Misskey.entities.Channel | null) => {
		setName(ch?.name ?? '');
		setDesc(ch?.description ?? '');
		setColor(ch?.color || '#86b300');
		setBannerId(ch?.bannerId ?? null);
		setBannerUrl(ch?.bannerUrl ?? null);
		setIsSensitive(Boolean(ch?.isSensitive));
		setAllowExternal(ch?.allowRenoteToExternal ?? true);
		setIsArchived(Boolean(ch?.isArchived));
	}, []);

	const loadHub = useCallback(async () => {
		if (tab === 'search') {
			if (!searchQuery.trim()) {
				setChannels([]);
				return;
			}
			const res = await pakkiApi<Misskey.entities.Channel[]>('channels/search', {
				query: searchQuery.trim(),
				type: searchType,
				limit: 20,
			}).catch(() => []);
			setChannels(Array.isArray(res) ? res : []);
			return;
		}
		const ep = tab === 'followed'
			? 'channels/followed'
			: tab === 'favorites'
				? 'channels/my-favorites'
				: tab === 'owned'
					? 'channels/owned'
					: 'channels/featured';
		const res = await pakkiApi<Misskey.entities.Channel[]>(ep, ep === 'channels/featured' || ep === 'channels/my-favorites' ? {} : { limit: 20 }).catch(() => []);
		setChannels(Array.isArray(res) ? res : []);
	}, [searchQuery, searchType, tab]);

	const loadDetail = useCallback(async () => {
		if (!activeId) return;
		const ch = await pakkiApi<Misskey.entities.Channel>('channels/show', { channelId: activeId }).catch(() => null);
		setDetail(ch);
		if (mode === 'edit') syncFormFromChannel(ch);
	}, [activeId, mode, syncFormFromChannel]);

	useEffect(() => {
		if (mode === 'hub') {
			setChannels(null);
			void loadHub();
		} else if (mode === 'new') {
			syncFormFromChannel(null);
		} else {
			void loadDetail();
		}
	}, [loadDetail, loadHub, mode, syncFormFromChannel]);

	const pickBanner = async () => {
		const picked = await openDrivePicker(false);
		const file = picked[0];
		if (!file) return;
		setBannerId(file.id);
		setBannerUrl(file.url);
	};

	const saveChannel = async () => {
		if (!name.trim() || saving) return;
		setSaving(true);
		try {
			if (mode === 'edit' && activeId) {
				const updated = await pakkiApi<Misskey.entities.Channel>('channels/update', {
					channelId: activeId,
					name: name.trim(),
					description: desc.trim() || null,
					bannerId,
					color,
					isSensitive,
					allowRenoteToExternal: allowExternal,
					isArchived,
				});
				setDetail(updated);
				setMode('detail');
			} else {
				const created = await pakkiApi<Misskey.entities.Channel>('channels/create', {
					name: name.trim(),
					description: desc.trim() || null,
					bannerId,
					color,
					isSensitive,
					allowRenoteToExternal: allowExternal,
				});
				setDetail(created);
				setActiveId(created.id);
				setMode('detail');
			}
			showToast(i18n.ts.saved);
		} catch (err) {
			showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		} finally {
			setSaving(false);
		}
	};

	const toggleFollow = async () => {
		if (!detail || !me) return;
		const next = !detail.isFollowing;
		await pakkiApi(next ? 'channels/follow' : 'channels/unfollow', { channelId: detail.id });
		setDetail({
			...detail,
			isFollowing: next,
			usersCount: Math.max(0, detail.usersCount + (next ? 1 : -1)),
		});
	};

	const toggleFavorite = async () => {
		if (!detail || !me) return;
		const next = !detail.isFavorited;
		await pakkiApi(next ? 'channels/favorite' : 'channels/unfavorite', { channelId: detail.id });
		setDetail({ ...detail, isFavorited: next });
		showToast(next ? i18n.ts.favorite : i18n.ts.unfavorite);
	};

	const actions: PakkiPageHeaderAction[] = mode === 'hub' && me
		? [{ icon: 'plus', text: tr(i18n.ts._channel?.create, 'Create channel'), handler: () => setMode('new') }]
		: mode === 'detail' && detail
			? [
				...(me ? [{
					icon: 'pencil',
					text: tr(i18n.ts.postToTheChannel, 'Post'),
					highlighted: true,
					handler: () => openPostForm({ channel: detail }),
				}] : []),
				...(me && me.id === detail.userId ? [{
					icon: 'edit',
					text: i18n.ts.edit,
					handler: () => {
						syncFormFromChannel(detail);
						setMode('edit');
					},
				}] : []),
			]
			: [];

	const title = mode === 'new'
		? tr(i18n.ts._channel?.create, 'Create channel')
		: mode === 'edit'
			? tr(i18n.ts._channel?.edit, 'Edit channel')
			: mode === 'detail' && detail
				? detail.name
				: tr(i18n.ts.channel, 'Channels');

	return (
		<PageWithHeader title={title} icon="device-tv" actions={actions}>
			<PullToRefresh onRefresh={mode === 'hub' ? loadHub : loadDetail}>
				<div className="_spacer" style={{ '--MI_SPACER-w': '860px' } as CSSProperties}>
					{mode === 'new' || mode === 'edit' ? (
						<div className={styles.stack}>
							<Input value={name} onChange={setName} label={i18n.ts.name} />
							<Textarea value={desc} onChange={setDesc} label={i18n.ts.description} />
							<div className={styles.row}>
								<label className={styles.row}>
									<span style={{ fontWeight: 600, fontSize: '0.88rem' }}>{i18n.ts.color}</span>
									<input type="color" value={color} onChange={(ev) => setColor(ev.target.value)} />
								</label>
								<Button size="sm" icon="photo" onClick={() => void pickBanner()}>
									{tr(i18n.ts._channel?.setBanner, 'Set banner')}
								</Button>
								{bannerId && (
									<Button size="sm" variant="ghost" icon="x" onClick={() => { setBannerId(null); setBannerUrl(null); }}>
										{tr(i18n.ts._channel?.removeBanner, 'Remove banner')}
									</Button>
								)}
							</div>
							{bannerUrl && <img src={bannerUrl} alt="" className={styles.channelBanner} />}
							<div className={cx(styles.card, styles.stackSm)}>
								<Switch checked={isSensitive} onChange={setIsSensitive} label={i18n.ts.sensitive} />
								<Switch
									checked={allowExternal}
									onChange={setAllowExternal}
									label={tr(i18n.ts._channel?.allowRenoteToExternal, 'Allow external renotes')}
								/>
								{mode === 'edit' && <Switch checked={isArchived} onChange={setIsArchived} label="Archived" />}
							</div>
							<div className={styles.rowBetween}>
								<Button onClick={() => setMode(activeId ? 'detail' : 'hub')}>{i18n.ts.cancel}</Button>
								<Button variant="primary" icon="check" loading={saving} disabled={!name.trim()} onClick={() => void saveChannel()}>
									{i18n.ts.save}
								</Button>
							</div>
						</div>
					) : mode === 'detail' ? (
						!detail ? (
							<div className={styles.centerBox}><Spinner size="md" inline /></div>
						) : (
							<div className={styles.stack}>
								<div className={styles.channelHero}>
									{detail.bannerUrl && <img src={detail.bannerUrl} alt="" className={styles.channelHeroBanner} />}
									<div className={styles.channelStripe} style={{ background: detail.color || 'var(--MI_THEME-accent)' }} />
									<div className={styles.rowBetween} style={{ marginTop: '12px' }}>
										<div>
											<h2 style={{ margin: '0 0 4px' }}>{detail.name}</h2>
											<div className={styles.row}>
												<span className={styles.badgePill}>
													<Icon name="users" size={13} />
													{detail.usersCount}
												</span>
												<span className={styles.badgePill}>
													<Icon name="note" size={13} />
													{detail.notesCount}
												</span>
												{detail.isSensitive && <span className={styles.badgePill}>NSFW</span>}
											</div>
										</div>
										<div className={styles.row}>
											<Button size="sm" icon="arrow-left" onClick={() => { setActiveId(undefined); setMode('hub'); }}>
												{tr(i18n.ts.channel, 'Channels')}
											</Button>
											{me && (
												<>
													<Button
														size="sm"
														variant={detail.isFollowing ? 'default' : 'primary'}
														icon={detail.isFollowing ? 'check' : 'plus'}
														onClick={() => void toggleFollow()}
													>
														{detail.isFollowing ? i18n.ts.following : i18n.ts.follow}
													</Button>
													<Button
														size="sm"
														variant={detail.isFavorited ? 'primary' : 'default'}
														icon="star"
														onClick={() => void toggleFavorite()}
													>
														{detail.isFavorited ? i18n.ts.unfavorite : i18n.ts.favorite}
													</Button>
													<Button size="sm" variant="primary" icon="pencil" onClick={() => openPostForm({ channel: detail })}>
														{tr(i18n.ts.postToTheChannel, 'Post')}
													</Button>
												</>
											)}
										</div>
									</div>
									{detail.description && (
										<div style={{ marginTop: '12px' }}>
											<MfmRenderer text={detail.description} />
										</div>
									)}
								</div>

								{detail.pinnedNotes && detail.pinnedNotes.length > 0 && (
									<div className={styles.stackSm}>
										{detail.pinnedNotes.map((n) => <NoteCard key={n.id} note={n} pinned />)}
									</div>
								)}

								<PaginatedNoteFeed endpoint="channels/timeline" params={{ channelId: detail.id }} limit={15} />
							</div>
						)
					) : (
						<div className={styles.stack}>
							<Tabs
								value={tab}
								onChange={setTab}
								items={[
									{ key: 'featured', label: tr(i18n.ts._channel?.featured, i18n.ts.featured), icon: 'flame' },
									...(me ? [
										{ key: 'followed' as const, label: tr(i18n.ts._channel?.following, i18n.ts.following), icon: 'check' },
										{ key: 'favorites' as const, label: i18n.ts.favorites, icon: 'star' },
										{ key: 'owned' as const, label: tr(i18n.ts._channel?.owned, 'Owned'), icon: 'user' },
									] : []),
									{ key: 'search', label: i18n.ts.search, icon: 'search' },
								]}
							/>

							{tab === 'search' && (
								<form
									className={styles.row}
									onSubmit={(ev) => {
										ev.preventDefault();
										void loadHub();
									}}
								>
									<div style={{ flex: 1 }}>
										<Input value={searchQuery} onChange={setSearchQuery} placeholder={i18n.ts.search} icon="search" clearable />
									</div>
									<Select
										value={searchType}
										onChange={(v) => setSearchType(v as typeof searchType)}
										options={[
											{ value: 'nameAndDescription', label: tr(i18n.ts._channel?.nameAndDescription, 'Name & desc') },
											{ value: 'nameOnly', label: tr(i18n.ts._channel?.nameOnly, 'Name only') },
										]}
									/>
									<Button type="submit" variant="primary" icon="search">
										{i18n.ts.search}
									</Button>
								</form>
							)}

							<SwipeableView tabs={HUB_TABS} activeTab={tab} onChangeTab={setTab}>
								{channels == null ? (
									<div className={styles.centerBox}><Spinner size="md" inline /></div>
								) : channels.length === 0 ? (
									<div className={styles.centerBox}>
										<Icon name="device-tv" size={28} />
										<span>{i18n.ts.nothing}</span>
									</div>
								) : (
									<div className={styles.galleryGrid}>
										{channels.map((ch) => (
											<div
												key={ch.id}
												className={cx(styles.card, styles.cardClickable)}
												onClick={() => {
													setDetail(ch);
													setActiveId(ch.id);
													setMode('detail');
												}}
											>
												{ch.bannerUrl && <img src={ch.bannerUrl} alt="" className={styles.channelBanner} />}
												<div className={styles.channelStripe} style={{ background: ch.color || 'var(--MI_THEME-accent)' }} />
												<b>{ch.name}</b>
												{ch.description && (
													<div style={{ fontSize: '0.84rem', color: 'var(--pakki-fg-muted)' }}>
														<MfmRenderer text={ch.description.slice(0, 140)} plain />
													</div>
												)}
												<div className={styles.row}>
													<span className={styles.badgePill}><Icon name="users" size={12} /> {ch.usersCount}</span>
													<span className={styles.badgePill}><Icon name="note" size={12} /> {ch.notesCount}</span>
												</div>
											</div>
										))}
									</div>
								)}
							</SwipeableView>
						</div>
					)}
				</div>
			</PullToRefresh>
		</PageWithHeader>
	);
});
