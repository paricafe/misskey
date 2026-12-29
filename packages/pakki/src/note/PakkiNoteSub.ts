/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState } from 'react';
import { notePage } from '@@/js/note.js';
import { pakkiApi } from '../core/api-client.js';
import { usePakkiNote } from '../core/entity-store.js';
import { useOptionalPakkiBridge, usePakkiSnapshotField } from '../core/host-context.js';
import { pakkiI18n, renderPakkiTsxWithSlots } from '../core/runtime.js';
import { PakkiMfm } from '../mfm/PakkiMfm.js';
import { cx, h } from '../shell/h.js';
import { getPakkiUserPagePath, PakkiAvatar } from '../ui/PakkiAvatar.js';
import { capturePakkiNote } from '../ui/pakki-note-motion.js';
import { PakkiCwButton } from './PakkiCwButton.js';
import { renderPakkiCwBody } from './PakkiNoteDisclosure.js';
import { PakkiNoteHeader } from './PakkiNoteHeader.js';
import { PakkiSubNoteContent } from './PakkiSubNoteContent.js';
import { PakkiUserName } from './PakkiUserName.js';
import { checkPakkiWordMute, usePakkiNoteContext } from './note-context.js';
import styles from './pakki-note-sub.module.scss';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent, ReactNode, RefObject } from 'react';

export type PakkiNoteSubProps = {
	note: Misskey.entities.Note | null;
	detail?: boolean;
	depth?: number;
	threadContinue?: boolean;
	threadLineScale?: number;
	hasFoldBelow?: boolean;
	hideReplyIcon?: boolean;
	hideAvatar?: boolean;
	mock?: boolean;
	initialReplies?: Misskey.entities.Note[];
	hasChildrenNoteIds?: ReadonlySet<string>;
	deferAutoReplies?: boolean;
	holdAutoReplies?: boolean;
	onRepliesLoaded?: (noteId: string, replies: Misskey.entities.Note[]) => void;
	className?: string;
	threadLineRef?: RefObject<HTMLDivElement | null>;
	dataPakkiThreadRoot?: string;
	dataPakkiThreadParent?: string;
	dataPakkiThreadMiddleNote?: string;
};

