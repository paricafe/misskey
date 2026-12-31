/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { host as configHost, url as configUrl } from '@@/js/config.js';
import { dateTimeFormat } from '@@/js/intl-const.js';
import { pakkiApi } from '../../core/api-client.js';
import { ingestPakkiNotes, ingestPakkiUsers } from '../../core/entity-store.js';
import { useOptionalPakkiBridge, usePakkiSnapshotField } from '../../core/host-context.js';
import { copyPakkiClipboardText, pakkiI18n } from '../../core/runtime.js';
import { PakkiAcct } from '../../mfm/PakkiAcct.js';
import { PakkiMfm } from '../../mfm/PakkiMfm.js';
import { PakkiMention, PakkiTime } from '../../mfm/PakkiMfmLeafNodes.js';
import { toUnicodeHost } from '../../mfm/instance-info.js';
import { usePakkiMfmContext } from '../../mfm/mfm-context.js';
import { PakkiNote } from '../../note/PakkiNote.js';
import { PakkiUserName } from '../../note/PakkiUserName.js';
import { usePakkiNoteContext } from '../../note/note-context.js';
import { formatPakkiNumber } from '../../note/pakki-note-actions.js';
import { handleExternalLinkClick, openExternalLinkMenu } from '../../overlays/PakkiExternalLink.js';
import { pakkiApiWithDialog, pakkiPopupMenu, pakkiToast } from '../../overlays/PakkiOverlayHost.js';
import { sanitizeSameOriginPath } from '../../runtime/safe-url.js';
import { cx, Fragment, h } from '../../shell/h.js';
import { PakkiAvatar } from '../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiOmit, PakkiRolePreview } from '../../ui/PakkiDisplayPrimitives.js';
import { PakkiInfo } from '../../ui/PakkiInfo.js';
import { PakkiPullToRefresh } from '../../ui/PakkiPullToRefresh.js';
import { PakkiTextarea } from '../../ui/PakkiTextarea.js';
import {
	PakkiFollowButton,
	isPakkiUserFollowersVisibleForMe,
	isPakkiUserFollowingVisibleForMe,
} from '../shared/PakkiUserCard.js';
import { acct as formatAcct, userPage } from '../shared/route-url.js';
import {
	PakkiUserNotesTimeline,
	isPakkiUserDeleted,
	isViewerMatchingPakkiUser,
	resolvePakkiUserViewer,
	usePakkiUserPane,
} from './PakkiUserTabs.js';
import styles from './pakki-user.module.scss';
import type { PakkiMenuItemInput } from '../../overlays/PakkiMenu.js';
import type { PakkiSnapshot, PakkiUserSummary } from '../../core/types.js';
import type * as Misskey from 'misskey-js';
import type { ChangeEvent, CSSProperties, MouseEvent as ReactMouseEvent, ReactNode } from 'react';

type ProfileHeadingUser = Misskey.entities.UserLite | (Pick<Misskey.entities.UserLite, 'username' | 'host' | 'name'> & { avatarUrl: string | null });

export function PakkiProfileHeading({ user, bannerSrc, renderFlags, children }: {
	user: ProfileHeadingUser;
	bannerSrc?: string | null;
	renderFlags?: (mobile: boolean) => ReactNode;
	children?: ReactNode;
}) {
	const heading = (mobile: boolean) => h('div', { className: mobile ? styles.mobileTitle : styles.bannerTitle },
		h('h1', {
			className: mobile ? styles.mobileDisplayName : styles.displayName,
			'data-pakki-profile-part': 'name',
		}, 'id' in user ? h(PakkiUserName, { user, nowrap: !mobile }) : user.name || user.username),
		h('div', { className: mobile ? styles.mobileTitleMetaRow : styles.titleMetaRow },
			h('span', { className: styles.username },
				h(PakkiAcct, { user, detail: true, interactiveHost: Boolean(renderFlags) }),
			),
			renderFlags?.(mobile),
		),
	);

	return h(Fragment, null,
		h('div', { className: styles.bannerContainer },
			h('div', {
				className: styles.banner,
				'data-pakki-user-banner': 'true',
				style: bannerSrc ? { backgroundImage: `url("${bannerSrc.replaceAll('"', '\\"')}")` } : undefined,
			}, h('div', { className: styles.bannerFade })),
			children,
			heading(false),
		),
		h(PakkiAvatar, {
			user,
			indicator: true,
			forceShowDecoration: true,
			className: styles.profileAvatar,
		}),
		heading(true),
	);
}

