/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { promptDialog, showToast } from '@/core/overlay.js';
import { commitPref, getPref, setStoreVal } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { LoadingSpinner } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import headerStyles from '@/views/page-header.module.scss';
import { PageWithHeader, type PakkiPageHeaderAction } from '@/views/PageWithHeader.js';
import { PaginatedNoteFeed } from '@/views/SharedFeed.js';
import { ClipPreviewCard } from '@/views/UserCards.js';
import cardStyles from '@/views/user-cards.module.scss';

export const ListsView = memo(({ listId }: { listId?: string }) => {
	const [lists, setLists] = useState<Misskey.entities.UserList[] | null>(null);
	const [activeList, setActiveList] = useState<Misskey.entities.UserList | null>(null);

	const load = useCallback(async () => {
		if (listId) {
			const res = await pakkiApi<Misskey.entities.UserList>('users/lists/show', { listId }).catch(() => null);
			setActiveList(res);
		} else {
			const res = await pakkiApi<Misskey.entities.UserList[]>('users/lists/list', {}).catch(() => []);
			setLists(res);
		}
	}, [listId]);

	useEffect(() => {
		void load();
	}, [load]);

	const pinnedLists = getPref('pinnedUserLists');
	const isPinned = listId != null && pinnedLists.some((l) => l.id === listId);

	const togglePin = () => {
		if (!activeList) return;
		const next = isPinned
			? pinnedLists.filter((l) => l.id !== activeList.id)
			: [...pinnedLists, activeList];
		commitPref('pinnedUserLists', next);
		setStoreVal('tl', { src: `list:${activeList.id}`, userList: activeList, filter: { withReplies: true, withRenotes: true, withSensitive: true, onlyFiles: false } });
		showToast(i18n.ts.saved);
	};

	const actions: PakkiPageHeaderAction[] = activeList ? [{
		icon: isPinned ? 'ti ti-pinned-off' : 'ti ti-pin',
		text: i18n.ts.pin,
		highlighted: isPinned,
		handler: togglePin,
	}] : [{
		icon: 'ti ti-plus',
		text: i18n.ts.createList,
		handler: async () => {
			const name = await promptDialog({ title: i18n.ts.createList });
			if (!name?.trim()) return;
			await pakkiApi('users/lists/create', { name: name.trim() });
			await load();
		},
	}];

	return (
		<PageWithHeader title={activeList ? activeList.name : i18n.ts.lists} icon="ti ti-list" actions={actions}>
			<div className="_spacer" style={{ '--MI_SPACER-w': '800px' } as CSSProperties}>
				{listId ? (
					<PaginatedNoteFeed endpoint="notes/user-list-timeline" params={{ listId }} limit={10} />
				) : lists == null ? (
					<div className={headerStyles.moreCenter}><LoadingSpinner /></div>
				) : lists.length === 0 ? (
					<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts.nothing}</div>
				) : (
					<div className="_gaps_s">
						{lists.map((l) => (
							<a
								key={l.id}
								href={`/my/lists/${l.id}`}
								className="_panel"
								style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '14px 16px' }}
								onClick={(ev) => { ev.preventDefault(); navigateTo(`/my/lists/${l.id}`); }}
							>
								<i className="ti ti-list" />
								<b>{l.name}</b>
							</a>
						))}
					</div>
				)}
			</div>
		</PageWithHeader>
	);
});

export const AntennasView = memo(({ antennaId }: { antennaId?: string }) => {
	const [antennas, setAntennas] = useState<Misskey.entities.Antenna[] | null>(null);
	const [active, setActive] = useState<Misskey.entities.Antenna | null>(null);

	useEffect(() => {
		if (antennaId) {
			void pakkiApi<Misskey.entities.Antenna>('antennas/show', { antennaId }).then(setActive).catch(() => setActive(null));
		} else {
			void pakkiApi<Misskey.entities.Antenna[]>('antennas/list', {}).then(setAntennas).catch(() => setAntennas([]));
		}
	}, [antennaId]);

	const pinnedAntennas = getPref('pinnedAntennas');
	const isPinned = antennaId != null && pinnedAntennas.some((a) => a.id === antennaId);

	const actions: PakkiPageHeaderAction[] = active ? [{
		icon: isPinned ? 'ti ti-pinned-off' : 'ti ti-pin',
		text: i18n.ts.pin,
		highlighted: isPinned,
		handler: () => {
			const next = isPinned
				? pinnedAntennas.filter((a) => a.id !== active.id)
				: [...pinnedAntennas, active];
			commitPref('pinnedAntennas', next);
			showToast(i18n.ts.saved);
		},
	}] : [];

	return (
		<PageWithHeader title={active ? active.name : i18n.ts.antennas} icon="ti ti-antenna" actions={actions}>
			<div className="_spacer" style={{ '--MI_SPACER-w': '800px' } as CSSProperties}>
				{antennaId ? (
					<PaginatedNoteFeed endpoint="antennas/notes" params={{ antennaId }} limit={10} />
				) : antennas == null ? (
					<div className={headerStyles.moreCenter}><LoadingSpinner /></div>
				) : antennas.length === 0 ? (
					<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts.nothing}</div>
				) : (
					<div className="_gaps_s">
						{antennas.map((a) => (
							<a
								key={a.id}
								href={`/my/antennas/${a.id}`}
								className="_panel"
								style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '14px 16px' }}
								onClick={(ev) => { ev.preventDefault(); navigateTo(`/my/antennas/${a.id}`); }}
							>
								<i className="ti ti-antenna" />
								<b>{a.name}</b>
							</a>
						))}
					</div>
				)}
			</div>
		</PageWithHeader>
	);
});

export const ClipsView = memo(({ clipId }: { clipId?: string }) => {
	const [clips, setClips] = useState<Misskey.entities.Clip[] | null>(null);
	const [clip, setClip] = useState<Misskey.entities.Clip | null>(null);

	useEffect(() => {
		if (clipId) {
			void pakkiApi<Misskey.entities.Clip>('clips/show', { clipId }).then(setClip).catch(() => setClip(null));
		} else {
			void pakkiApi<Misskey.entities.Clip[]>('clips/list', {}).then(setClips).catch(() => setClips([]));
		}
	}, [clipId]);

	return (
		<PageWithHeader title={clip ? clip.name : i18n.ts.clips} icon="ti ti-paperclip">
			<div className="_spacer" style={{ '--MI_SPACER-w': '800px' } as CSSProperties}>
				{clipId ? (
					<div className="_gaps">
						{clip?.description && (
							<div className={cx('_panel', cardStyles.clipCard)}>
								<MfmRenderer text={clip.description} />
							</div>
						)}
						<PaginatedNoteFeed endpoint="clips/notes" params={{ clipId }} limit={10} />
					</div>
				) : clips == null ? (
					<div className={headerStyles.moreCenter}><LoadingSpinner /></div>
				) : clips.length === 0 ? (
					<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts.nothing}</div>
				) : (
					<div className="_gaps_s">
						{clips.map((c) => <ClipPreviewCard key={c.id} clip={c} />)}
					</div>
				)}
			</div>
		</PageWithHeader>
	);
});
