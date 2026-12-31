/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { notePage } from '@@/js/note.js';
import { useOptionalPakkiBridge } from '../core/host-context.js';
import { pakkiI18n } from '../core/runtime.js';
import { PakkiMfm } from '../mfm/PakkiMfm.js';
import { cx, h } from '../shell/h.js';
import { PakkiMediaList } from './PakkiMediaList.js';
import { PakkiPoll } from './PakkiPoll.js';
import {
	shouldCollapsePakkiNote,
	usePakkiHeightCollapse,
	usePakkiNoteContext,
	usePakkiShouldAnimate,
} from './note-context.js';
import styles from './pakki-sub-note.module.scss';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

export type PakkiSubNoteContentProps = {
	note: Misskey.entities.Note;
	hideReplyIcon?: boolean;
	mock?: boolean;
	className?: string;
};

export function PakkiSubNoteContent({
	note,
	hideReplyIcon = false,
	mock = false,
	className,
}: PakkiSubNoteContentProps) {
	const bridge = useOptionalPakkiBridge();
	const noteCtx = usePakkiNoteContext();
	const rootElRef = useRef<HTMLDivElement | null>(null);
	const useAnimation = usePakkiShouldAnimate();

	const isLong = useMemo(() => shouldCollapsePakkiNote(note, []), [note]);
	const [filesExpanded, setFilesExpanded] = useState(false);

	useEffect(() => {
		setFilesExpanded(false);
	}, [note.id]);

	const { collapsed, setCollapsed } = usePakkiHeightCollapse({
		elRef: rootElRef,
		initialCollapsed: isLong,
		resetKey: note.id,
	});

	const navigatePath = useCallback((path: string) => {
		if (noteCtx?.onNavigate) {
			noteCtx.onNavigate(path);
		} else if (bridge) {
			bridge.actions.navigate(path);
		}
	}, [bridge, noteCtx]);

	const handleNoteClickToOpen = useCallback((ev: ReactMouseEvent<HTMLDivElement>) => {
		if (!noteCtx?.noteClickToOpen) return;
		ev.stopPropagation();
		if (ev.target instanceof Element && ev.target.closest('a, button, [role="button"], input, textarea, summary, label') != null) {
			return;
		}
		if (typeof window !== 'undefined') {
			const selection = window.document.getSelection();
			if (selection && selection.toString().length > 0) return;
		}
		navigatePath(notePage(note));
	}, [navigatePath, note, noteCtx?.noteClickToOpen]);

	const makeNavHandler = (path: string) => (ev: ReactMouseEvent<HTMLAnchorElement>) => {
		ev.stopPropagation();
		if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && ev.button === 0) {
			ev.preventDefault();
			navigatePath(path);
		}
	};

	const pollTargetPath = notePage(note);

	return h('div', {
		ref: rootElRef,
		className: cx(styles.root, collapsed && styles.collapsed, className),
	},
	h('div', {
		className: cx(noteCtx?.noteClickToOpen && styles.noteClickToOpen),
		'data-pakki-note-open-id': !mock && noteCtx?.noteClickToOpen ? note.id : undefined,
		onClick: noteCtx?.noteClickToOpen ? handleNoteClickToOpen : undefined,
	},
	note.isHidden && h('span', { style: { opacity: 0.5 } }, `(${pakkiI18n.ts.private})`),
	note.deletedAt && h('span', { style: { opacity: 0.5 } }, `(${pakkiI18n.ts.deletedNote})`),
	note.replyId && !hideReplyIcon && h('a', {
		className: styles.reply,
		href: `/notes/${note.replyId}`,
		onClick: makeNavHandler(`/notes/${note.replyId}`),
	}, h('i', { className: 'ti ti-arrow-back-up' })),
	note.text && h(PakkiMfm, {
		text: note.text,
		author: note.user,
		nyaize: 'respect',
		emojiUrls: note.emojis,
		className: '_textAutoSpacing',
	}),
	note.renoteId && h('a', {
		className: styles.rp,
		href: `/notes/${note.renoteId}`,
		onClick: makeNavHandler(`/notes/${note.renoteId}`),
	}, 'RN: ...'),
	),
	note.files && note.files.length > 0 && h('div', {
		className: styles.filesSection,
		onClick: (ev: ReactMouseEvent<HTMLDivElement>) => ev.stopPropagation(),
	},
	h('button', {
		type: 'button',
		className: styles.filesToggle,
		'data-pakki-files-toggle': 'true',
		'aria-expanded': filesExpanded ? 'true' : 'false',
		onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
			ev.stopPropagation();
			setFilesExpanded((prev) => !prev);
		},
	},
	h('i', { className: cx('ti ti-photo', styles.filesToggleIcon), 'aria-hidden': true }),
	h('span', null, pakkiI18n.tsx.withNFiles({ n: note.files.length })),
	h('i', {
		className: cx(
			'ti ti-chevron-down',
			styles.filesToggleChevron,
			filesExpanded && styles.filesToggleChevronOpen,
		),
		'aria-hidden': true,
	}),
	),
	h('div', {
		className: cx(
			styles.filesCollapse,
			filesExpanded && styles.filesCollapseOpen,
			!useAnimation && styles.filesCollapseInstant,
		),
		'data-pakki-files-wrap': 'true',
		'data-expanded': filesExpanded ? 'true' : 'false',
		inert: !filesExpanded ? true : undefined,
	},
	h('div', { className: styles.filesCollapseInner },
		h(PakkiMediaList, {
			mediaList: note.files,
			user: note.user,
			className: styles.filesMediaList,
			onClick: (ev) => ev.stopPropagation(),
		}),
	),
	),
	),
	note.poll && h('details', null,
		h('summary', null, pakkiI18n.ts.poll),
		h(PakkiPoll, {
			noteId: note.id,
			multiple: note.poll.multiple,
			expiresAt: note.poll.expiresAt,
			choices: note.poll.choices,
			author: note.user,
			emojiUrls: note.emojis,
			mock,
			onVote: mock && !noteCtx?.onVotePoll ? (() => {}) : undefined,
		}),
	),
	note.hasPoll && note.poll == null && h('a', {
		href: pollTargetPath,
		onClick: makeNavHandler(pollTargetPath),
	}, `(${pakkiI18n.ts.poll})`),
	isLong && collapsed && h('button', {
		type: 'button',
		className: cx('_button', styles.fade),
		'data-pakki-long-toggle': 'more',
		onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
			ev.stopPropagation();
			setCollapsed(false);
		},
	}, h('span', { className: styles.fadeLabel }, pakkiI18n.ts.showMore)),
	isLong && !collapsed && h('button', {
		type: 'button',
		className: cx('_button', styles.showLess),
		'data-pakki-long-toggle': 'less',
		onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
			ev.stopPropagation();
			setCollapsed(true);
		},
	}, h('span', { className: styles.showLessLabel }, pakkiI18n.ts.showLess)),
	);
}