export type PakkiBirthdayParts = {
	year: number;
	month: number;
	day: number;
};

export function parsePakkiBirthday(birthdate: string | null | undefined): PakkiBirthdayParts | null {
	if (!birthdate) return null;
	const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(birthdate.trim());
	if (!match) return null;
	const year = Number.parseInt(match[1]!, 10);
	const month = Number.parseInt(match[2]!, 10);
	const day = Number.parseInt(match[3]!, 10);
	if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
	if (month < 1 || month > 12 || day < 1 || day > 31) return null;
	return { year, month, day };
}

export function formatPakkiBirthdayDisplay(birthdate: string): string {
	const parsed = parsePakkiBirthday(birthdate);
	if (!parsed) return birthdate.replaceAll('-', '/');
	const yyyy = String(parsed.year).padStart(4, '0');
	const mm = String(parsed.month).padStart(2, '0');
	const dd = String(parsed.day).padStart(2, '0');
	return `${yyyy}/${mm}/${dd}`;
}

export function calcPakkiUserAge(birthdate: string, now = new Date()): number {
	const parsed = parsePakkiBirthday(birthdate);
	if (!parsed) return Number.NaN;
	const nowYear = now.getFullYear();
	const nowMonth = now.getMonth() + 1;
	const nowDay = now.getDate();

	let age = nowYear - parsed.year;
	if (nowMonth < parsed.month || (nowMonth === parsed.month && nowDay < parsed.day)) {
		age -= 1;
	}
	return age;
}

