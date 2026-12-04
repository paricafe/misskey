/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { openUserPicker, showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { useSession } from '@/core/session.js';
import { Avatar, TimeText, UserNameText } from '@/note/Primitives.js';
import { Button, SectionCard, Tabs } from '@/ui/index.js';
import { CenterLoading, normalizeApiError } from '@/views/settings/helpers.js';
import styles from '@/views/settings/settings.module.scss';

type MuteBlockTab = 'muting' | 'blocking';

export const MuteBlockSection = memo(() => {
	const { account: me } = useSession();
	const [tab, setTab] = useState<MuteBlockTab>('muting');
	const [mutes, setMutes] = useState<Misskey.entities.Muting[]>([]);
	const [blocks, setBlocks] = useState<Misskey.entities.Blocking[]>([]);
	const [loading, setLoading] = useState(true);
	const [busy, setBusy] = useState(false);

	const loadLists = useCallback(async () => {
		setLoading(true);
		try {
			const [muteRes, blockRes] = await Promise.all([
				pakkiApi<Misskey.entities.Muting[]>('mute/list', { limit: 100 }),
				pakkiApi<Misskey.entities.Blocking[]>('blocking/list', { limit: 100 }),
			]);
			setMutes(Array.isArray(muteRes) ? muteRes : []);
			setBlocks(Array.isArray(blockRes) ? blockRes : []);
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		if (!me) return;
		void loadLists();
	}, [me?.id, loadLists]);

	if (!me) return null;

	const addTargetUser = async () => {
		const picked = await openUserPicker();
		if (!picked) return;
		setBusy(true);
		try {
			await pakkiApi(tab === 'muting' ? 'mute/create' : 'blocking/create', { userId: picked.id });
			showToast(
				tab === 'muting'
					? pk('已隐藏该用户', 'User muted', 'ユーザーをミュートしました')
					: pk('已屏蔽该用户', 'User blocked', 'ユーザーをブロックしました'),
				'success',
			);
			await loadLists();
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusy(false);
		}
	};

	const removeItem = async (kind: MuteBlockTab, userId: string) => {
		setBusy(true);
		try {
			await pakkiApi(kind === 'muting' ? 'mute/delete' : 'blocking/delete', { userId });
			if (kind === 'muting') {
				setMutes((prev) => prev.filter((item) => item.muteeId !== userId));
			} else {
				setBlocks((prev) => prev.filter((item) => item.blockeeId !== userId));
			}
			showToast(pk('已移除', 'Removed', '解除しました'), 'info');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className={styles.stack}>
			<Tabs<MuteBlockTab>
				value={tab}
				onChange={setTab}
				items={[
					{ key: 'muting', label: tr(i18n.ts.mutedUsers, 'Muted Users'), icon: 'volume-off', badge: mutes.length },
					{ key: 'blocking', label: tr(i18n.ts.blockedUsers, 'Blocked Users'), icon: 'ban', badge: blocks.length },
				]}
			/>

			<SectionCard
				title={tab === 'muting' ? tr(i18n.ts.mutedUsers, 'Muted Users') : tr(i18n.ts.blockedUsers, 'Blocked Users')}
				icon={tab === 'muting' ? 'volume-off' : 'ban'}
				actions={(
					<div className={styles.row}>
						<Button size="sm" icon="refresh" onClick={() => void loadLists()}>
							{tr(i18n.ts.reload, 'Refresh')}
						</Button>
						<Button size="sm" variant="primary" icon="user-plus" disabled={busy} onClick={() => void addTargetUser()}>
							{tab === 'muting' ? tr(i18n.ts.mute, 'Mute User') : tr(i18n.ts.block, 'Block User')}
						</Button>
					</div>
				)}
			>
				{loading ? (
					<CenterLoading />
				) : tab === 'muting' ? (
					mutes.length === 0 ? (
						<span className={styles.mutedText}>
							{pk('没有已隐藏的用户。', 'No muted users.', 'ミュート中のユーザーはいません。')}
						</span>
					) : (
						<div className={styles.stackSm}>
							{mutes.map((item) => (
								<div key={item.id} className={styles.listCard}>
									<div className={styles.listRow}>
										<Avatar user={item.mutee} link className={styles.smallAvatar} />
										<div className={styles.listRowMeta}>
											<span className={styles.listRowTitle}>
												<UserNameText user={item.mutee} />
											</span>
											<span className={styles.listRowSub}>
												@{item.mutee.username}{item.mutee.host ? `@${item.mutee.host}` : ''}
												{item.expiresAt ? <> · {pk('到期时间', 'Expires', '期限')} <TimeText time={item.expiresAt} mode="relative" /></> : ''}
											</span>
										</div>
										<Button
											size="sm"
											variant="danger"
											icon="x"
											disabled={busy}
											onClick={() => void removeItem('muting', item.muteeId)}
										>
											{tr(i18n.ts.unmute, 'Unmute')}
										</Button>
									</div>
								</div>
							))}
						</div>
					)
				) : blocks.length === 0 ? (
					<span className={styles.mutedText}>
						{pk('没有已屏蔽的用户。', 'No blocked users.', 'ブロック中のユーザーはいません。')}
					</span>
				) : (
					<div className={styles.stackSm}>
						{blocks.map((item) => (
							<div key={item.id} className={styles.listCard}>
								<div className={styles.listRow}>
									<Avatar user={item.blockee} link className={styles.smallAvatar} />
									<div className={styles.listRowMeta}>
										<span className={styles.listRowTitle}>
											<UserNameText user={item.blockee} />
										</span>
										<span className={styles.listRowSub}>
											@{item.blockee.username}{item.blockee.host ? `@${item.blockee.host}` : ''}
										</span>
									</div>
									<Button
										size="sm"
										variant="danger"
										icon="x"
										disabled={busy}
										onClick={() => void removeItem('blocking', item.blockeeId)}
									>
										{tr(i18n.ts.unblock, 'Unblock')}
									</Button>
								</div>
							</div>
						))}
					</div>
				)}
			</SectionCard>
		</div>
	);
});

export const RenoteMuteSection = memo(() => {
	const { account: me } = useSession();
	const [items, setItems] = useState<Misskey.entities.RenoteMuting[]>([]);
	const [loading, setLoading] = useState(true);
	const [busy, setBusy] = useState(false);

	const loadList = useCallback(async () => {
		setLoading(true);
		try {
			const res = await pakkiApi<Misskey.entities.RenoteMuting[]>('renote-mute/list', { limit: 100 });
			setItems(Array.isArray(res) ? res : []);
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		if (!me) return;
		void loadList();
	}, [me?.id, loadList]);

	if (!me) return null;

	const addRenoteMute = async () => {
		const picked = await openUserPicker();
		if (!picked) return;
		setBusy(true);
		try {
			await pakkiApi('renote-mute/create', { userId: picked.id });
			showToast(pk('已隐藏该用户的转帖', 'Renotes muted for user', 'このユーザーのリノートをミュートしました'), 'success');
			await loadList();
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusy(false);
		}
	};

	const removeRenoteMute = async (userId: string) => {
		setBusy(true);
		try {
			await pakkiApi('renote-mute/delete', { userId });
			setItems((prev) => prev.filter((item) => item.muteeId !== userId));
			showToast(pk('已取消隐藏转帖', 'Renotes unmuted', 'リノートのミュートを解除しました'), 'info');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusy(false);
		}
	};

	return (
		<SectionCard
			title={`${i18n.ts.renoteMute} (${items.length})`}
			icon="repeat-off"
			actions={(
				<div className={styles.row}>
					<Button size="sm" icon="refresh" onClick={() => void loadList()}>
						{tr(i18n.ts.reload, 'Refresh')}
					</Button>
					<Button size="sm" variant="primary" icon="user-plus" disabled={busy} onClick={() => void addRenoteMute()}>
						{i18n.ts.addUser}
					</Button>
				</div>
			)}
		>
			{loading ? (
				<CenterLoading />
			) : items.length === 0 ? (
				<span className={styles.mutedText}>
					{pk('没有已隐藏转帖的用户。', 'No renote-muted users.', 'リノートをミュート中のユーザーはいません。')}
				</span>
			) : (
				<div className={styles.stackSm}>
					{items.map((item) => (
						<div key={item.id} className={styles.listCard}>
							<div className={styles.listRow}>
								<Avatar user={item.mutee} link className={styles.smallAvatar} />
								<div className={styles.listRowMeta}>
									<span className={styles.listRowTitle}>
										<UserNameText user={item.mutee} />
									</span>
									<span className={styles.listRowSub}>
										@{item.mutee.username}{item.mutee.host ? `@${item.mutee.host}` : ''}
									</span>
								</div>
								<Button
									size="sm"
									variant="danger"
									icon="x"
									disabled={busy}
									onClick={() => void removeRenoteMute(item.muteeId)}
								>
									{tr(i18n.ts.unmute, 'Unmute')}
								</Button>
							</div>
						</div>
					))}
				</div>
			)}
		</SectionCard>
	);
});
