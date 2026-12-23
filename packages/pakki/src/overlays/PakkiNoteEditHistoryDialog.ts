/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pakkiApi } from '../core/api-client.js';
import { pakkiI18n } from '../core/runtime.js';
import { PakkiMfm } from '../mfm/PakkiMfm.js';
import { PakkiTime } from '../mfm/PakkiMfmLeafNodes.js';
import { PakkiCwButton } from '../note/PakkiCwButton.js';
import { PakkiMediaList } from '../note/PakkiMediaList.js';
import { PakkiResult } from '../pages/shared/PakkiResult.js';
import { h } from '../shell/h.js';
import { PakkiButton } from '../ui/PakkiButton.js';
import { PakkiLoading } from '../ui/PakkiLoading.js';
import { PakkiModalWindow } from './PakkiModalWindow.js';
import { mountPakkiOverlay } from './PakkiOverlayHost.js';
import type { PakkiModalWindowHandle } from './PakkiModalWindow.js';
import type * as Misskey from 'misskey-js';

type HistoryRevisionView = {
	key: string;
	createdAt: string;
	isCurrent: boolean;
	cw: string | null;
	text: string | null;
	files: Misskey.entities.DriveFile[];
	emojiUrls?: Record<string, string>;
	poll: Misskey.entities.Note['poll'];
};

export type PakkiNoteEditHistoryDialogProps = {
	note: Misskey.entities.Note;
	onClosed?: () => void;
};

