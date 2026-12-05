/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '../core/api-client.js';
import { pakkiI18n } from '../core/runtime.js';
import { PakkiAcct } from '../mfm/PakkiAcct.js';
import { PakkiMfm } from '../mfm/PakkiMfm.js';
import { PakkiTime } from '../mfm/PakkiMfmLeafNodes.js';
import { getPakkiNoteSummary } from '../note/pakki-note-actions.js';
import { PakkiModalWindow } from '../overlays/PakkiModalWindow.js';
import type { PakkiModalWindowHandle } from '../overlays/PakkiModalWindow.js';
import { pakkiConfirm } from '../overlays/PakkiOverlayHost.js';
import { cx, Fragment, h } from '../shell/h.js';
import { PakkiButton } from '../ui/PakkiButton.js';
import { PakkiInfo } from '../ui/PakkiInfo.js';
import { PakkiLoading } from '../ui/PakkiLoading.js';
import { PakkiStickyContainer } from '../ui/PakkiStickyContainer.js';
import { PakkiTabs } from '../ui/PakkiTabs.js';
import { usePakkiPostFormRuntime } from './composer-context.js';
import styles from './pakki-note-drafts.module.scss';

export type PakkiNoteDraftsDialogProps = {
	scheduled?: boolean;
	noteDraftLimit?: number | null;
	onRestore?: (draft: Misskey.entities.NoteDraft) => void;
	onCancel?: () => void;
	onClosed?: () => void;
	onDeleted?: (draftId: string) => void;
};

const DRAFTS_PAGE_LIMIT = 10;

function renderInterpolatedTemplate(template: string, replacement: React.ReactNode) {
	const parts = template.split('{x}');
	if (parts.length === 1) {
		const userParts = template.split('{user}');
		if (userParts.length === 1) return template;
		return h(Fragment, null, userParts[0], replacement, userParts.slice(1).join('{user}'));
	}
	return h(Fragment, null, parts[0], replacement, parts.slice(1).join('{x}'));
}

