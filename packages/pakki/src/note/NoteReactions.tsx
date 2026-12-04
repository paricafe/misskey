/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useMemo, useState } from 'react';
import { char2fluentEmojiFilePath, char2twemojiFilePath } from '@@/js/emoji-base.js';
import { getCustomEmojiImagePath, getEmojiNameFromReaction, isCustomEmojiImagePath, isLocalCustomEmojiReaction } from '@@/js/emoji-name.js';
import { colorizeEmoji, getUnicodeEmojiOrNull, isSupportedEmoji } from '@@/js/emojilist.js';
import { pakkiApi } from '@/core/api.js';
import { applyNoteUpdatedEvent } from '@/core/entity-store.js';
import { i18n } from '@/core/i18n.js';
import { alertDialog, confirmDialog, openReactionPicker } from '@/core/overlay.js';
import { Icon } from '@/ui/index.js';
import { usePref } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { getAccount, getCustomEmoji } from '@/core/session.js';
import { getProxiedImageUrl, getStaticImageUrl } from '@/note/media-proxy.js';
import styles from '@/note/note-reactions.module.scss';
import { cx } from '@/shell/h.js';

export const ReactionIcon = memo(({
	reaction,
	emojiUrl,
	limitWidth = false,
	noStyle = false,
}: {
	reaction: string;
	emojiUrl?: string;
	limitWidth?: boolean;
	noStyle?: boolean;
}) => {
	const emojiStyle = usePref('emojiStyle');
	const disableAnim = usePref('disableShowingAnimatedImages');
	const [errored, setErrored] = useState(false);
	const rawImgStyle = noStyle
		? { width: '100%', height: '100%', objectFit: 'contain' as const, pointerEvents: 'none' as const }
		: undefined;

	if (reaction[0] === ':') {
		const emojiName = getEmojiNameFromReaction(reaction);
		const isLocal = isLocalCustomEmojiReaction(reaction);
		const rawUrl = emojiUrl ?? (isLocal ? getCustomEmoji(emojiName)?.url : getCustomEmojiImagePath(emojiName, null));
		if (errored || !rawUrl) {
			return (
				<img
					className={noStyle ? undefined : cx(styles.icon, limitWidth && styles.limitWidth)}
					style={rawImgStyle}
					src="/client-assets/dummy.png"
					alt={`:${emojiName}:`}
				/>
			);
		}
		const proxied = isCustomEmojiImagePath(rawUrl) ? rawUrl : getProxiedImageUrl(rawUrl, 'emoji', false, true);
		const finalUrl = disableAnim ? getStaticImageUrl(proxied) : proxied;
		return (
			<img
				className={noStyle ? undefined : cx(styles.icon, limitWidth && styles.limitWidth)}
				style={rawImgStyle}
				src={finalUrl}
				alt={`:${emojiName}:`}
				decoding="async"
				draggable={false}
				onError={() => setErrored(true)}
			/>
		);
	}

	if (emojiStyle === 'native') {
		return <span style={{ pointerEvents: 'none' }}>{colorizeEmoji(reaction)}</span>;
	}
	const src = emojiStyle === 'twemoji' ? char2twemojiFilePath(reaction) : char2fluentEmojiFilePath(reaction);
	return <img className={noStyle ? undefined : styles.icon} style={rawImgStyle} src={src} alt={reaction} decoding="async" draggable={false} />;
});

function canReactWithEmoji(reaction: string): boolean {
	if (!getAccount()) return false;
	return isLocalCustomEmojiReaction(reaction)
		? getCustomEmoji(getEmojiNameFromReaction(reaction)) != null
		: isSupportedEmoji(reaction);
}

const ReactionPill = memo(({
	noteId,
	reaction,
	count,
	emojiUrl,
	myReaction,
	mock,
	onMockToggle,
}: {
	noteId: string;
	reaction: string;
	count: number;
	emojiUrl?: string;
	myReaction: string | null | undefined;
	mock: boolean;
	onMockToggle?: (reaction: string) => void;
}) => {
	const size = usePref('reactionsDisplaySize');
	const limitWidth = usePref('limitWidthOfReaction');
	const confirmOnReact = usePref('confirmOnReact');
	const canToggle = canReactWithEmoji(reaction);
	const isReacted = myReaction != null && myReaction.replace(/@\./g, '') === reaction.replace(/@\./g, '');

	const onClick = useCallback(async (ev: React.MouseEvent<HTMLButtonElement>) => {
		ev.stopPropagation();
		if (!canToggle) return;
		const me = getAccount();
		if (!me) return;

		if (mock && onMockToggle) {
			onMockToggle(reaction);
			return;
		}

		if (myReaction) {
			const same = myReaction.replace(/@\./g, '') === reaction.replace(/@\./g, '');
			const ok = await confirmDialog(same ? i18n.ts.cancelReactionConfirm : i18n.ts.changeReactionConfirm);
			if (!ok) return;
			await pakkiApi('notes/reactions/delete', { noteId });
			applyNoteUpdatedEvent({ id: noteId, type: 'unreacted', body: { reaction: myReaction, userId: me.id } }, me.id);
			if (!same) {
				await pakkiApi('notes/reactions/create', { noteId, reaction });
				const localEmoji = getCustomEmoji(getEmojiNameFromReaction(reaction));
				applyNoteUpdatedEvent({
					id: noteId,
					type: 'reacted',
					body: { reaction, emoji: localEmoji ? { name: localEmoji.name, url: localEmoji.url } : undefined, userId: me.id },
				}, me.id);
			}
			return;
		}

		if (confirmOnReact) {
			const ok = await confirmDialog(i18n.tsx.reactAreYouSure({ emoji: reaction.replace('@.', '') }));
			if (!ok) return;
		}
		await pakkiApi('notes/reactions/create', { noteId, reaction });
		const localEmoji = getCustomEmoji(getEmojiNameFromReaction(reaction));
		if (localEmoji != null || getUnicodeEmojiOrNull(reaction) != null) {
			applyNoteUpdatedEvent({
				id: noteId,
				type: 'reacted',
				body: { reaction, emoji: localEmoji ? { name: localEmoji.name, url: localEmoji.url } : undefined, userId: me.id },
			}, me.id);
		}
	}, [canToggle, confirmOnReact, mock, myReaction, noteId, onMockToggle, reaction]);

	return (
		<button
			type="button"
			className={cx(
				'_button',
				styles.reactionBtn,
				isReacted && styles.reacted,
				canToggle && styles.canToggle,
				size === 'small' && styles.small,
				size === 'large' && styles.large,
			)}
			onClick={(ev) => { void onClick(ev); }}
		>
			<ReactionIcon reaction={reaction} emojiUrl={emojiUrl} limitWidth={limitWidth} />
			<span className={styles.count}>{count}</span>
		</button>
	);
});