export function PakkiNoteEditHistoryDialog({
	note,
	onClosed,
}: PakkiNoteEditHistoryDialogProps) {
	const modalRef = useRef<PakkiModalWindowHandle | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);
	const [fetchedNote, setFetchedNote] = useState<Misskey.entities.Note | null>(null);
	const [expandedRevisions, setExpandedRevisions] = useState<Record<string, boolean>>({});

	const fetchHistory = useCallback(async () => {
		setLoading(true);
		setError(false);
		setExpandedRevisions({});
		try {
			const res = await pakkiApi<Misskey.entities.Note>('notes/show', {
				noteId: note.id,
				withHistory: true,
			});
			setFetchedNote(res);
		} catch {
			setError(true);
		} finally {
			setLoading(false);
		}
	}, [note.id]);

	useEffect(() => {
		void fetchHistory();
	}, [fetchHistory]);

	const handleClose = useCallback(() => {
		modalRef.current?.close();
	}, []);

	const author = fetchedNote?.user ?? note.user;

	const revisions = useMemo<HistoryRevisionView[]>(() => {
		const current = fetchedNote ?? note;
		const past = (current.history ?? []).map<HistoryRevisionView>((rev, idx) => ({
			key: `past-${idx}-${rev.createdAt}`,
			createdAt: rev.createdAt,
			isCurrent: false,
			cw: rev.cw ?? null,
			text: rev.text ?? null,
			files: rev.files ?? [],
			emojiUrls: rev.emojiUrls,
			poll: rev.poll ?? null,
		}));
		const latest: HistoryRevisionView = {
			key: `current-${current.updatedAt ?? current.createdAt}`,
			createdAt: current.updatedAt ?? current.createdAt,
			isCurrent: true,
			cw: current.cw ?? null,
			text: current.text ?? null,
			files: current.files ?? [],
			emojiUrls: current.emojis,
			poll: current.poll ?? null,
		};
		return [...past, latest].reverse();
	}, [fetchedNote, note]);

	return h(PakkiModalWindow, {
		ref: modalRef,
		width: 560,
		height: 620,
		withOkButton: false,
		header: h('span', null,
			h('i', { className: 'ti ti-history', style: { marginRight: '6px' } }),
			pakkiI18n.ts.editHistory,
		),
		onClick: handleClose,
		onClose: handleClose,
		onEsc: handleClose,
		onClosed,
	},
	h('div', { className: '_spacer' },
		loading
			? h(PakkiLoading)
			: error
				? h(PakkiResult, { type: 'error' },
					h(PakkiButton, {
						primary: true,
						rounded: true,
						inline: true,
						onClick: () => { void fetchHistory(); },
					}, pakkiI18n.ts.retry),
				)
				: h('div', { className: '_gaps_m', 'data-testid': 'pakki-note-edit-history-list' },
					revisions.map((rev) => {
						const showRevisionContent = rev.cw == null || Boolean(expandedRevisions[rev.key]);
						return h('article', {
							key: rev.key,
							className: '_panel',
							'data-testid': 'pakki-note-edit-history-item',
							style: {
								padding: '14px 16px',
								display: 'flex',
								flexDirection: 'column',
								gap: '8px',
							},
						},
						h('header', {
							style: {
								display: 'flex',
								alignItems: 'center',
								justifyContent: 'space-between',
								gap: '8px',
								fontSize: '0.88em',
								opacity: 0.8,
							},
						},
						h(PakkiTime, { time: rev.createdAt, mode: 'detail' }),
						rev.isCurrent && h('span', {
							style: {
								padding: '2px 8px',
								borderRadius: '999px',
								fontSize: '0.85em',
								fontWeight: 600,
								color: 'var(--MI_THEME-accent)',
								background: 'var(--MI_THEME-accentedBg)',
							},
						}, pakkiI18n.ts.currentVersion),
						),
						rev.cw != null && h('div', {
							style: {
								display: 'flex',
								flexDirection: 'column',
								gap: '6px',
								fontWeight: 'bold',
								paddingBottom: '4px',
								borderBottom: '1px dashed var(--MI_THEME-divider)',
							},
						},
						h('div', null,
							h('i', { className: 'ti ti-eye-off', style: { marginRight: '4px', opacity: 0.7 } }),
							rev.cw !== '' && h(PakkiMfm, {
								text: rev.cw,
								author,
								nyaize: 'respect',
								emojiUrls: rev.emojiUrls,
								className: '_textAutoSpacing',
							}),
						),
						h(PakkiCwButton, {
							modelValue: Boolean(expandedRevisions[rev.key]),
							onUpdateModelValue: (v) => setExpandedRevisions((prev) => ({ ...prev, [rev.key]: v })),
							text: rev.text,
							files: rev.files,
							poll: rev.poll,
						}),
						),
						showRevisionContent && rev.text && h('div', { style: { overflowWrap: 'break-word' } },
							h(PakkiMfm, {
								text: rev.text,
								author,
								nyaize: 'respect',
								emojiUrls: rev.emojiUrls,
								className: '_selectable _textAutoSpacing',
							}),
						),
						showRevisionContent && rev.files.length > 0 && h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
							h(PakkiMediaList, { mediaList: rev.files, user: author }),
							rev.files.some((f) => Boolean(f.comment)) && h('div', {
								style: { display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.85em', opacity: 0.8 },
							},
							rev.files.filter((f) => Boolean(f.comment)).map((file) => h('div', {
								key: file.id,
								style: { overflowWrap: 'break-word' },
							}, h('span', { style: { fontWeight: 600 } }, `${file.name}: `), file.comment)),
							),
						),
						showRevisionContent && rev.poll && h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.9em' } },
							rev.poll.choices.map((choice, cIdx) => h('div', {
								key: cIdx,
								style: {
									display: 'flex',
									justifyContent: 'space-between',
									gap: '12px',
									padding: '6px 10px',
									borderRadius: '6px',
									background: 'var(--MI_THEME-bg)',
								},
							},
							h('span', null, choice.text),
							h('span', { style: { opacity: 0.75, fontVariantNumeric: 'tabular-nums' } }, String(choice.votes)),
							)),
						),
						);
					}),
				),
	),
	);
}

export function pakkiOpenNoteEditHistoryDialog(note: Misskey.entities.Note): Promise<void> {
	return new Promise((resolve) => {
		mountPakkiOverlay((dispose) => h(PakkiNoteEditHistoryDialog, {
			note,
			onClosed: () => {
				dispose();
				resolve();
			},
		}));
	});
}
