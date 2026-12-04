/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useMemo, useSyncExternalStore, type CSSProperties, type MouseEvent } from 'react';
import type * as Misskey from 'misskey-js';
import { host as localHost } from '@@/js/config.js';
import { extractAvgColorFromBlurhash } from '@@/js/extract-avg-color-from-blurhash.js';
import { dateTimeFormat } from '@@/js/intl-const.js';
import { parseTime, formatRelativeTime } from '@@/js/relative-time.js';
import { acct as formatAcct, userPage } from '@@/js/user.js';
import { i18n } from '@/core/i18n.js';
import { usePref } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { getInstanceDomainStyle, toUnicodeHost } from '@/mfm/instance-info.js';
import { InstanceMorphPopover } from '@/mfm/InstanceMorphPopover.js';
import { getStaticImageUrl } from '@/note/media-proxy.js';
import styles from '@/note/primitives.module.scss';
import { cx } from '@/shell/h.js';

let clockNow = typeof window !== 'undefined' ? window.Date.now() : Date.now();
let clockTimer: number | null = null;
const clockListeners = new Set<() => void>();

function ensureClockStarted(): void {
	if (clockTimer != null || typeof window === 'undefined') return;
	clockTimer = window.setInterval(() => {
		const next = window.Date.now();
		if (Math.abs(next - clockNow) >= 500) {
			clockNow = next;
			for (const fn of clockListeners) fn();
		}
	}, 1000);
}

function subscribeClock(listener: () => void): () => void {
	clockListeners.add(listener);
	ensureClockStarted();
	return () => {
		clockListeners.delete(listener);
		if (clockListeners.size === 0 && clockTimer != null && typeof window !== 'undefined') {
			window.clearInterval(clockTimer);
			clockTimer = null;
		}
	};
}

function getClockSnapshot(): number {
	return clockNow;
}

export function useLowresTime(): number {
	return useSyncExternalStore(subscribeClock, getClockSnapshot, getClockSnapshot);
}

export const Avatar = memo(({
	user,
	link = false,
	indicator = false,
	className,
	dataAvatarAttr,
}: {
	user: Misskey.entities.UserLite;
	link?: boolean;
	indicator?: boolean;
	className?: string;
	dataAvatarAttr?: boolean;
}) => {
	const disableAnimImg = usePref('disableShowingAnimatedImages');
	const dataSaverAvatar = usePref('dataSaver').avatar;
	const rawUrl = user.avatarUrl ?? '';
	const url = (disableAnimImg || dataSaverAvatar) && rawUrl ? getStaticImageUrl(rawUrl) : rawUrl;
	const avgColor = useMemo(() => {
		if (!user.avatarBlurhash) return undefined;
		try {
			return extractAvgColorFromBlurhash(user.avatarBlurhash);
		} catch {
			return undefined;
		}
	}, [user.avatarBlurhash]);

	const style: CSSProperties | undefined = avgColor ? { color: avgColor } : undefined;
	const title = formatAcct(user);
	const href = link ? userPage(user) : undefined;
	const onlineStatus = (user as { onlineStatus?: string }).onlineStatus;
	const indicatorClass = indicator && (onlineStatus === 'online' || onlineStatus === 'active' || onlineStatus === 'offline')
		? (onlineStatus === 'online' ? styles.statusOnline : onlineStatus === 'active' ? styles.statusActive : styles.statusOffline)
		: null;
	const inner = (
		<>
			<img
				className={styles.avatarInner}
				src={url || '/client-assets/dummy.png'}
				alt=""
				decoding="async"
				draggable={false}
				style={avgColor ? { backgroundColor: avgColor } : undefined}
			/>
			{indicatorClass && <div className={cx(styles.avatarIndicator, indicatorClass)} />}
		</>
	);

	if (link && href) {
		return (
			<a
				href={href}
				className={cx('_noSelect', styles.avatarRoot, className)}
				style={style}
				title={title}
				data-pakki-thread-avatar={dataAvatarAttr ? 'true' : undefined}
				onClick={(ev: MouseEvent<HTMLAnchorElement>) => {
					ev.stopPropagation();
					if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
					ev.preventDefault();
					navigateTo(href);
				}}
			>
				{inner}
			</a>
		);
	}

	return (
		<span
			className={cx('_noSelect', styles.avatarRoot, className)}
			style={style}
			title={title}
			data-pakki-thread-avatar={dataAvatarAttr ? 'true' : undefined}
		>
			{inner}
		</span>
	);
});

