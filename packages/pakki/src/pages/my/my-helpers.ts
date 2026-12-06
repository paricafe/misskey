/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { ingestPakkiUsers } from '../../core/entity-store.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { useOptionalPakkiSettingsBridge, usePakkiAccountDetails } from '../../core/settings-context.js';
import { pakkiStorage } from '../../core/storage.js';
import { PakkiMfm } from '../../mfm/PakkiMfm.js';
import { PakkiTime } from '../../mfm/PakkiMfmLeafNodes.js';
import { PakkiUserName } from '../../note/PakkiUserName.js';
import { formatPakkiNumber } from '../../note/pakki-note-actions.js';
import { PakkiModalWindow } from '../../overlays/PakkiModalWindow.js';
import { mountPakkiOverlay } from '../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../shell/h.js';
import { PakkiAvatar } from '../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiInput } from '../../ui/PakkiInput.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiSwitch } from '../../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../../ui/PakkiTextarea.js';
import { getPakkiScrollContainer } from '../../ui/shared-gesture-state.js';
import styles from './pakki-my.module.scss';
import type { PakkiTipKey } from '../../overlays/PakkiTip.js';
import type { PakkiModalWindowHandle } from '../../overlays/PakkiModalWindow.js';
import type { PakkiBridge } from '../../core/types.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

const DISMISSED_TIPS_STORAGE_KEY = 'pakki:dismissedTips';

export function isPrimaryLeftClick(ev: ReactMouseEvent<HTMLElement>): boolean {
	return !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && ev.button === 0;
}

export function navigateOnLinkClick(
	ev: ReactMouseEvent<HTMLAnchorElement>,
	path: string,
	bridge: PakkiBridge | null,
	onNavigate?: (path: string) => void,
): void {
	if (!isPrimaryLeftClick(ev)) return;
	if (onNavigate) {
		ev.preventDefault();
		onNavigate(path);
	} else if (bridge) {
		ev.preventDefault();
		bridge.actions.navigate(path);
	}
}

export function formatApiError(err: unknown): string {
	if (err instanceof Error && err.message) return err.message;
	if (err && typeof err === 'object') {
		const record = err as { message?: unknown; code?: unknown; id?: unknown };
		if (typeof record.message === 'string' && record.message.length > 0) {
			return record.message;
		}
		if (typeof record.code === 'string' && record.code.length > 0) {
			return record.code;
		}
	}
	return pakkiI18n.ts.somethingHappened;
}

export function usePakkiTipDismissal(tipKey: PakkiTipKey): {
	dismissed: boolean;
	handleClose: () => void;
	handleHideAll: () => void;
} {
	const settingsBridge = useOptionalPakkiSettingsBridge();

	const readTipDismissed = useCallback((): boolean => {
		if (settingsBridge) {
			const storeTips = settingsBridge.store.get<Record<string, boolean> | undefined>('tips');
			if (storeTips && (storeTips.all || storeTips[tipKey])) {
				return true;
			}
		}
		const localTips = pakkiStorage.getJson<Record<string, boolean>>(DISMISSED_TIPS_STORAGE_KEY);
		return Boolean(localTips?.all ?? localTips?.[tipKey]);
	}, [settingsBridge, tipKey]);

	const [dismissed, setDismissed] = useState<boolean>(readTipDismissed);

	useEffect(() => {
		setDismissed(readTipDismissed());
	}, [readTipDismissed]);

	useEffect(() => {
		if (!settingsBridge) return undefined;
		return settingsBridge.store.subscribe('tips', () => {
			setDismissed(readTipDismissed());
		});
	}, [readTipDismissed, settingsBridge]);

	const handleClose = useCallback(() => {
		const existing = pakkiStorage.getJson<Record<string, boolean>>(DISMISSED_TIPS_STORAGE_KEY) ?? {};
		pakkiStorage.setJson(DISMISSED_TIPS_STORAGE_KEY, { ...existing, [tipKey]: true });
		if (settingsBridge) {
			const storeTips = settingsBridge.store.get<Record<string, boolean> | undefined>('tips') ?? {};
			void settingsBridge.store.set('tips', { ...storeTips, [tipKey]: true });
		}
		setDismissed(true);
	}, [settingsBridge, tipKey]);

	const handleHideAll = useCallback(() => {
		const existing = pakkiStorage.getJson<Record<string, boolean>>(DISMISSED_TIPS_STORAGE_KEY) ?? {};
		pakkiStorage.setJson(DISMISSED_TIPS_STORAGE_KEY, { ...existing, all: true });
		settingsBridge?.hideAllTips();
		setDismissed(true);
	}, [settingsBridge]);

	return { dismissed, handleClose, handleHideAll };
}

