/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { punycodeToUnicode } from '../../core/caches.js';
import { usePakkiCopy, usePakkiPreferences, usePakkiRouter, usePakkiSession } from '../../core/context.js';
import { appendStaticFlag } from '../../core/emojis.js';
import { remapProgress } from '../../core/motion.js';
import styles from './motion.module.scss';
import { useMorphPopover } from './useMorphPopover.js';

export type MentionGroupMember = {
	username: string;
	host: string | null;
};

type NormalizedMember = {
	key: string;
	username: string;
	host: string;
	canonical: string;
	path: string;
	handleText: string;
	avatarUrl: string;
};

const MAX_VISIBLE_AVATARS = 5;

function resolveLocalHost(uri: string): string {
	try {
		return new URL(uri).host;
	} catch {
		return typeof window !== 'undefined' ? window.location.host : 'localhost';
	}
}

export function MentionGroup(props: {
	members: readonly MentionGroupMember[];
}) {
	const { store: router } = usePakkiRouter();
	const { state: sessionState } = usePakkiSession();
	const { state: prefs } = usePakkiPreferences();
	const { format } = usePakkiCopy();

	const anchorEl = useRef<HTMLButtonElement | null>(null);
	const popoverEl = useRef<HTMLDivElement | null>(null);
	const innerEl = useRef<HTMLDivElement | null>(null);
	const localHost = resolveLocalHost(sessionState.meta.uri);

	const normalizedMembers = useMemo<NormalizedMember[]>(() => {
		const seen = new Set<string>();
		const out: NormalizedMember[] = [];
		for (const raw of props.members) {
			const username = raw.username.trim();
			const host = (raw.host || localHost).trim();
			if (!username) continue;
			const key = `${username}@${host}`.toLowerCase();
			if (seen.has(key)) continue;
			seen.add(key);

			const unicodeHost = punycodeToUnicode(host);
			const isLocal = host === localHost;
			const canonical = isLocal ? `@${username}` : `@${username}@${unicodeHost}`;
			const rawAvatar = `/avatar/@${username}@${host}`;
			out.push({
				key,
				username,
				host,
				canonical,
				path: `/${canonical}`,
				handleText: isLocal ? username : `${username}@${unicodeHost}`,
				avatarUrl: appendStaticFlag(rawAvatar, prefs.disableAnimatedImages),
			});
		}
		return out;
	}, [localHost, prefs.disableAnimatedImages, props.members]);

	const {
		isOpen,
		phase,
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
		onFrame: ({ progress }) => {
			if (innerEl.current) {
				innerEl.current.style.opacity = remapProgress(progress, 0.08, 0.82).toFixed(3);
			}
		},
	});

	if (normalizedMembers.length === 0) {
		return null;
	}

	const visibleAvatars = normalizedMembers.slice(0, MAX_VISIBLE_AVATARS);
	const overflowCount = Math.max(0, normalizedMembers.length - MAX_VISIBLE_AVATARS);
	const ariaLabel = format('mentionGroupTitle', { count: normalizedMembers.length });

	return (
		<>
			<button
				ref={anchorEl}
				type="button"
				className={`${styles.mentionRoot} ${isOpen ? styles.hiddenPlaceholder : ''}`}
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
				<span className={styles.mentionAt}>@</span>
				<span className={styles.mentionAvatars}>
					{visibleAvatars.map((member, index) => (
						<img
							key={member.key}
							src={member.avatarUrl}
							alt={member.canonical}
							className={`${styles.mentionAvatar} ${index > 0 ? styles.mentionAvatarOverlap : ''}`}
							loading="lazy"
						/>
					))}
				</span>
				{overflowCount > 0 ? (
					<span className={styles.mentionMoreCount}>+{overflowCount}</span>
				) : null}
			</button>

			{isOpen && typeof window !== 'undefined' && window.document.body
				? createPortal(
					<div
						ref={popoverEl}
						className={styles.mentionPopover}
						data-mention-group-popover="true"
						data-morph-state={phase}
						role="dialog"
						aria-label={ariaLabel}
						style={boxStyle}
						onClick={(ev) => ev.stopPropagation()}
					>
						<div
							ref={innerEl}
							className={`${styles.mentionPopoverInner} ${phase === 'open' ? styles.mentionPopoverInnerScroll : ''}`}
						>
							{normalizedMembers.map((member) => (
								<a
									key={member.key}
									href={member.path}
									className={styles.mentionMemberRow}
									data-mention-group-item="true"
									onClick={(ev) => {
										ev.preventDefault();
										closeImmediate();
										router.navigate(member.path, 'push');
									}}
								>
									<span className={styles.mentionRowAt}>@</span>
									<img src={member.avatarUrl} alt="" className={styles.mentionRowAvatar} loading="lazy" />
									<span className={styles.mentionRowHandle}>{member.handleText}</span>
								</a>
							))}
						</div>
					</div>,
					window.document.body,
				)
				: null}
		</>
	);
}
