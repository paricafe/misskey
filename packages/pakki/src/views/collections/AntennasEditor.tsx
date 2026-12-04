/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { acct } from '@@/js/user.js';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { confirmDialog, openUserPicker, showToast } from '@/core/overlay.js';
import { commitPref, usePref } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { SwipeableView } from '@/motion/gestures.js';
import { PullToRefresh } from '@/motion/pull-to-refresh.js';
import { cx } from '@/shell/h.js';
import { Button, Icon, Input, Modal, Select, Spinner, Switch, Tabs, Textarea } from '@/ui/index.js';
import styles from '@/views/collections/collections.module.scss';
import { PageWithHeader, type PakkiPageHeaderAction } from '@/views/PageWithHeader.js';
import { PaginatedNoteFeed } from '@/views/SharedFeed.js';

type AntennaSrc = 'home' | 'all' | 'users' | 'list' | 'users_blacklist';

type AntennaDraft = {
	name: string;
	src: AntennaSrc;
	userListId: string;
	keywordsText: string;
	excludeKeywordsText: string;
	usersText: string;
	caseSensitive: boolean;
	withReplies: boolean;
	withFile: boolean;
	localOnly: boolean;
	excludeBots: boolean;
	excludeNotesInSensitiveChannel: boolean;
};

function draftFromAntenna(a?: Misskey.entities.Antenna | null): AntennaDraft {
	return {
		name: a?.name ?? '',
		src: a?.src ?? 'all',
		userListId: a?.userListId ?? '',
		keywordsText: (a?.keywords ?? []).map((row) => row.join(' ')).join('\n'),
		excludeKeywordsText: (a?.excludeKeywords ?? []).map((row) => row.join(' ')).join('\n'),
		usersText: (a?.users ?? []).join('\n'),
		caseSensitive: a?.caseSensitive ?? false,
		withReplies: a?.withReplies ?? false,
		withFile: a?.withFile ?? false,
		localOnly: a?.localOnly ?? false,
		excludeBots: a?.excludeBots ?? false,
		excludeNotesInSensitiveChannel: a?.excludeNotesInSensitiveChannel ?? false,
	};
}

function parseKeywords(raw: string): string[][] {
	return raw
		.split(/\r?\n/)
		.map((line) => line.trim().split(/\s+/).filter(Boolean))
		.filter((group) => group.length > 0);
}