function isLeapYear(year: number): boolean {
	return (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
}

export function isPakkiUserBirthday(birthday: string | null | undefined, now = new Date()): boolean {
	const parsed = parsePakkiBirthday(birthday);
	if (!parsed) return false;
	const y = now.getFullYear();
	const m = now.getMonth() + 1;
	const d = now.getDate();
	if (parsed.month === 2 && parsed.day === 29 && m === 3 && d === 1 && !isLeapYear(y)) {
		return true;
	}
	return m === parsed.month && d === parsed.day;
}

export function canPakkiDirectMessageUser(
	target: Pick<Misskey.entities.UserDetailed, 'id' | 'host'> & { canChat?: boolean },
	me: Pick<PakkiUserSummary, 'id' | 'chatAvailability' | 'chatAvailable'> | null | undefined,
	federation: PakkiSnapshot['federation'],
): boolean {
	if (me == null) return false;
	if (me.id != null && target.id === me.id) return false;
	if (target.host == null) {
		const chatAvailability = me.chatAvailability ?? (me.chatAvailable ? 'available' : 'unavailable');
		return chatAvailability === 'available' && target.canChat !== false;
	}
	return federation !== 'none';
}

export type PakkiUserHomeTabProps = {
	user: Misskey.entities.UserDetailed;
	disableNotes?: boolean;
	className?: string;
	style?: CSSProperties;
	onRefresh?: () => Promise<void>;
	onUpdateUser?: (user: Misskey.entities.UserDetailed) => void;
	onUserMutated?: (patch: Partial<Misskey.entities.UserDetailed>) => void;
	onNavigate?: (path: string) => void;
};

export function PakkiUserHomeTab({
	user: propUser,
	disableNotes = false,
	className,
	style,
	onRefresh,
	onUpdateUser,
	onUserMutated,
	onNavigate,
}: PakkiUserHomeTabProps) {
	const refreshNotes = useRef<(() => Promise<void>) | null>(null);
	const bridge = useOptionalPakkiBridge();
	const snapshotUser = usePakkiSnapshotField('user');
	const snapshotLocalHost = usePakkiSnapshotField('localHost');
	const snapshotFederation = usePakkiSnapshotField('federation');
	const snapshotPullToRefresh = usePakkiSnapshotField('enablePullToRefresh');
	const mfmCtx = usePakkiMfmContext();
	const noteCtx = usePakkiNoteContext();

	const [user, setUser] = useState<Misskey.entities.UserDetailed>(propUser);
	useEffect(() => {
		setUser(propUser);
	}, [propUser]);

	useEffect(() => {
		if (user.pinnedNotes?.length) {
			ingestPakkiNotes(user.pinnedNotes);
		}
	}, [user.pinnedNotes]);

	const viewer = resolvePakkiUserViewer(snapshotUser, noteCtx);
	const isSelf = isViewerMatchingPakkiUser(user, viewer);
	const isSignedIn = Boolean(snapshotUser ?? noteCtx?.currentUser);
	const isModeratorViewer = Boolean(viewer?.isModerator || viewer?.isAdmin);
	const isDeleted = isPakkiUserDeleted(user);
	const isSystemAccount = user.host == null && user.username.includes('.');
	const localHost = snapshotLocalHost ?? mfmCtx?.localHost ?? noteCtx?.localHost ?? configHost;

	const pane = usePakkiUserPane(disableNotes);
	const confettiTriggeredUserIdRef = useRef<string | null>(null);
	useEffect(() => {
		if (pane?.active === false || pane?.visible === false || confettiTriggeredUserIdRef.current === user.id) return;
		if (isPakkiUserBirthday(user.birthday)) {
			confettiTriggeredUserIdRef.current = user.id;
			bridge?.actions.triggerConfetti?.({ duration: 1000 * 4 });
		}
	}, [bridge, pane?.active, pane?.visible, user.birthday, user.id]);

	const [movedToUser, setMovedToUser] = useState<Misskey.entities.UserLite | null>(null);
	useEffect(() => {
		if (!user.movedTo) {
			setMovedToUser(null);
			return undefined;
		}
		let cancelled = false;
		void pakkiApi<Misskey.entities.UserLite>('users/show', {
			userId: user.movedTo,
		}).then((res) => {
			if (!cancelled && res?.username) {
				setMovedToUser(res);
			}
		}).catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [user.movedTo]);

	const savedMemo = user.memo ?? '';
	const [memoDraft, setMemoDraft] = useState<string>(savedMemo);
	const [isEditingMemo, setIsEditingMemo] = useState(false);
	const [memoSaving, setMemoSaving] = useState(false);
	const memoTextareaRef = useRef<HTMLTextAreaElement | null>(null);
	const prevUserIdForMemoRef = useRef<string>(user.id);
	const isMemoDirty = memoDraft !== savedMemo;

	useEffect(() => {
		if (prevUserIdForMemoRef.current !== user.id) {
			prevUserIdForMemoRef.current = user.id;
			setMemoDraft(savedMemo);
			setIsEditingMemo(false);
			setMemoSaving(false);
			return;
		}
		if (!isMemoDirty && !isEditingMemo) {
			setMemoDraft(savedMemo);
		}
	}, [isEditingMemo, isMemoDirty, savedMemo, user.id]);

	const adjustMemoHeight = useCallback(() => {
		const el = memoTextareaRef.current;
		if (!el) return;
		el.style.height = '0px';
		if (el.scrollHeight > 0) {
			el.style.height = `${el.scrollHeight}px`;
		}
	}, []);

	useEffect(() => {
		adjustMemoHeight();
	}, [adjustMemoHeight, isEditingMemo, memoDraft]);

	const [editModerationNote, setEditModerationNote] = useState(false);
	const [moderationSaving, setModerationSaving] = useState(false);
	const savedModerationNote = user.moderationNote ?? '';

	useEffect(() => {
		setEditModerationNote(false);
		setModerationSaving(false);
	}, [user.id]);

	const applyUserPatch = useCallback((patch: Partial<Misskey.entities.UserDetailed>) => {
		setUser((prev) => {
			const next = { ...prev, ...patch } as Misskey.entities.UserDetailed;
			ingestPakkiUsers([next]);
			return next;
		});
		onUserMutated?.(patch);
	}, [onUserMutated]);

	const handleUpdateUser = useCallback((nextUser: Misskey.entities.UserDetailed) => {
		ingestPakkiUsers([nextUser]);
		setUser(nextUser);
		onUpdateUser?.(nextUser);
	}, [onUpdateUser]);

	const handleSaveMemo = useCallback(async () => {
		if (!isMemoDirty || memoSaving) return;
		setMemoSaving(true);
		const nextMemo = memoDraft === '' ? null : memoDraft;
		try {
			await pakkiApiWithDialog('users/update-memo', {
				userId: user.id,
				memo: nextMemo,
			});
			applyUserPatch({ memo: nextMemo });
			if (nextMemo == null) {
				setIsEditingMemo(false);
			}
		} catch {
			// Preserves unsaved memoDraft so user can retry or revert
		} finally {
			setMemoSaving(false);
		}
	}, [applyUserPatch, isMemoDirty, memoDraft, memoSaving, user.id]);

	const handleRevertMemo = useCallback(() => {
		if (memoSaving) return;
		setMemoDraft(savedMemo);
		if (savedMemo === '') {
			setIsEditingMemo(false);
		}
	}, [memoSaving, savedMemo]);

	const handleSaveModerationNote = useCallback(async (nextValue: string) => {
		if (nextValue === savedModerationNote || moderationSaving) return;
		setModerationSaving(true);
		try {
			await pakkiApiWithDialog('admin/update-user-note', {
				userId: user.id,
				text: nextValue,
			});
			applyUserPatch({ moderationNote: nextValue });
		} catch {
			// Keep user informed via dialog; PakkiTextarea preserves draft
		} finally {
			setModerationSaving(false);
		}
	}, [applyUserPatch, moderationSaving, savedModerationNote, user.id]);

	const navigateTo = useCallback((ev: ReactMouseEvent<HTMLAnchorElement>, path: string) => {
		if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
		ev.preventDefault();
		if (onNavigate) {
			onNavigate(path);
		} else {
			bridge?.actions.navigate(path);
		}
	}, [bridge, onNavigate]);

	const canMessage = canPakkiDirectMessageUser(
		user,
		snapshotUser ?? (noteCtx?.currentUser ? { id: noteCtx.currentUser.id, chatAvailable: true } : null),
		snapshotFederation,
	);
	const headerAction = viewer?.id === user.id ? 'editProfile' : canMessage ? 'chat' : undefined;

	const handleOpenMenu = useCallback((ev: ReactMouseEvent<HTMLButtonElement>) => {
		ev.stopPropagation();
		const anchorEl = ev.currentTarget;
		if (bridge?.actions.openUserMenu) {
			void bridge.actions.openUserMenu(anchorEl, user, applyUserPatch, headerAction);
			return;
		}
		const remoteHref = user.url ?? user.uri;
		const canonical = user.host == null ? `@${user.username}` : `@${user.username}@${toUnicodeHost(user.host)}`;
		const items: PakkiMenuItemInput[] = [
			{
				icon: 'ti ti-at',
				text: pakkiI18n.ts.copyUsername,
				action: () => {
					copyPakkiClipboardText(`@${user.username}@${user.host ?? localHost}`);
					pakkiToast(pakkiI18n.ts.copiedToClipboard);
				},
			},
			{
				icon: 'ti ti-share',
				text: pakkiI18n.ts.copyProfileUrl,
				action: () => {
					copyPakkiClipboardText(`${configUrl}/${canonical}`);
					pakkiToast(pakkiI18n.ts.copiedToClipboard);
				},
			},
		];
		if (user.host != null && remoteHref) {
			items.push({
				icon: 'ti ti-external-link',
				text: pakkiI18n.ts.showOnRemote,
				action: (event) => {
					if (openExternalLinkMenu(remoteHref, event.currentTarget)) return;
					const path = sanitizeSameOriginPath(remoteHref);
					if (path) (onNavigate ?? bridge?.actions.navigate)?.(path);
				},
			});
		}
		if (isSelf && headerAction !== 'editProfile') {
			items.push({
				icon: 'ti ti-pencil',
				text: pakkiI18n.ts.editProfile,
				action: () => {
					bridge?.actions.navigate('/settings/profile');
				},
			});
		}
		void pakkiPopupMenu(items, anchorEl);
	}, [applyUserPatch, bridge, headerAction, isSelf, localHost, onNavigate, user]);

	const showMemoEditor = useCallback(() => {
		setIsEditingMemo(true);
		if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
			window.requestAnimationFrame(() => {
				memoTextareaRef.current?.focus({ preventScroll: true });
			});
		}
	}, []);

	const disableAnim = Boolean(noteCtx?.disableShowingAnimatedImages ?? mfmCtx?.disableShowingAnimatedImages);
	const resolveStatic = mfmCtx?.getStaticImageUrl ?? noteCtx?.resolveStaticImageUrl;
	const bannerSrc = user.bannerUrl
		? (disableAnim && resolveStatic ? resolveStatic(user.bannerUrl) : user.bannerUrl)
		: null;

	const followingVisible = isPakkiUserFollowingVisibleForMe(user, viewer);
	const followersVisible = isPakkiUserFollowersVisibleForMe(user, viewer);

	const remoteHostDisplay = user.host != null ? toUnicodeHost(user.host) : null;
	const remoteProfileHref = user.host != null
		? (user.url ?? user.uri ?? `https://${user.host}`)
		: null;

	const birthdayAge = user.birthday ? calcPakkiUserAge(user.birthday) : Number.NaN;
	const joinedDateMs = user.createdAt ? new Date(user.createdAt).getTime() : Number.NaN;
	const hasValidJoinedDate = Number.isFinite(joinedDateMs);
	const notesPath = userPage(user, 'notes');
	const followingPath = userPage(user, 'following');
	const followersPath = userPage(user, 'followers');

	const renderRemoteHostPill = (surfaceVariant: boolean) => {
		if (!remoteHostDisplay || !remoteProfileHref) return null;
		return h('a', {
			href: remoteProfileHref,
			onClick: handleExternalLinkClick,
			target: '_blank',
			rel: 'nofollow noopener noreferrer',
			className: cx(styles.remoteHostLink, surfaceVariant && styles.remoteHostLinkSurface),
			'data-pakki-user-remote-host': 'true',
			title: remoteHostDisplay,
		},
		h('i', { className: 'ti ti-world', 'aria-hidden': true }),
		h('span', { className: '_pakkiExternalLink' }, remoteHostDisplay),
		h('i', { className: 'ti ti-external-link', 'aria-hidden': true }),
		);
	};

	const renderMetaFlags = (surfaceVariant: boolean) => h(Fragment, null,
	renderRemoteHostPill(surfaceVariant),
	user.isLocked && h('span', { className: styles.metaFlagIcon, title: pakkiI18n.ts.private },
		h('i', { className: 'ti ti-lock', 'aria-hidden': true }),
	),
	user.isBot && h('span', { className: styles.metaFlagIcon, title: pakkiI18n.ts._pakki.botBadge },
		h('i', { className: 'ti ti-robot', 'aria-hidden': true }),
	),
	isSignedIn && !isEditingMemo && memoDraft === '' && h('button', {
		type: 'button',
		className: cx('_button', styles.addMemoBtn, surfaceVariant && styles.addMemoBtnSurface),
		'data-pakki-add-memo-btn': 'true',
		onClick: showMemoEditor,
	},
	h('i', { className: 'ti ti-edit', 'aria-hidden': true }),
	h('span', null, pakkiI18n.ts.addMemo),
	),
	);

	const showNotices = Boolean(
		movedToUser
		|| isDeleted
		|| user.isSuspended
		|| isSystemAccount,
	);

	const body = h('div', {
		className: cx('_spacer', styles.pageSpacer, className),
		style,
		'data-pakki-user-home-tab': user.id,
	},
	h('div', { className: styles.profileRoot },
		h('div', { className: styles.profileMain },
			showNotices && h('div', { className: styles.noticeStack },
				movedToUser && h(PakkiInfo, { warn: true },
					h('span', { 'data-pakki-user-moved-notice': 'true' },
						pakkiI18n.ts.accountMoved,
						h('span', { className: styles.movedMention },
							h(PakkiMention, {
								username: movedToUser.username,
								host: movedToUser.host ?? localHost,
							}),
						),
					),
				),
				isDeleted && h(PakkiInfo, { warn: true },
					h('span', { 'data-pakki-user-deleted-notice': 'true' }, pakkiI18n.ts.accountDeleted),
				),
				user.isSuspended && h(PakkiInfo, { warn: true },
					h('span', { 'data-pakki-user-suspended-notice': 'true' }, pakkiI18n.ts.userSuspended),
				),
				isSystemAccount && h(PakkiInfo, null, pakkiI18n.ts.isSystemAccount),
			),
			h('div', { className: styles.profileCard, 'data-pakki-user-profile-card': user.id },
				h(PakkiProfileHeading, {
					user,
					bannerSrc,
					renderFlags: renderMetaFlags,
				},
				isSignedIn && !isSelf && user.isFollowed && h('span', {
					className: styles.followedPill,
					'data-pakki-user-follows-you': 'true',
				}, pakkiI18n.ts.followsYou),
				h('div', { className: styles.bannerActions },
					h('button', {
						type: 'button',
						className: cx('_button', styles.actionIconBtn, styles.menuBtn),
						'data-pakki-user-menu-button': 'true',
						'aria-label': pakkiI18n.ts.menu,
						title: pakkiI18n.ts.menu,
						onClick: handleOpenMenu,
					}, h('i', { className: 'ti ti-dots', 'aria-hidden': true })),
					headerAction === 'editProfile' && h('a', {
						href: '/settings/profile',
						className: cx('_button', styles.actionIconBtn),
						'data-pakki-user-edit-profile': 'true',
						'aria-label': pakkiI18n.ts.editProfile,
						title: pakkiI18n.ts.editProfile,
						onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigateTo(ev, '/settings/profile'),
					}, h('i', { className: 'ti ti-pencil', 'aria-hidden': true })),
					headerAction === 'chat' && h('a', {
						href: `/chat/user/${user.id}`,
						className: cx('_button', styles.actionIconBtn),
						'data-pakki-user-dm-button': 'true',
						'aria-label': pakkiI18n.ts._chat.chatWithThisUser,
						title: pakkiI18n.ts._chat.chatWithThisUser,
						onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigateTo(ev, `/chat/user/${user.id}`),
					}, h('i', { className: 'ti ti-messages', 'aria-hidden': true })),
					!isSelf && h(PakkiFollowButton, {
						user,
						full: true,
						onUpdateUser: handleUpdateUser,
					}),
				),
				),
				user.followedMessage != null && user.followedMessage !== '' && h('div', {
					className: styles.followedMessageBox,
					'data-pakki-user-followed-message': 'true',
				},
				h('div', { className: styles.followedMessageHeader }, pakkiI18n.ts.messageToFollower),
				h(PakkiMfm, {
					text: user.followedMessage,
					plain: true,
					author: user,
					emojiUrls: user.emojis,
					className: '_selectable',
				}),
				),
				user.roles && user.roles.length > 0 && h('div', {
					className: styles.rolesList,
					'data-pakki-user-roles': 'true',
				},
				user.roles.map((role) => h(PakkiRolePreview, {
					key: role.id,
					role,
					detailed: false,
					className: styles.roleItem,
					onNavigate,
				})),
				),
				(isModeratorViewer || savedModerationNote !== '') && h('div', {
					className: styles.moderationBox,
					'data-pakki-user-moderation-banner': 'true',
				},
				isModeratorViewer
					? (editModerationNote || savedModerationNote !== ''
						? h(PakkiTextarea, {
							value: savedModerationNote,
							manualSave: true,
							disabled: moderationSaving,
							label: pakkiI18n.ts.moderationNote,
							caption: pakkiI18n.ts.moderationNoteDescription,
							onChange: (nextVal) => { void handleSaveModerationNote(nextVal); },
						})
						: h('div', null,
							h(PakkiButton, {
								small: true,
								onClick: () => setEditModerationNote(true),
							}, pakkiI18n.ts.addModerationNote),
						))
					: h(PakkiInfo, { warn: user.isSuspended },
						h('strong', null, `${pakkiI18n.ts.moderationNote}: `),
						savedModerationNote,
					),
				),
				(isEditingMemo || savedMemo !== '' || memoDraft !== '') && h('div', {
					className: styles.memoBox,
					'data-pakki-user-memo': 'true',
					'data-dirty': isMemoDirty ? 'true' : 'false',
				},
				h('div', { className: styles.memoHeader },
					h('span', { id: `pakki-user-memo-label-${user.id}` }, pakkiI18n.ts.memo),
				),
				h('textarea', {
					ref: memoTextareaRef,
					rows: 1,
					className: styles.memoTextarea,
					value: memoDraft,
					disabled: memoSaving,
					'aria-labelledby': `pakki-user-memo-label-${user.id}`,
					onFocus: () => setIsEditingMemo(true),
					onChange: (ev: ChangeEvent<HTMLTextAreaElement>) => setMemoDraft(ev.target.value),
					onInput: adjustMemoHeight,
				}),
				(isMemoDirty || memoSaving) && h('div', { className: styles.memoActions },
					h(PakkiButton, {
						small: true,
						disabled: memoSaving,
						dataTestId: 'pakki-memo-revert',
						onClick: handleRevertMemo,
					}, pakkiI18n.ts.cancel),
					h(PakkiButton, {
						small: true,
						primary: true,
						wait: memoSaving,
						disabled: !isMemoDirty || memoSaving,
						dataTestId: 'pakki-memo-save',
						onClick: () => { void handleSaveMemo(); },
					}, pakkiI18n.ts.save),
				),
				),
				user.description != null && user.description !== '' && h('div', {
					className: styles.descriptionBox,
					'data-pakki-user-description': 'true',
				},
				h(PakkiOmit, { maxHeight: 200 },
					h(PakkiMfm, {
						text: user.description,
						isNote: false,
						author: user,
						emojiUrls: user.emojis,
						className: '_selectable',
					}),
				),
				),
				h('div', { className: styles.fieldsBox },
					user.location && h('dl', { className: styles.fieldRow },
						h('dt', { className: styles.fieldName },
							h('i', { className: 'ti ti-map-pin ti-fw', 'aria-hidden': true }),
							' ',
							pakkiI18n.ts.location,
						),
						h('dd', { className: styles.fieldValue }, user.location),
					),
					user.birthday && h('dl', { className: styles.fieldRow, 'data-pakki-user-birthday': 'true' },
						h('dt', { className: styles.fieldName },
							h('i', { className: 'ti ti-cake ti-fw', 'aria-hidden': true }),
							' ',
							pakkiI18n.ts.birthday,
						),
						h('dd', { className: cx(styles.fieldValue, styles.tabularText) },
							Number.isFinite(birthdayAge)
								? `${formatPakkiBirthdayDisplay(user.birthday)} (${pakkiI18n.tsx.yearsOld({ age: birthdayAge })})`
								: formatPakkiBirthdayDisplay(user.birthday),
						),
					),
					hasValidJoinedDate && h('dl', { className: styles.fieldRow, 'data-pakki-user-joined': 'true' },
						h('dt', { className: styles.fieldName },
							h('i', { className: 'ti ti-calendar ti-fw', 'aria-hidden': true }),
							' ',
							pakkiI18n.ts.registeredDate,
						),
						h('dd', { className: cx(styles.fieldValue, styles.tabularText) },
							dateTimeFormat.format(joinedDateMs),
							' (',
							h(PakkiTime, { time: user.createdAt }),
							')',
						),
					),
				),
				user.fields && user.fields.length > 0 && h('div', {
					className: styles.fieldsBox,
					'data-pakki-user-fields': 'true',
				},
				user.fields.map((field, index) => {
					const isVerified = user.verifiedLinks?.includes(field.value) ?? false;
					return h('dl', { key: `${index}:${field.name}`, className: styles.fieldRow },
						h('dt', { className: styles.fieldName },
							h(PakkiMfm, {
								text: field.name,
								author: user,
								emojiUrls: user.emojis,
								plain: true,
								className: '_selectable',
							}),
						),
						h('dd', { className: styles.fieldValue },
							h(PakkiMfm, {
								text: field.value,
								author: user,
								emojiUrls: user.emojis,
								className: '_selectable',
							}),
							isVerified && h('i', {
								className: cx('ti ti-circle-check', styles.verifiedLinkIcon),
								'data-pakki-verified-link': 'true',
								title: pakkiI18n.ts.verifiedLink,
								'aria-label': pakkiI18n.ts.verifiedLink,
							}),
						),
					);
				}),
				),
				h('div', { className: styles.statsRow, 'data-pakki-user-stats': 'true' },
					h('a', {
						href: notesPath,
						className: styles.statLink,
						'data-pakki-user-stat': 'notes',
						onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigateTo(ev, notesPath),
					},
					h('b', { className: styles.statValue }, formatPakkiNumber(user.notesCount)),
					h('span', { className: styles.statLabel }, pakkiI18n.ts.notes),
					),
					followingVisible && h('a', {
						href: followingPath,
						className: styles.statLink,
						'data-pakki-user-stat': 'following',
						onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigateTo(ev, followingPath),
					},
					h('b', { className: styles.statValue }, formatPakkiNumber(user.followingCount)),
					h('span', { className: styles.statLabel }, pakkiI18n.ts.following),
					),
					followersVisible && h('a', {
						href: followersPath,
						className: styles.statLink,
						'data-pakki-user-stat': 'followers',
						onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigateTo(ev, followersPath),
					},
					h('b', { className: styles.statValue }, formatPakkiNumber(user.followersCount)),
					h('span', { className: styles.statLabel }, pakkiI18n.ts.followers),
					),
				),
			),
			h('div', { className: styles.homeContents },
				user.pinnedNotes && user.pinnedNotes.length > 0 && h('div', {
					className: styles.pinnedNotes,
					'data-pakki-user-pinned-notes': 'true',
				},
				user.pinnedNotes.map((pinnedNote) => h(PakkiNote, {
					key: pinnedNote.id,
					note: pinnedNote,
					pinned: true,
					className: styles.pinnedNoteCard,
				})),
				),
				!disableNotes && h(PakkiUserNotesTimeline, {
					user,
					withControl: false,
					pullToRefresh: false,
					refreshNotes,
				}),
			),
		),
	),
	);

	if (snapshotPullToRefresh && onRefresh) {
		return h(PakkiPullToRefresh, {
			refresher: async () => { await Promise.all([onRefresh(), refreshNotes.current?.()]); },
		}, body);
	}
	return body;
}