export type PakkiMyLoadMoreSentinelProps = {
	canFetchMore: boolean;
	fetching: boolean;
	moreFetching: boolean;
	onLoadMore: () => void;
};

export function PakkiMyLoadMoreSentinel({
	canFetchMore,
	fetching,
	moreFetching,
	onLoadMore,
}: PakkiMyLoadMoreSentinelProps) {
	const sentinelRef = useRef<HTMLDivElement | null>(null);
	const busyRef = useRef(fetching || moreFetching);
	busyRef.current = fetching || moreFetching;
	const onLoadMoreRef = useRef(onLoadMore);
	onLoadMoreRef.current = onLoadMore;

	useEffect(() => {
		const el = sentinelRef.current;
		if (!el || !canFetchMore || fetching || moreFetching) return undefined;
		if (typeof window === 'undefined' || typeof window.IntersectionObserver !== 'function') {
			return undefined;
		}
		const observer = new window.IntersectionObserver((entries) => {
			if (entries.some((entry) => entry.isIntersecting) && !busyRef.current) {
				onLoadMoreRef.current();
			}
		}, {
			root: getPakkiScrollContainer(el),
		});
		observer.observe(el);
		return () => {
			observer.disconnect();
		};
	}, [canFetchMore, fetching, moreFetching]);

	if (!canFetchMore) return null;

	if (moreFetching) {
		return h('div', { className: styles.loadMoreWrap }, h(PakkiLoading));
	}

	return h('div', {
		ref: sentinelRef,
		className: styles.loadMoreWrap,
		'data-pakki-infinite-sentinel': 'true',
	},
	h(PakkiButton, {
		primary: true,
		rounded: true,
		onClick: onLoadMore,
	}, pakkiI18n.ts.loadMore),
	);
}

export type PakkiListMemberAvatarsProps = {
	userIds: readonly string[];
	limit?: number;
};