const AntennaForm = memo(({
	initial,
	lists,
	saving,
	onSave,
	onDelete,
	onCancel,
}: {
	initial?: Misskey.entities.Antenna | null;
	lists: readonly Misskey.entities.UserList[];
	saving: boolean;
	onSave: (draft: AntennaDraft) => void;
	onDelete?: () => void;
	onCancel?: () => void;
}) => {
	const [draft, setDraft] = useState<AntennaDraft>(() => draftFromAntenna(initial));

	useEffect(() => {
		setDraft(draftFromAntenna(initial));
	}, [initial]);

	const patch = <K extends keyof AntennaDraft>(key: K, val: AntennaDraft[K]) => {
		setDraft((prev) => ({ ...prev, [key]: val }));
	};

	const pickUser = async () => {
		const u = await openUserPicker();
		if (!u) return;
		const mention = `@${acct(u)}`;
		const lines = draft.usersText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
		if (!lines.includes(mention)) {
			patch('usersText', [...lines, mention].join('\n'));
		}
	};

	return (
		<div className={styles.stack}>
			<Input
				value={draft.name}
				onChange={(v) => patch('name', v)}
				label={i18n.ts.name}
			/>
			<Select
				value={draft.src}
				onChange={(v) => patch('src', v as AntennaSrc)}
				label={tr(i18n.ts.antennaSource, 'Source')}
				options={[
					{ value: 'all', label: tr(i18n.ts._antennaSources?.all, 'All') },
					{ value: 'home', label: tr(i18n.ts._antennaSources?.homeTimeline, 'Home timeline') },
					{ value: 'users', label: tr(i18n.ts._antennaSources?.users, 'Users') },
					{ value: 'list', label: tr(i18n.ts._antennaSources?.userList, 'User list') },
					{ value: 'users_blacklist', label: tr(i18n.ts._antennaSources?.userBlacklist, 'Users blacklist') },
				]}
			/>
			{draft.src === 'list' && (
				<Select
					value={draft.userListId}
					onChange={(v) => patch('userListId', v)}
					label={i18n.ts.userList}
					options={lists.map((l) => ({ value: l.id, label: l.name }))}
				/>
			)}
			{(draft.src === 'users' || draft.src === 'users_blacklist') && (
				<div className={styles.stackSm}>
					<Textarea
						value={draft.usersText}
						onChange={(v) => patch('usersText', v)}
						label={i18n.ts.users}
						placeholder="@user@example.com"
					/>
					<div className={styles.row}>
						<Button size="sm" icon="user-plus" onClick={() => void pickUser()}>
							{i18n.ts.selectUser}
						</Button>
					</div>
				</div>
			)}
			<Textarea
				value={draft.keywordsText}
				onChange={(v) => patch('keywordsText', v)}
				label={tr(i18n.ts.antennaKeywords, 'Keywords')}
				caption={tr(i18n.ts.antennaKeywordsDescription, 'Spaces = AND, lines = OR')}
			/>
			<Textarea
				value={draft.excludeKeywordsText}
				onChange={(v) => patch('excludeKeywordsText', v)}
				label={tr(i18n.ts.antennaExcludeKeywords, 'Exclude keywords')}
			/>
			<div className={cx(styles.panelCard, styles.stackSm)}>
				<Switch checked={draft.caseSensitive} onChange={(v) => patch('caseSensitive', v)} label={i18n.ts.caseSensitive} />
				<Switch checked={draft.withReplies} onChange={(v) => patch('withReplies', v)} label={i18n.ts.replies} />
				<Switch checked={draft.withFile} onChange={(v) => patch('withFile', v)} label={tr(i18n.ts.withFileAntenna, 'With file only')} />
				<Switch checked={draft.localOnly} onChange={(v) => patch('localOnly', v)} label={i18n.ts.localOnly} />
				<Switch checked={draft.excludeBots} onChange={(v) => patch('excludeBots', v)} label={tr(i18n.ts.antennaExcludeBots, 'Exclude bots')} />
				<Switch
					checked={draft.excludeNotesInSensitiveChannel}
					onChange={(v) => patch('excludeNotesInSensitiveChannel', v)}
					label={tr(i18n.ts.excludeNotesInSensitiveChannel, 'Exclude notes in sensitive channels')}
				/>
			</div>
			<div className={styles.rowBetween}>
				<div>
					{onDelete && (
						<Button variant="danger" icon="trash" onClick={onDelete}>
							{i18n.ts.delete}
						</Button>
					)}
				</div>
				<div className={styles.row}>
					{onCancel && <Button onClick={onCancel}>{i18n.ts.cancel}</Button>}
					<Button variant="primary" icon="check" loading={saving} disabled={!draft.name.trim()} onClick={() => onSave(draft)}>
						{i18n.ts.save}
					</Button>
				</div>
			</div>
		</div>
	);
});

const ANTENNA_TABS = ['feed', 'settings'] as const;

