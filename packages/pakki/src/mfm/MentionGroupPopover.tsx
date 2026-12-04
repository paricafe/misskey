/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { host as localHost } from '@@/js/config.js';
import { getPakkiCopy } from '@/core/pakki-copy.js';
import { usePref } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { getStaticImageUrl } from '@/note/media-proxy.js';
import { toUnicodeHost } from '@/mfm/instance-info.js';
import styles from '@/mfm/mention-group.module.scss';
import { useMorphPopover, type MorphFramePayload } from '@/mfm/use-morph-popover.js';
import { cx } from '@/shell/h.js';

export type MentionGroupMember = {
	username: string;
	host: string;
};

type NormalizedMember = {
	key: string;
	username: string;
	host: string;
	canonical: string;
	url: string;
	handleText: string;
	avatarUrl: string;
};

const MAX_VISIBLE_AVATARS = 5;

export const MentionGroupPopover = memo(({ members }: { members: readonly MentionGroupMember[] }) => {
	const anchorEl = useRef<HTMLButtonElement | null>(null);
	const popoverEl = useRef<HTMLDivElement | null>(null);
	const innerEl = useRef<HTMLDivElement | null>(null);
	const disableAnimImg = usePref('disableShowingAnimatedImages');
	const dataSaverAvatar = usePref('dataSaver').avatar;
	const useStaticAvatar = disableAnimImg || dataSaverAvatar;

	const normalizedMembers = useMemo<NormalizedMember[]>(() => {
		const seen = new Set<string>();
		const result: NormalizedMember[] = [];
		for (const raw of members) {
			const username = raw.username.trim();
			const host = (raw.host || localHost).trim();
			if (!username) continue;
			const key = `${username}@${host}`.toLowerCase();
			if (seen.has(key)) continue;
			seen.add(key);

			const unicodeHost = toUnicodeHost(host);
			const isLocal = host === localHost;
			const canonical = isLocal ? `@${username}` : `@${username}@${unicodeHost}`;
			const rawAvatar = `/avatar/@${username}@${host}`;
			result.push({
				key,
				username,
				host,
				canonical,
				url: `/${canonical}`,
				handleText: isLocal ? username : `${username}@${unicodeHost}`,
				avatarUrl: useStaticAvatar ? getStaticImageUrl(rawAvatar) : rawAvatar,
			});
		}
		return result;
	}, [members, useStaticAvatar]);

	const visibleAvatars = useMemo(() => normalizedMembers.slice(0, MAX_VISIBLE_AVATARS), [normalizedMembers]);
	const overflowCount = Math.max(0, normalizedMembers.length - MAX_VISIBLE_AVATARS);
	const ariaLabel = useMemo(() => normalizedMembers.map((m) => m.canonical).join(' '), [normalizedMembers]);
	const popoverAriaLabel = getPakkiCopy('mentionListLabel');

	const onFrame = useCallback(({ progress }: MorphFramePayload) => {
		if (innerEl.current) {
			innerEl.current.style.opacity = Math.max(0, Math.min(1, (progress - 0.08) / 0.74)).toFixed(3);
		}
	}, []);

	const {
		isOpen,
		phase,
		zIndex,
		boxStyle,
		open,
		closeImmediate,
	} = useMorphPopover({
		anchorEl,
		popoverEl,
		innerEl,
		minWidth: 210,
		maxWidth: 360,
		maxHeight: 320,
		viewportPadding: 8,
		onFrame,
	});

	if (normalizedMembers.length === 0) return null;

	return (
		<>
			<button
				ref={anchorEl}
				type="button"
				className={cx(styles.root, isOpen && styles.hiddenPlaceholder)}
				data-mention-group="true"
				data-mention-count={normalizedMembers.length}
				aria-expanded={isOpen ? 'true' : 'false'}
				aria-label={ariaLabel}
				onMouseDown={(ev) => ev.preventDefault()}
				onPointerDown={(ev) => ev.stopPropagation()}
				onClick={(ev) => {
					ev.stopPropagation();
					ev.preventDefault();
					open();
				}}
			>
				<span className={styles.at}>@</span>
				<span className={styles.avatars}>
					{visibleAvatars.map((member, index) => (
						<img
							key={member.key}
							src={member.avatarUrl}
							alt={member.canonical}
							className={cx(styles.avatar, index > 0 && styles.avatarOverlap)}
						/>
					))}
				</span>
				{overflowCount > 0 && <span className={styles.moreCount}>+{overflowCount}</span>}
			</button>

			{isOpen && createPortal(
				<div
					ref={popoverEl}
					className={styles.popover}
					data-mention-group-popover="true"
					data-morph-state={phase}
					data-pakki-layer-z={zIndex}
					role="dialog"
					aria-label={popoverAriaLabel}
					style={{ ...boxStyle, zIndex }}
					onClick={(ev) => ev.stopPropagation()}
				>
					<div
						ref={innerEl}
						className={cx(styles.popoverInner, phase === 'open' && styles.popoverInnerScroll)}
					>
						{normalizedMembers.map((member) => (
							<a
								key={member.key}
								href={member.url}
								className={styles.memberRow}
								data-mention-group-item="true"
								onClick={(ev) => {
									if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
									ev.preventDefault();
									ev.stopPropagation();
									closeImmediate();
									navigateTo(member.url);
								}}
							>
								<span className={styles.rowAt}>@</span>
								<img src={member.avatarUrl} alt="" className={styles.rowAvatar} />
								<span className={styles.rowHandle}>{member.handleText}</span>
							</a>
						))}
					</div>
				</div>,
				window.document.body,
			)}
		</>
	);
});