export const TimeText = memo(({
	time,
	mode = 'relative',
	colored = false,
}: {
	time: Date | string | number | null;
	mode?: 'relative' | 'absolute' | 'detail';
	colored?: boolean;
}) => {
	const now = useLowresTime();
	const parsed = parseTime(time);
	const invalid = Number.isNaN(parsed);
	const absolute = !invalid ? dateTimeFormat.format(parsed) : i18n.ts._ago.invalid;
	const ago = (now - parsed) / 1000;

	const relative = useMemo(() => {
		if (mode === 'absolute') return '';
		if (invalid) return i18n.ts._ago.invalid;
		return formatRelativeTime(ago, {
			ago: i18n.tsx._ago,
			timeIn: i18n.tsx._timeIn,
			justNow: i18n.ts._ago.justNow,
		});
	}, [ago, invalid, mode]);

	return (
		<time
			title={absolute}
			className={cx(
				colored && ago > 60 * 60 * 24 * 90 && styles.timeOld1,
				colored && ago > 60 * 60 * 24 * 180 && styles.timeOld2,
			)}
		>
			{invalid ? i18n.ts._ago.invalid
				: mode === 'relative' ? relative
				: mode === 'absolute' ? absolute
				: `${absolute} (${relative})`}
		</time>
	);
});

export const UserNameText = memo(({ user }: { user: Misskey.entities.UserLite }) => (
	<span className={styles.userName}>{user.name || user.username}</span>
));

export const AcctText = memo(({
	user,
	detail = false,
	interactiveHost = false,
}: {
	user: Misskey.entities.UserLite;
	detail?: boolean;
	interactiveHost?: boolean;
}) => {
	const localUnicode = toUnicodeHost(localHost);
	const unicodeHost = user.host ? toUnicodeHost(user.host) : '';
	const hostStyle = useMemo(
		() => (user.host ? getInstanceDomainStyle(user.instance?.themeColor) : null),
		[user.host, user.instance?.themeColor],
	);

	return (
		<span className={styles.acct}>
			<span>@{user.username}</span>
			{interactiveHost && user.host ? (
				<InstanceMorphPopover
					host={user.host}
					initialInstance={user.instance}
					triggerStyle={hostStyle}
					muted={hostStyle == null}
				/>
			) : user.host ? (
				<span className={cx(hostStyle == null && styles.mutedHost)} style={hostStyle ?? undefined}>
					@{unicodeHost}
				</span>
			) : interactiveHost && detail ? (
				<InstanceMorphPopover host={localHost} isLocal muted />
			) : detail ? (
				<span className={styles.mutedHost}>@{localUnicode}</span>
			) : null}
		</span>
	);
});

export const CwButton = memo(({
	shown,
	onToggle,
	text,
	renote,
	files,
	poll,
}: {
	shown: boolean;
	onToggle: () => void;
	text: string | null;
	renote?: Misskey.entities.Note | null;
	files?: Misskey.entities.DriveFile[];
	poll?: Misskey.entities.Note['poll'] | null;
}) => {
	const label = useMemo(() => {
		const parts: string[] = [];
		if (text) parts.push(i18n.tsx._cw.chars({ count: text.length }));
		if (renote) parts.push(i18n.ts.quote);
		if (files && files.length > 0) parts.push(i18n.tsx._cw.files({ count: files.length }));
		if (poll != null) parts.push(i18n.ts.poll);
		return parts.join(' / ');
	}, [files, poll, renote, text]);

	return (
		<button
			type="button"
			className={styles.cwBtn}
			onClick={(ev) => {
				ev.stopPropagation();
				onToggle();
			}}
		>
			<b>{shown ? i18n.ts._cw.hide : i18n.ts._cw.show}</b>
			{!shown && label && <span className={styles.cwLabel}>{label}</span>}
		</button>
	);
});

export const LoadingSpinner = memo(({ inline = false }: { inline?: boolean }) => (
	<span className={cx(styles.spinner, inline && styles.spinnerInline)}>
		<i className="ti ti-loader-2" />
	</span>
));