export const AntennasEditor = memo(({ antennaId }: { antennaId?: string }) => {
	const [antennas, setAntennas] = useState<Misskey.entities.Antenna[] | null>(null);
	const [active, setActive] = useState<Misskey.entities.Antenna | null>(null);
	const [lists, setLists] = useState<Misskey.entities.UserList[]>([]);
	const [tab, setTab] = useState<'feed' | 'settings'>('feed');
	const [createOpen, setCreateOpen] = useState(false);
	const [saving, setSaving] = useState(false);

	const load = useCallback(async (opts?: { silent?: boolean }) => {
		const listRes = await pakkiApi<Misskey.entities.UserList[]>('users/lists/list', {}).catch(() => null);
		if (listRes !== null || !opts?.silent) {
			setLists(Array.isArray(listRes) ? listRes : []);
		}
		if (antennaId) {
			const res = await pakkiApi<Misskey.entities.Antenna>('antennas/show', { antennaId }).catch(() => null);
			if (res !== null || !opts?.silent) {
				setActive(res);
			}
		} else {
			const res = await pakkiApi<Misskey.entities.Antenna[]>('antennas/list', {}).catch(() => null);
			if (res !== null || !opts?.silent) {
				setAntennas(Array.isArray(res) ? res : []);
			}
		}
	}, [antennaId]);

	useEffect(() => {
		void load();
	}, [load]);

	const pinnedAntennas = usePref('pinnedAntennas');
	const isPinned = antennaId != null && pinnedAntennas.some((a) => a.id === antennaId);

	const buildPayload = (draft: AntennaDraft) => ({
		name: draft.name.trim(),
		src: draft.src,
		userListId: draft.src === 'list' ? (draft.userListId || null) : null,
		keywords: parseKeywords(draft.keywordsText),
		excludeKeywords: parseKeywords(draft.excludeKeywordsText),
		users: draft.usersText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
		caseSensitive: draft.caseSensitive,
		withReplies: draft.withReplies,
		withFile: draft.withFile,
		localOnly: draft.localOnly,
		excludeBots: draft.excludeBots,
		excludeNotesInSensitiveChannel: draft.excludeNotesInSensitiveChannel,
	});

	const handleCreate = async (draft: AntennaDraft) => {
		setSaving(true);
		try {
			const created = await pakkiApi<Misskey.entities.Antenna>('antennas/create', buildPayload(draft));
			setCreateOpen(false);
			showToast(i18n.ts.saved);
			navigateTo(`/my/antennas/${created.id}`);
		} catch (err) {
			showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		} finally {
			setSaving(false);
		}
	};

	const handleUpdate = async (draft: AntennaDraft) => {
		if (!active) return;
		setSaving(true);
		try {
			const updated = await pakkiApi<Misskey.entities.Antenna>('antennas/update', {
				antennaId: active.id,
				...buildPayload(draft),
			});
			setActive(updated);
			showToast(i18n.ts.saved);
		} catch (err) {
			showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		} finally {
			setSaving(false);
		}
	};

	const handleDelete = async () => {
		if (!active) return;
		const ok = await confirmDialog(i18n.tsx.deleteAreYouSure({ x: active.name }));
		if (!ok) return;
		await pakkiApi('antennas/delete', { antennaId: active.id });
		if (isPinned) {
			commitPref('pinnedAntennas', pinnedAntennas.filter((a) => a.id !== active.id));
		}
		showToast(i18n.ts.done);
		navigateTo('/my/antennas');
	};

	const actions: PakkiPageHeaderAction[] = active
		? [{
			icon: isPinned ? 'pinned-off' : 'pin',
			text: i18n.ts.pin,
			highlighted: isPinned,
			handler: () => {
				const next = isPinned
					? pinnedAntennas.filter((a) => a.id !== active.id)
					: [...pinnedAntennas, active];
				commitPref('pinnedAntennas', next);
				showToast(i18n.ts.saved);
			},
		}]
		: [{
			icon: 'plus',
			text: tr(i18n.ts.createAntenna, 'Create antenna'),
			handler: () => setCreateOpen(true),
		}];

	return (
		<PageWithHeader title={active ? active.name : i18n.ts.antennas} icon="antenna" actions={actions}>
			<PullToRefresh onRefresh={() => load({ silent: true })}>
				<div className="_spacer" style={{ '--MI_SPACER-w': '800px' } as CSSProperties}>
					{antennaId ? (
						<div className={styles.stack}>
							<Tabs
								value={tab}
								onChange={setTab}
								items={[
									{ key: 'feed', label: i18n.ts.timeline, icon: 'antenna' },
									{ key: 'settings', label: i18n.ts.edit, icon: 'settings' },
								]}
							/>
							<SwipeableView tabs={ANTENNA_TABS} activeTab={tab} onChangeTab={setTab}>
								{tab === 'feed' ? (
									<PaginatedNoteFeed endpoint="antennas/notes" params={{ antennaId }} limit={10} />
								) : active ? (
									<AntennaForm
										initial={active}
										lists={lists}
										saving={saving}
										onSave={(d) => void handleUpdate(d)}
										onDelete={() => void handleDelete()}
									/>
								) : (
									<div className={styles.centerBox}><Spinner size="md" inline /></div>
								)}
							</SwipeableView>
						</div>
					) : antennas == null ? (
						<div className={styles.centerBox}><Spinner size="md" inline /></div>
					) : antennas.length === 0 ? (
						<div className={styles.centerBox}>
							<Icon name="antenna" size={28} />
							<span>{i18n.ts.nothing}</span>
							<Button variant="primary" icon="plus" onClick={() => setCreateOpen(true)}>
								{tr(i18n.ts.createAntenna, 'Create antenna')}
							</Button>
						</div>
					) : (
						<div className={styles.stackSm}>
							{antennas.map((a) => (
								<div
									key={a.id}
									className={cx(styles.panelCard, styles.panelCardClickable, styles.rowBetween)}
									onClick={() => navigateTo(`/my/antennas/${a.id}`)}
								>
									<div className={styles.row}>
										<Icon name="antenna" size={18} />
										<b>{a.name}</b>
									</div>
									<div className={styles.row}>
										<span className={styles.pillTag}>{a.src}</span>
										{a.hasUnreadNote && <span className={styles.pillTag}>{i18n.ts.newNote}</span>}
									</div>
								</div>
							))}
						</div>
					)}

					<Modal
						open={createOpen}
						onClose={() => setCreateOpen(false)}
						title={tr(i18n.ts.createAntenna, 'Create antenna')}
						icon="antenna"
						width={520}
					>
						<AntennaForm
							lists={lists}
							saving={saving}
							onSave={(d) => void handleCreate(d)}
							onCancel={() => setCreateOpen(false)}
						/>
					</Modal>
				</div>
			</PullToRefresh>
		</PageWithHeader>
	);
});