export function PakkiListMemberAvatars({
	userIds,
	limit = 10,
}: PakkiListMemberAvatarsProps) {
	const [users, setUsers] = useState<Misskey.entities.UserLite[]>([]);
	const targetKey = userIds.slice(0, limit).join(',');

	useEffect(() => {
		const targetIds = targetKey ? targetKey.split(',') : [];
		if (targetIds.length === 0) {
			setUsers([]);
			return undefined;
		}
		let cancelled = false;
		void pakkiApi<Misskey.entities.UserDetailed[]>('users/show', {
			userIds: targetIds,
		}).then((res) => {
			if (cancelled || !Array.isArray(res)) return;
			ingestPakkiUsers(res);
			setUsers(res);
		}).catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [targetKey]);

	if (users.length === 0) return null;

	return h('div', { className: styles.listAvatarsRow },
		users.map((member) => h(PakkiAvatar, {
			key: member.id,
			user: member,
			indicator: true,
			className: styles.listMemberAvatar,
		})),
		userIds.length > users.length && h('span', { className: cx(styles.mutedText, styles.tabularText) },
			`+${formatPakkiNumber(userIds.length - users.length)}`,
		),
	);
}

export type PakkiClipPreviewProps = {
	clip: Misskey.entities.Clip;
	noUserInfo?: boolean;
	onNavigate?: (path: string) => void;
	className?: string;
};

export function PakkiClipPreview({
	clip,
	noUserInfo = false,
	onNavigate,
	className,
}: PakkiClipPreviewProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const accountDetails = usePakkiAccountDetails();
	const noteEachClipsLimit = accountDetails?.policies?.noteEachClipsLimit ?? snapshot?.user?.noteEachClipsLimit;

	const remaining: string | number = noteEachClipsLimit != null && clip.notesCount != null
		? noteEachClipsLimit - clip.notesCount
		: pakkiI18n.ts.unknown;

	const clipPath = `/clips/${clip.id}`;

	return h('a', {
		href: clipPath,
		className: cx(styles.clipCardLink, className),
		'data-pakki-clip-preview': clip.id,
		onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigateOnLinkClick(ev, clipPath, bridge, onNavigate),
	},
	h('div', { className: styles.clipCard },
		h('div', { className: styles.clipCardHeader },
			h('span', { className: styles.clipCardTitle }, clip.name),
			clip.isPublic && h('i', {
				className: 'ti ti-world',
				title: pakkiI18n.ts.public,
				'aria-label': pakkiI18n.ts.public,
			}),
		),
		h('div', { className: styles.clipCardMeta },
			clip.description != null && clip.description !== '' && h('div', null,
				h(PakkiMfm, { text: clip.description, plain: true, nowrap: true }),
			),
			clip.lastClippedAt != null && h('div', null,
				`${pakkiI18n.ts.updatedAt}: `,
				h(PakkiTime, { time: clip.lastClippedAt, mode: 'detail' }),
			),
			clip.notesCount != null && h('div', null,
				`${pakkiI18n.ts.notesCount}: ${formatPakkiNumber(clip.notesCount)} / ${noteEachClipsLimit ?? '?'} (${pakkiI18n.tsx.remainingN({ n: remaining })})`,
			),
		),
		!noUserInfo && clip.user != null && h('div', { className: styles.clipCardUserFooter },
			h(PakkiAvatar, {
				user: clip.user,
				className: styles.clipUserAvatar,
				indicator: true,
			}),
			h(PakkiUserName, { user: clip.user, nowrap: false }),
		),
	),
	);
}

export type PakkiClipFormValues = {
	name: string;
	description: string;
	isPublic: boolean;
};

export type PakkiClipFormDialogProps = {
	title: string;
	initial?: Partial<PakkiClipFormValues>;
	onDone?: (values: PakkiClipFormValues) => void;
	onCancel?: () => void;
	onClosed?: () => void;
};

export function PakkiClipFormDialog({
	title,
	initial,
	onDone,
	onCancel,
	onClosed,
}: PakkiClipFormDialogProps) {
	const dialogRef = useRef<PakkiModalWindowHandle | null>(null);
	const settledRef = useRef(false);
	const [name, setName] = useState(initial?.name ?? '');
	const [description, setDescription] = useState(initial?.description ?? '');
	const [isPublic, setIsPublic] = useState(Boolean(initial?.isPublic));

	const handleCancel = useCallback(() => {
		if (!settledRef.current) {
			settledRef.current = true;
			onCancel?.();
		}
		dialogRef.current?.close();
	}, [onCancel]);

	const handleOk = useCallback(() => {
		const trimmedName = name.trim();
		if (trimmedName.length === 0) return;
		if (!settledRef.current) {
			settledRef.current = true;
			onDone?.({
				name: trimmedName,
				description,
				isPublic,
			});
		}
		dialogRef.current?.close();
	}, [description, isPublic, name, onDone]);

	const handleClosed = useCallback(() => {
		if (!settledRef.current) {
			settledRef.current = true;
			onCancel?.();
		}
		onClosed?.();
	}, [onCancel, onClosed]);

	return h(PakkiModalWindow, {
		ref: dialogRef,
		width: 480,
		height: 460,
		withOkButton: true,
		okButtonDisabled: name.trim().length === 0,
		header: title,
		onOk: handleOk,
		onClose: handleCancel,
		onClick: handleCancel,
		onEsc: handleCancel,
		onClosed: handleClosed,
	},
	h('div', { className: styles.clipModalBody, 'data-pakki-clip-form': 'true' },
		h(PakkiInput, {
			value: name,
			onChange: (next) => setName(String(next)),
			required: true,
			maxlength: 100,
			autofocus: true,
			label: pakkiI18n.ts.name,
			ariaLabel: pakkiI18n.ts.name,
			onEnter: handleOk,
		}),
		h(PakkiTextarea, {
			value: description,
			onChange: setDescription,
			maxlength: 2048,
			mfmPreview: true,
			renderPreview: (text) => h(PakkiMfm, { text, isNote: false }),
			label: `${pakkiI18n.ts.description} (${pakkiI18n.ts.optional})`,
			ariaLabel: pakkiI18n.ts.description,
		}),
		h(PakkiSwitch, {
			checked: isPublic,
			onChange: setIsPublic,
			label: pakkiI18n.ts.public,
			ariaLabel: pakkiI18n.ts.public,
		}),
	),
	);
}

export function openPakkiClipFormDialog(options: {
	title: string;
	initial?: Partial<PakkiClipFormValues>;
}): Promise<{ canceled: true; result?: undefined } | { canceled: false; result: PakkiClipFormValues }> {
	return new Promise((resolve) => {
		let settled = false;
		mountPakkiOverlay((dispose) => h(PakkiClipFormDialog, {
			title: options.title,
			initial: options.initial,
			onDone: (result) => {
				if (!settled) {
					settled = true;
					resolve({ canceled: false, result });
				}
			},
			onCancel: () => {
				if (!settled) {
					settled = true;
					resolve({ canceled: true });
				}
			},
			onClosed: () => {
				if (!settled) {
					settled = true;
					resolve({ canceled: true });
				}
				dispose();
			},
		}));
	});
}