export const NoteReactions = memo(({
	noteId,
	reactions,
	reactionEmojis,
	myReaction,
	maxNumber = 16,
	canAddReaction = true,
	mock = false,
	onMockToggle,
}: {
	noteId: string;
	reactions: Record<string, number>;
	reactionEmojis?: Record<string, string>;
	myReaction: string | null | undefined;
	maxNumber?: number;
	canAddReaction?: boolean;
	mock?: boolean;
	onMockToggle?: (reaction: string) => void;
}) => {
	const availableFirst = usePref('showAvailableReactionsFirstInNote');

	const { entries, hasMore } = useMemo(() => {
		const safeReactions = (reactions as Record<string, number> | undefined) ?? {};
		const rawEntries = Object.entries(safeReactions).filter(([, cnt]) => cnt !== 0);
		const sorted = [...rawEntries].sort(([aEmoji, aCnt], [bEmoji, bCnt]) => {
			if (availableFirst) {
				const ca = canReactWithEmoji(aEmoji);
				const cb = canReactWithEmoji(bEmoji);
				if (ca !== cb) return ca ? -1 : 1;
			}
			return bCnt - aCnt;
		});
		const trimmed = sorted.slice(0, maxNumber);
		if (myReaction && !trimmed.some(([r]) => r === myReaction) && safeReactions[myReaction] > 0) {
			trimmed.push([myReaction, safeReactions[myReaction]]);
		}
		return { entries: trimmed, hasMore: rawEntries.length > maxNumber };
	}, [availableFirst, maxNumber, myReaction, reactions]);

	const me = getAccount();
	const onPickNewReaction = useCallback((ev: React.MouseEvent<HTMLButtonElement>) => {
		ev.stopPropagation();
		const anchor = ev.currentTarget;
		openReactionPicker(anchor, async (reaction) => {
			if (mock && onMockToggle) {
				onMockToggle(reaction);
				return;
			}
			const account = getAccount();
			if (!account) {
				await alertDialog(i18n.ts.signinRequired, 'info');
				return;
			}
			try {
				if (myReaction != null) {
					await pakkiApi('notes/reactions/delete', { noteId });
					applyNoteUpdatedEvent({ id: noteId, type: 'unreacted', body: { reaction: myReaction, userId: account.id } }, account.id);
				}
				await pakkiApi('notes/reactions/create', { noteId, reaction });
				const localEmoji = reaction[0] === ':' ? getCustomEmoji(getEmojiNameFromReaction(reaction)) : undefined;
				applyNoteUpdatedEvent({
					id: noteId,
					type: 'reacted',
					body: { reaction, emoji: localEmoji ? { name: localEmoji.name, url: localEmoji.url } : undefined, userId: account.id },
				}, account.id);
			} catch (err) {
				await alertDialog(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
			}
		}, { mode: 'reaction' });
	}, [mock, myReaction, noteId, onMockToggle]);

	if (entries.length === 0) return null;

	return (
		<div className={styles.root} style={{ marginTop: '6px' }}>
			{entries.map(([reaction, count]) => (
				<ReactionPill
					key={reaction}
					noteId={noteId}
					reaction={reaction}
					count={count}
					emojiUrl={reactionEmojis?.[getEmojiNameFromReaction(reaction)]}
					myReaction={myReaction}
					mock={mock}
					onMockToggle={onMockToggle}
				/>
			))}
			{me && canAddReaction && (
				<button
					type="button"
					className={cx('_button', styles.addReactionBtn)}
					aria-label={i18n.ts.reaction}
					title={i18n.ts.reaction}
					data-pakki-add-reaction="true"
					onClick={onPickNewReaction}
				>
					<Icon name="plus" size={14} />
				</button>
			)}
			{hasMore && (
				<a
					href={`/notes/${noteId}/reactions`}
					className={styles.moreLink}
					onClick={(ev) => {
						ev.stopPropagation();
						if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
						ev.preventDefault();
						navigateTo(`/notes/${noteId}/reactions`);
					}}
				>
					{i18n.ts.more}
				</a>
			)}
		</div>
	);
});