export function PakkiNoteDraftsDialog({
	scheduled = false,
	noteDraftLimit,
	onRestore,
	onCancel,
	onClosed,
	onDeleted,
}: PakkiNoteDraftsDialogProps) {
	const dialogRef = useRef<PakkiModalWindowHandle | null>(null);
	const [tab, setTab] = useState<'drafts' | 'scheduled'>(scheduled ? 'scheduled' : 'drafts');
	const [items, setItems] = useState<Misskey.entities.NoteDraft[]>([]);
	const [loading, setLoading] = useState(true);
	const [loadingMore, setLoadingMore] = useState(false);
	const [hasMore, setHasMore] = useState(false);
	const [currentDraftsCount, setCurrentDraftsCount] = useState<number>(0);

	const fetchCount = useCallback(async () => {
		try {
			const count = await pakkiApi<number>('notes/drafts/count');
			setCurrentDraftsCount(count);
		} catch {
		}
	}, []);

	const loadPage = useCallback(async (activeTab: 'drafts' | 'scheduled', untilId?: string) => {
		const isScheduled = activeTab === 'scheduled';
		const isAppend = untilId != null;
		if (isAppend) {
			setLoadingMore(true);
		} else {
			setLoading(true);
		}
		try {
			const rows = await pakkiApi<Misskey.entities.NoteDraft[]>('notes/drafts/list', {
				limit: DRAFTS_PAGE_LIMIT,
				scheduled: isScheduled,
				...(untilId ? { untilId } : {}),
			});
			const list = Array.isArray(rows) ? rows : [];
			setItems((prev) => (isAppend ? [...prev, ...list] : list));
			setHasMore(list.length >= DRAFTS_PAGE_LIMIT);
		} catch {
			if (!isAppend) setItems([]);
			setHasMore(false);
		} finally {
			setLoading(false);
			setLoadingMore(false);
		}
	}, []);

	useEffect(() => {
		void fetchCount();
	}, [fetchCount]);

	useEffect(() => {
		void loadPage(tab);
	}, [loadPage, tab]);

	const cancel = useCallback(() => {
		onCancel?.();
		dialogRef.current?.close();
	}, [onCancel]);

	const restoreDraft = useCallback((draft: Misskey.entities.NoteDraft) => {
		onRestore?.(draft);
		dialogRef.current?.close();
	}, [onRestore]);

	const deleteDraft = useCallback(async (draft: Misskey.entities.NoteDraft) => {
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts._drafts.deleteAreYouSure,
		});
		if (canceled) return;

		await pakkiApi('notes/drafts/delete', { draftId: draft.id });
		onDeleted?.(draft.id);
		await Promise.all([loadPage(tab), fetchCount()]);
	}, [fetchCount, loadPage, onDeleted, tab]);

	const cancelSchedule = useCallback(async (draft: Misskey.entities.NoteDraft) => {
		await pakkiApi('notes/drafts/update', {
			draftId: draft.id,
			isActuallyScheduled: false,
			scheduledAt: null,
		});
		await Promise.all([loadPage(tab), fetchCount()]);
	}, [fetchCount, loadPage, tab]);

	const tabs = useMemo(() => [
		{
			key: 'drafts' as const,
			title: pakkiI18n.ts.drafts,
			icon: 'ti ti-pencil-question',
		},
		{
			key: 'scheduled' as const,
			title: pakkiI18n.ts.scheduled,
			icon: 'ti ti-calendar-clock',
		},
	], []);

	const runtime = usePakkiPostFormRuntime();
	const resolvedLimit = noteDraftLimit ?? runtime.currentUser?.policies?.noteDraftLimit ?? null;
	const headerText = resolvedLimit != null
		? `${pakkiI18n.ts.draftsAndScheduledNotes} (${currentDraftsCount}/${resolvedLimit})`
		: `${pakkiI18n.ts.draftsAndScheduledNotes} (${currentDraftsCount})`;

	return h(PakkiModalWindow, {
		ref: dialogRef,
		width: 600,
		height: 650,
		withOkButton: false,
		header: headerText,
		onClick: cancel,
		onClose: cancel,
		onClosed,
		onEsc: cancel,
	},
	h(PakkiStickyContainer, {
		header: h(PakkiTabs<'drafts' | 'scheduled'>, {
			tab,
			centered: true,
			className: styles.tabs,
			tabs,
			onTabChange: (next) => setTab(next),
		}),
	},
	h('div', { className: styles.content },
		loading
			? h(PakkiLoading)
			: items.length === 0
				? h('div', { className: styles.empty, 'data-pakki-drafts-empty': 'true' },
					h('i', { className: cx('ti ti-info-circle', styles.emptyIcon) }),
					h('div', null, pakkiI18n.ts._drafts.noDrafts),
				)
				: h('div', { className: styles.list },
					items.map((draft) => h('div', {
						key: draft.id,
						className: cx('_panel', styles.draft),
						'data-draft-id': draft.id,
					},
					h('div', { className: styles.draftBody },
						draft.scheduledAt != null && draft.isActuallyScheduled && h(PakkiInfo, null,
							renderInterpolatedTemplate(
								pakkiI18n.ts.scheduledToPostOnX,
								h('span', { style: { fontWeight: 'bold' } },
									h(PakkiTime, { time: draft.scheduledAt, mode: 'detail' }),
								),
							),
						),
						h('div', { className: styles.draftInfo },
							h('div', { className: styles.draftMeta },
								draft.reply
									? h('div', { className: '_nowrap' },
										h('i', { className: 'ti ti-arrow-back-up' }),
										' ',
										renderInterpolatedTemplate(
											pakkiI18n.ts._drafts.replyTo,
											draft.reply.user.name != null
												? h(PakkiMfm, { text: draft.reply.user.name, plain: true, nowrap: true })
												: h(PakkiAcct, { user: draft.reply.user }),
										),
									)
									: draft.replyId
										? h('div', { className: '_nowrap' },
											h('i', { className: 'ti ti-arrow-back-up' }),
											' ',
											renderInterpolatedTemplate(pakkiI18n.ts._drafts.replyTo, pakkiI18n.ts.deletedNote),
										)
										: null,
								draft.renote && draft.text != null
									? h('div', { className: '_nowrap' },
										h('i', { className: 'ti ti-quote' }),
										' ',
										renderInterpolatedTemplate(
											pakkiI18n.ts._drafts.quoteOf,
											draft.renote.user.name != null
												? h(PakkiMfm, { text: draft.renote.user.name, plain: true, nowrap: true })
												: h(PakkiAcct, { user: draft.renote.user }),
										),
									)
									: draft.renoteId
										? h('div', { className: '_nowrap' },
											h('i', { className: 'ti ti-quote' }),
											' ',
											renderInterpolatedTemplate(pakkiI18n.ts._drafts.quoteOf, pakkiI18n.ts.deletedNote),
										)
										: null,
								draft.channel && h('div', { className: '_nowrap' },
									h('i', { className: 'ti ti-device-tv' }),
									' ',
									pakkiI18n.tsx._drafts.postTo({ channel: draft.channel.name }),
								),
							),
						),
						h('div', { className: styles.draftContent },
							h(PakkiMfm, {
								text: getPakkiNoteSummary(draft, { showRenote: false, showReply: false }),
								plain: true,
								author: draft.user,
							}),
						),
						h('div', { className: styles.draftFooter },
							h('div', { className: styles.draftVisibility },
								h('span', { title: pakkiI18n.ts._visibility[draft.visibility] },
									h('i', {
										className: draft.visibility === 'public'
											? 'ti ti-world'
											: draft.visibility === 'home'
												? 'ti ti-home'
												: draft.visibility === 'followers'
													? 'ti ti-lock'
													: 'ti ti-mail',
									}),
								),
								draft.localOnly && h('span', { title: pakkiI18n.ts._visibility.disableFederation },
									h('i', { className: 'ti ti-rocket-off' }),
								),
							),
							h('span', { className: styles.draftCreatedAt },
								h(PakkiTime, { time: draft.createdAt, mode: 'detail', colored: true }),
							),
						),
					),
					h('div', { className: styles.draftActions },
						draft.scheduledAt != null && draft.isActuallyScheduled
							? h(PakkiButton, {
								small: true,
								onClick: () => void cancelSchedule(draft),
							}, h('i', { className: 'ti ti-calendar-x' }), ' ', pakkiI18n.ts._drafts.cancelSchedule)
							: h(PakkiButton, {
								small: true,
								onClick: () => restoreDraft(draft),
							}, h('i', { className: 'ti ti-corner-up-left' }), ' ', pakkiI18n.ts._drafts.restore),
						h(PakkiButton, {
							danger: true,
							small: true,
							iconOnly: true,
							ariaLabel: pakkiI18n.ts._drafts.delete,
							title: pakkiI18n.ts._drafts.delete,
							style: { marginLeft: 'auto' },
							onClick: () => void deleteDraft(draft),
						}, h('i', { className: 'ti ti-trash' })),
					),
					)),
					hasMore && h('div', { className: styles.loadMoreWrap },
						h(PakkiButton, {
							wait: loadingMore,
							rounded: true,
							onClick: () => {
								const last = items.at(-1);
								if (last) void loadPage(tab, last.id);
							},
						}, pakkiI18n.ts.loadMore),
					),
				),
	),
	),
	);
}