export function PakkiNoteSub({
	note: propNote,
	detail = false,
	depth = 1,
	threadContinue = false,
	threadLineScale = 1,
	hasFoldBelow = false,
	hideReplyIcon = false,
	hideAvatar = false,
	mock = false,
	initialReplies,
	hasChildrenNoteIds,
	deferAutoReplies = false,
	holdAutoReplies = false,
	onRepliesLoaded,
	className,
	threadLineRef,
	dataPakkiThreadRoot,
	dataPakkiThreadParent,
	dataPakkiThreadMiddleNote,
}: PakkiNoteSubProps): ReactNode {
	const bridge = useOptionalPakkiBridge();
	const uiMode = usePakkiSnapshotField('uiMode');
	const noteCtx = usePakkiNoteContext();
	const note = usePakkiNote(mock ? null : propNote?.id, propNote ?? undefined) ?? (mock ? propNote : null);

	const isPakkiUi = (uiMode ?? 'pakki') === 'pakki';

	const [muted, setMuted] = useState(() => {
		const me = noteCtx?.currentUser;
		const words = noteCtx?.mutedWords;
		if (!note || !me || !words || words.length === 0) return false;
		return Boolean(checkPakkiWordMute(note, me, words));
	});
	const [showContent, setShowContent] = useState(false);
	const [replies, setReplies] = useState<Misskey.entities.Note[]>(() => initialReplies ?? []);
	const [manuallyExpanded, setManuallyExpanded] = useState(false);
	const [loadingReplies, setLoadingReplies] = useState(false);

	useEffect(() => {
		const me = noteCtx?.currentUser;
		const words = noteCtx?.mutedWords;
		setMuted(Boolean(note && me && words && words.length > 0 && checkPakkiWordMute(note, me, words)));
	}, [note, noteCtx?.currentUser, noteCtx?.mutedWords]);

	useEffect(() => {
		setShowContent(false);
	}, [note?.id, note?.cw, note?.updatedAt]);

	useEffect(() => {
		if (initialReplies !== undefined) {
			if (!manuallyExpanded) setReplies(initialReplies);
			return undefined;
		}
		if (!detail || !note || depth >= 5 || deferAutoReplies || holdAutoReplies) {
			if (!manuallyExpanded) setReplies(current => current.length ? [] : current);
			return undefined;
		}
		let cancelled = false;
		const fetchChildren = noteCtx?.fetchNoteChildren
			? noteCtx.fetchNoteChildren(note.id, 5)
			: pakkiApi<Misskey.entities.Note[]>('notes/children', { noteId: note.id, limit: 5 });
		void fetchChildren
			.then((res) => {
				if (!cancelled) {
					setReplies(res);
					onRepliesLoaded?.(note.id, res);
				}
			})
			.catch(() => {
				if (!cancelled) setReplies([]);
			});
		return () => {
			cancelled = true;
		};
	}, [deferAutoReplies, depth, detail, holdAutoReplies, initialReplies, manuallyExpanded, note, noteCtx, onRepliesLoaded]);

	const expandDeferredReplies = () => {
		if (!note || loadingReplies || depth >= 5) return;
		setLoadingReplies(true);
		setManuallyExpanded(true);
		const fetchChildren = noteCtx?.fetchNoteChildren
			? noteCtx.fetchNoteChildren(note.id, 5)
			: pakkiApi<Misskey.entities.Note[]>('notes/children', { noteId: note.id, limit: 5 });
		void fetchChildren
			.then((res) => {
				setReplies(res);
				onRepliesLoaded?.(note.id, res);
			})
			.catch(() => setManuallyExpanded(false))
			.finally(() => setLoadingReplies(false));
	};

	if (note == null) {
		return h('div', { className: cx(styles.subDeleted, className), 'data-telemetry-region': 'reply-ancestor' }, pakkiI18n.ts.deletedNote);
	}

	const navigatePath = (path: string, ev: ReactMouseEvent<HTMLAnchorElement>) => {
		ev.stopPropagation();
		if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && ev.button === 0) {
			ev.preventDefault();
			if (noteCtx?.onNavigate) {
				noteCtx.onNavigate(path);
			} else if (bridge) {
				bridge.actions.navigate(path);
			}
		}
	};

	if (muted) {
		const userPath = getPakkiUserPagePath(note.user);
		const userMarker = '__PAKKI_SUB_USER__';
		return h('div', {
			className: cx(styles.muted, className),
			'data-telemetry-region': 'reply-ancestor',
			onClick: () => setMuted(false),
		},
		h('small', null,
			renderPakkiTsxWithSlots(
				pakkiI18n.tsx.userSaysSomething({ name: userMarker }),
				{
					[userMarker]: h('a', {
						href: userPath,
						onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigatePath(userPath, ev),
						onMouseEnter: noteCtx?.onUserPreviewEnter
							? (ev: ReactMouseEvent<HTMLAnchorElement>) => noteCtx.onUserPreviewEnter?.(note.userId, ev.currentTarget)
							: undefined,
						onMouseLeave: noteCtx?.onUserPreviewLeave
							? () => noteCtx.onUserPreviewLeave?.()
							: undefined,
					}, h(PakkiUserName, { user: note.user })),
				},
			),
		),
		);
	}

	const canExpandDeferred = detail && note != null && depth < 5 && initialReplies === undefined && deferAutoReplies && !manuallyExpanded && !loadingReplies;

	const showThreadLine = isPakkiUi && (
		threadContinue || hasFoldBelow || (detail && (replies.length > 0 || canExpandDeferred || depth >= 5))
	);
	const rawScale = hasFoldBelow && !threadContinue ? 0 : threadLineScale;
	const clampedScale = Math.max(0, Math.min(1, rawScale));
	const threadLineStyle = clampedScale < 0.999
		? {
			transform: `scaleY(${clampedScale.toFixed(4)})`,
			opacity: clampedScale <= 0.005 ? '0' : Math.min(1, clampedScale / 0.35).toFixed(3),
		}
		: undefined;

	const noteUrl = notePage(note);

	return h('div', {
		className: cx(styles.subRoot, depth > 1 && styles.children, className),
		'data-telemetry-region': 'reply-ancestor',
		'data-pakki-thread-node': isPakkiUi ? 'true' : undefined,
		'data-pakki-thread-root': dataPakkiThreadRoot,
		'data-pakki-thread-parent': dataPakkiThreadParent,
		'data-pakki-thread-middle-note': dataPakkiThreadMiddleNote,
	},
	h('div', {
		className: cx(styles.subMain, showThreadLine && styles.connected),
		'data-pakki-profile-source': '',
		'data-pakki-profile-note': note.id,
		'data-scroll-anchor': note.id,
		onClickCapture: mock || !isPakkiUi ? undefined : (ev: ReactMouseEvent<HTMLElement>) =>
			capturePakkiNote(ev, note, Boolean(noteCtx?.noteClickToOpen)),
	},
		note.channel && h('div', {
			className: styles.colorBar,
			style: { background: note.channel.color },
		}),
		h('div', { className: styles.avatarCol },
			h(PakkiAvatar, {
				className: cx(styles.subAvatar, hideAvatar && styles.avatarMasked),
				dataPakkiThreadAvatar: isPakkiUi ? 'true' : undefined,
				user: note.user,
				link: !mock,
				preview: !mock,
				onPreviewEnter: noteCtx?.onUserPreviewEnter,
				onPreviewLeave: noteCtx?.onUserPreviewLeave,
			}),
			showThreadLine && h('div', {
				ref: threadLineRef,
				'data-pakki-thread-line': 'true',
				className: styles.threadLine,
				style: threadLineStyle,
			}),
		),
		h(PakkiNoteHeader, { note, mini: true, mock }),
		h('div', { className: styles.subBody, 'data-pakki-thread-body': '' },
			h('div', null,
				note.cw != null && h('p', { className: styles.subCw },
					note.cw !== '' && h(PakkiMfm, {
						style: { marginRight: '8px' },
						text: note.cw,
						author: note.user,
						nyaize: 'respect',
						emojiUrls: note.emojis,
						className: '_textAutoSpacing',
					}),
					h(PakkiCwButton, {
						modelValue: showContent,
						onUpdateModelValue: setShowContent,
						text: note.text,
						files: note.files,
						poll: note.poll,
					}),
				),
				renderPakkiCwBody(note.cw, showContent, () => h('div', null,
					h(PakkiSubNoteContent, {
						className: styles.subText,
						note,
						hideReplyIcon,
					}),
				)),
			),
		),
	),
	depth < 5
		? (replies.length > 0 || canExpandDeferred) && h('div', {
			className: cx(styles.repliesWrap, isPakkiUi && replies.length > 1 && styles.repliesBranch),
		},
		canExpandDeferred && h('div', { className: styles.more },
			h('button', {
				type: 'button',
				className: '_button _link',
				'data-pakki-expand-replies': note.id,
				onClick: expandDeferredReplies,
			}, pakkiI18n.ts.showMore),
		),
		replies.map((reply) => h(PakkiNoteSub, {
			key: reply.id,
			note: reply,
			className: styles.reply,
			detail: true,
			depth: depth + 1,
			initialReplies: hasChildrenNoteIds ? (hasChildrenNoteIds.has(reply.id) ? undefined : []) : undefined,
			deferAutoReplies: hasChildrenNoteIds ? hasChildrenNoteIds.has(reply.id) : false,
			mock,
		})),
		)
		: h('div', { className: styles.more },
			h('a', {
				className: '_link',
				href: noteUrl,
				onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigatePath(noteUrl, ev),
			}, pakkiI18n.ts.continueThread, ' ', h('i', { className: 'ti ti-chevron-double-right' })),
		),
	);
}
