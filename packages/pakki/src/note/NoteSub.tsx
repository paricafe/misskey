/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useState, type Ref } from 'react';
import type * as Misskey from 'misskey-js';
import { userPage } from '@@/js/user.js';
import { pakkiApi } from '@/core/api.js';
import { useNoteEntity } from '@/core/entity-store.js';
import { i18n } from '@/core/i18n.js';
import { navigateTo } from '@/core/router.js';
import { getAccount } from '@/core/session.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { checkNoteWordMute } from '@/note/note-helpers.js';
import { NoteHeader } from '@/note/NoteHeader.js';
import styles from '@/note/note-sub.module.scss';
import { Avatar, CwButton } from '@/note/Primitives.js';
import { SubNoteContent } from '@/note/SubNoteContent.js';
import { cx } from '@/shell/h.js';

export function computeThreadLineOpacity(scale: number): string {
	const s = Math.max(0, Math.min(1, scale));
	return s <= 0.005 ? '0' : Math.min(1, s / 0.35).toFixed(3);
}

export const NoteSub = memo(({
	note: initialNote,
	detail = false,
	depth = 1,
	threadContinue = false,
	threadLineScale = 1,
	hasFoldBelow = false,
	threadLineRef,
	hideReplyIcon = false,
	hideAvatar = false,
	embedded = false,
	nested = false,
	mock = false,
	className,
	...rest
}: {
	note: Misskey.entities.Note | null;
	detail?: boolean;
	depth?: number;
	threadContinue?: boolean;
	threadLineScale?: number;
	hasFoldBelow?: boolean;
	threadLineRef?: Ref<HTMLDivElement>;
	hideReplyIcon?: boolean;
	hideAvatar?: boolean;
	embedded?: boolean;
	nested?: boolean;
	mock?: boolean;
	className?: string;
	[attr: `data-${string}`]: string | undefined;
}) => {
	const liveNote = useNoteEntity(initialNote?.id, initialNote ?? undefined) ?? initialNote;
	const me = getAccount();
	const [muted, setMuted] = useState<boolean>(() => Boolean(liveNote && me && checkNoteWordMute(liveNote, me.id, me.mutedWords)));
	const [showContent, setShowContent] = useState(false);
	const [replies, setReplies] = useState<Misskey.entities.Note[]>([]);

	useEffect(() => {
		if (!detail || !liveNote) return;
		let cancelled = false;
		void pakkiApi<Misskey.entities.Note[]>('notes/children', { noteId: liveNote.id, limit: 5 })
			.then((res) => {
				if (!cancelled) setReplies(res);
			})
			.catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [detail, liveNote?.id]);

	if (!liveNote) {
		return <div className={styles.deleted}>{i18n.ts.deletedNote}</div>;
	}

	if (muted) {
		return (
			<div className={styles.muted} onClick={() => setMuted(false)}>
				<small>
					<a
						href={userPage(liveNote.user)}
						onClick={(ev) => {
							ev.stopPropagation();
							if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
							ev.preventDefault();
							navigateTo(userPage(liveNote.user));
						}}
					>
						{liveNote.user.name || liveNote.user.username}
					</a>
					{' · '}
					{i18n.ts.clickToShow}
				</small>
			</div>
		);
	}

	const showThreadLine = threadContinue || hasFoldBelow || (detail && replies.length > 0);
	const clampedScale = hasFoldBelow && !threadContinue ? 0 : Math.max(0, Math.min(1, threadLineScale));
	const lineStyle = clampedScale < 0.999
		? { transform: `scaleY(${clampedScale.toFixed(4)})`, opacity: computeThreadLineOpacity(clampedScale) }
		: undefined;

	return (
		<div
			className={cx(
				styles.root,
				embedded && styles.nestedInThread,
				nested && styles.nestedChild,
				className,
			)}
			data-pakki-thread-node="true"
			{...rest}
		>
			<div className={styles.main}>
				<div className={styles.avatarCol}>
					<Avatar
						user={liveNote.user}
						link={!mock}
						dataAvatarAttr
						className={cx(styles.avatar, hideAvatar && styles.avatarMasked)}
					/>
					{showThreadLine && (
						<div ref={threadLineRef} data-pakki-thread-line="true" className={styles.threadLine} style={lineStyle} />
					)}
				</div>

				<div className={cx(styles.body, (showThreadLine || hasFoldBelow) && styles.bodyWithThread)}>
					<div className={styles.header}>
						<NoteHeader note={liveNote} mock={mock} />
					</div>
					{liveNote.cw != null && (
						<p className={styles.cw}>
							{liveNote.cw !== '' && (
								<MfmRenderer
									text={liveNote.cw}
									author={liveNote.user}
									nyaize="respect"
									className="_textAutoSpacing"
								/>
							)}
							<span style={{ marginLeft: liveNote.cw !== '' ? '8px' : 0 }}>
								<CwButton
									shown={showContent}
									onToggle={() => setShowContent((v) => !v)}
									text={liveNote.text}
									files={liveNote.files}
									poll={liveNote.poll}
								/>
							</span>
						</p>
					)}
					{(liveNote.cw == null || showContent) && (
						<SubNoteContent note={liveNote} hideReplyIcon={hideReplyIcon} className={styles.text} />
					)}
				</div>
			</div>

			{depth < 5 && replies.length > 0 && (
				<div className={cx(styles.repliesWrap, replies.length > 1 && styles.repliesBranch)}>
					{replies.map((r) => (
						<NoteSub key={r.id} note={r} detail depth={depth + 1} nested mock={mock} />
					))}
				</div>
			)}
		</div>
	);
});
