/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useMemo, useState, type MouseEvent } from 'react';
import type * as Misskey from 'misskey-js';
import { shouldCollapsed } from '@@/js/collapsed.js';
import { i18n } from '@/core/i18n.js';
import { usePref } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { shouldAnimatePakki } from '@/core/motion.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { NoteMediaGrid } from '@/note/NoteMediaGrid.js';
import { NotePoll } from '@/note/NotePoll.js';
import styles from '@/note/sub-note.module.scss';
import { cx } from '@/shell/h.js';

export const SubNoteContent = memo(({
	note,
	hideReplyIcon = false,
	className,
}: {
	note: Misskey.entities.Note;
	hideReplyIcon?: boolean;
	className?: string;
}) => {
	const clickToOpen = usePref('noteClickToOpen');
	const isLong = useMemo(() => shouldCollapsed(note, []), [note]);
	const [collapsed, setCollapsed] = useState(isLong);
	const [filesExpanded, setFilesExpanded] = useState(false);
	const useAnimation = shouldAnimatePakki();

	const handleNoteClick = (ev: MouseEvent<HTMLDivElement>) => {
		if (!clickToOpen) return;
		if (ev.target instanceof Element && ev.target.closest('a, button, [role="button"], input, textarea, summary, label') != null) {
			return;
		}
		if (window.document.getSelection()?.toString().length === 0) {
			ev.stopPropagation();
			navigateTo(`/notes/${note.id}`);
		}
	};

	return (
		<div className={cx(styles.root, isLong && collapsed && styles.collapsed, className)}>
			<div className={cx(clickToOpen && styles.noteClickToOpen)} onClick={handleNoteClick}>
				{note.isHidden && <span style={{ opacity: 0.5 }}>({i18n.ts.private})</span>}
				{'deletedAt' in note && note.deletedAt && <span style={{ opacity: 0.5 }}>({i18n.ts.deletedNote})</span>}
				{note.replyId && !hideReplyIcon && (
					<a
						href={`/notes/${note.replyId}`}
						className={styles.reply}
						onClick={(ev) => {
							ev.stopPropagation();
							if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
							ev.preventDefault();
							navigateTo(`/notes/${note.replyId}`);
						}}
					>
						<i className="ti ti-arrow-back-up" />
					</a>
				)}
				{note.text && (
					<MfmRenderer
						text={note.text}
						author={note.user}
						nyaize="respect"
						emojiUrls={note.emojis}
						className="_textAutoSpacing"
					/>
				)}
				{note.renoteId && (
					<a
						href={`/notes/${note.renoteId}`}
						className={styles.rp}
						onClick={(ev) => {
							ev.stopPropagation();
							if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
							ev.preventDefault();
							navigateTo(`/notes/${note.renoteId}`);
						}}
					>
						RN: ...
					</a>
				)}
			</div>

			{note.files && note.files.length > 0 && (
				<div className={styles.filesSection} onClick={(ev) => ev.stopPropagation()}>
					<button
						type="button"
						className={styles.filesToggle}
						data-pakki-files-toggle="true"
						aria-expanded={filesExpanded ? 'true' : 'false'}
						onClick={(ev) => {
							ev.stopPropagation();
							setFilesExpanded((v) => !v);
						}}
					>
						<i className={cx('ti ti-photo', styles.filesToggleIcon)} aria-hidden="true" />
						<span>{i18n.tsx.withNFiles({ n: note.files.length })}</span>
						<i
							className={cx('ti ti-chevron-down', styles.filesToggleChevron, filesExpanded && styles.filesToggleChevronOpen)}
							aria-hidden="true"
						/>
					</button>
					<div
						className={cx(
							styles.filesCollapse,
							filesExpanded && styles.filesCollapseOpen,
							!useAnimation && styles.filesCollapseInstant,
						)}
						data-pakki-files-wrap="true"
						data-expanded={filesExpanded ? 'true' : 'false'}
						inert={!filesExpanded ? true : undefined}
					>
						<div className={styles.filesCollapseInner}>
							<NoteMediaGrid mediaList={note.files} />
						</div>
					</div>
				</div>
			)}

			{note.poll && (
				<details>
					<summary>{i18n.ts.poll}</summary>
					<NotePoll noteId={note.id} poll={note.poll} author={note.user} emojiUrls={note.emojis} />
				</details>
			)}

			{note.hasPoll && note.poll == null && (
				<a
					href={`/notes/${note.id}`}
					onClick={(ev) => {
						ev.stopPropagation();
						if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
						ev.preventDefault();
						navigateTo(`/notes/${note.id}`);
					}}
				>
					({i18n.ts.poll})
				</a>
			)}

			{isLong && collapsed && (
				<button
					type="button"
					className={cx('_button', styles.fade)}
					data-pakki-long-toggle="more"
					onClick={(ev) => {
						ev.stopPropagation();
						setCollapsed(false);
					}}
				>
					<span className={styles.fadeLabel}>{i18n.ts.showMore}</span>
				</button>
			)}

			{isLong && !collapsed && (
				<button
					type="button"
					className={cx('_button', styles.showLess)}
					data-pakki-long-toggle="less"
					onClick={(ev) => {
						ev.stopPropagation();
						setCollapsed(true);
					}}
				>
					<span className={styles.showLessLabel}>{i18n.ts.showLess}</span>
				</button>
			)}
		</div>
	);
});
