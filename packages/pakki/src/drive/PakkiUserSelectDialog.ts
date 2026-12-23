/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { hostname as configHostname } from '@@/js/config.js';
import { pakkiApi } from '../core/api-client.js';
import { pakkiI18n } from '../core/runtime.js';
import { pakkiStorage } from '../core/storage.js';
import { PakkiAcct } from '../mfm/PakkiAcct.js';
import { PakkiUserName } from '../note/PakkiUserName.js';
import { registerLazyPakkiOverlay } from '../overlays/lazy-overlay.js';
import { PakkiModalWindow } from '../overlays/PakkiModalWindow.js';
import { cx, h } from '../shell/h.js';
import { PakkiAvatar } from '../ui/PakkiAvatar.js';
import { PakkiInput } from '../ui/PakkiInput.js';
import { useResolvedPakkiDriveContext } from './PakkiDriveProvider.js';
import styles from './pakki-drive.module.scss';
import type { PakkiModalWindowHandle } from '../overlays/PakkiModalWindow.js';
import type * as Misskey from 'misskey-js';

const RECENTLY_USED_USERS_STORAGE_KEY = 'pakki:recentlyUsedUsers';
const USER_SELECT_SEARCH_DEBOUNCE_MS = 150;

export type PakkiUserSelectDialogProps = {
	includeSelf?: boolean;
	localOnly?: boolean;
	localHost?: string;
	recentUserIds?: readonly string[];
	onOk?: (user: Misskey.entities.UserDetailed) => void;
	onDone?: (user: Misskey.entities.UserDetailed) => void;
	onCancel?: () => void;
	onClosed?: () => void;
};

export function PakkiUserSelectDialog({
	includeSelf = false,
	localOnly = false,
	localHost = configHostname,
	recentUserIds,
	onOk,
	onDone,
	onCancel,
	onClosed,
}: PakkiUserSelectDialogProps) {
	const ctx = useResolvedPakkiDriveContext();
	const currentUserId = ctx.currentUser?.id ?? null;
	const dialogRef = useRef<PakkiModalWindowHandle | null>(null);
	const settledRef = useRef(false);
	const searchSeqRef = useRef(0);
	const searchTimerRef = useRef<number | null>(null);

	const clearSearchTimer = useCallback(() => {
		if (searchTimerRef.current != null && typeof window !== 'undefined') {
			window.clearTimeout(searchTimerRef.current);
			searchTimerRef.current = null;
		}
	}, []);

	useEffect(() => () => {
		clearSearchTimer();
		searchSeqRef.current += 1;
	}, [clearSearchTimer]);

	const [username, setUsername] = useState('');
	const [host, setHost] = useState('');
	const [users, setUsers] = useState<Misskey.entities.UserDetailed[]>([]);
	const [searching, setSearching] = useState(false);
	const [recentUsers, setRecentUsers] = useState<Misskey.entities.UserDetailed[]>([]);
	const [selected, setSelected] = useState<Misskey.entities.UserDetailed | null>(null);

	const computedLocalOnly = localOnly;
	const hasQuery = username !== '' || host !== '';

	const hostDatalist = useMemo(() => (localHost ? [localHost] : []), [localHost]);

	const filterUsers = useCallback((list: Misskey.entities.UserDetailed[]): Misskey.entities.UserDetailed[] => {
		return list.filter((u) => {
			if (!includeSelf && currentUserId != null && u.id === currentUserId) {
				return false;
			}
			return true;
		});
	}, [currentUserId, includeSelf]);

	useEffect(() => {
		const ids = recentUserIds
			?? pakkiStorage.getJson<string[]>(RECENTLY_USED_USERS_STORAGE_KEY)
			?? [];
		if (ids.length === 0) {
			setRecentUsers([]);
			return;
		}
		let cancelled = false;
		void pakkiApi<Misskey.entities.UserDetailed[]>('users/show', {
			userIds: ids,
		}).then((foundUsers) => {
			if (cancelled || !Array.isArray(foundUsers)) return;
			const filtered = foundUsers.filter((u) => {
				if (computedLocalOnly && u.host != null) return false;
				if (!includeSelf && currentUserId != null && u.id === currentUserId) return false;
				return true;
			});
			setRecentUsers(filtered);
		}).catch(() => {
			if (!cancelled) setRecentUsers([]);
		});

		return () => {
			cancelled = true;
		};
	}, [computedLocalOnly, currentUserId, includeSelf, recentUserIds]);

	const runSearch = useCallback((nextUsername: string, nextHost: string) => {
		clearSearchTimer();
		const seq = ++searchSeqRef.current;
		if (nextUsername === '' && nextHost === '') {
			setSearching(false);
			setUsers([]);
			return;
		}

		if (typeof window === 'undefined') return;
		setSearching(true);
		searchTimerRef.current = window.setTimeout(() => {
			searchTimerRef.current = null;
			void pakkiApi<Misskey.entities.UserDetailed[]>('users/search-by-username-and-host', {
				username: nextUsername,
				host: computedLocalOnly ? '.' : nextHost,
				limit: 10,
				detail: false,
			}).then((foundUsers) => {
				if (seq !== searchSeqRef.current) return;
				setSearching(false);
				setUsers(Array.isArray(foundUsers) ? filterUsers(foundUsers) : []);
			}).catch(() => {
				if (seq !== searchSeqRef.current) return;
				setSearching(false);
				setUsers([]);
			});
		}, USER_SELECT_SEARCH_DEBOUNCE_MS);
	}, [clearSearchTimer, computedLocalOnly, filterUsers]);

	const handleUsernameChange = useCallback((next: string) => {
		setUsername(next);
		runSearch(next, host);
	}, [host, runSearch]);

	const handleHostChange = useCallback((next: string) => {
		setHost(next);
		runSearch(username, next);
	}, [runSearch, username]);

	const confirmUser = useCallback((user: Misskey.entities.UserDetailed | null) => {
		if (user == null || settledRef.current) return;
		settledRef.current = true;
		onOk?.(user);
		onDone?.(user);

		const existing = pakkiStorage.getJson<string[]>(RECENTLY_USED_USERS_STORAGE_KEY) ?? [];
		const nextRecents = [user.id, ...existing.filter((id) => id !== user.id)].slice(0, 16);
		pakkiStorage.setJson(RECENTLY_USED_USERS_STORAGE_KEY, nextRecents);

		dialogRef.current?.close();
	}, [onDone, onOk]);

	const handleOk = useCallback(() => {
		confirmUser(selected);
	}, [confirmUser, selected]);

	const handleCancel = useCallback(() => {
		if (!settledRef.current) {
			settledRef.current = true;
			onCancel?.();
		}
		dialogRef.current?.close();
	}, [onCancel]);

	const handleClosed = useCallback(() => {
		if (!settledRef.current) {
			settledRef.current = true;
			onCancel?.();
		}
		onClosed?.();
	}, [onCancel, onClosed]);

	const renderUserRow = (user: Misskey.entities.UserDetailed) => {
		const isSelected = selected != null && selected.id === user.id;
		return h('button', {
			key: user.id,
			type: 'button',
			role: 'option',
			'aria-selected': isSelected,
			'data-user-id': user.id,
			className: cx('_button', styles.userSelectItem, isSelected && styles.userSelectItemSelected),
			onClick: () => setSelected(user),
			onDoubleClick: () => confirmUser(user),
		},
		h(PakkiAvatar, {
			user,
			className: styles.userSelectAvatar,
			indicator: true,
		}),
		h('div', { className: styles.userSelectBody },
			h('div', { className: styles.userSelectName }, h(PakkiUserName, { user })),
			h('div', { className: styles.userSelectAcct }, h(PakkiAcct, { user })),
		),
		);
	};

	return h(PakkiModalWindow, {
		ref: dialogRef,
		withOkButton: true,
		okButtonDisabled: selected == null,
		header: pakkiI18n.ts.selectUser,
		onClick: handleCancel,
		onClose: handleCancel,
		onEsc: handleCancel,
		onOk: handleOk,
		onClosed: handleClosed,
	},
	h('div', null,
		h('div', { className: styles.userSelectForm },
			computedLocalOnly
				? h(PakkiInput, {
					value: username,
					onChange: (val) => handleUsernameChange(String(val)),
					autofocus: true,
					name: 'username',
					ariaLabel: pakkiI18n.ts.username,
					label: pakkiI18n.ts.username,
					prefix: '@',
				})
				: h('div', { className: styles.userSelectSplit },
					h(PakkiInput, {
						value: username,
						onChange: (val) => handleUsernameChange(String(val)),
						autofocus: true,
						name: 'username',
						ariaLabel: pakkiI18n.ts.username,
						label: pakkiI18n.ts.username,
						prefix: '@',
					}),
					h(PakkiInput, {
						value: host,
						onChange: (val) => handleHostChange(String(val)),
						datalist: hostDatalist,
						name: 'host',
						ariaLabel: pakkiI18n.ts.host,
						label: pakkiI18n.ts.host,
						prefix: '@',
					}),
				),
		),
		hasQuery && h('div', {
			className: cx(styles.userSelectResult, users.length > 0 && styles.userSelectResultHit),
		},
		users.length > 0
			? h('div', { className: styles.userSelectUsers, role: 'listbox', 'aria-label': pakkiI18n.ts.selectUser },
				users.map(renderUserRow),
			)
			: !searching && h('div', { className: styles.userSelectEmpty },
				h('span', null, pakkiI18n.ts.noUsers),
			),
		),
		!hasQuery && h('div', { className: styles.userSelectRecent },
			h('div', { className: styles.userSelectUsers, role: 'listbox', 'aria-label': pakkiI18n.ts.selectUser },
				recentUsers.map(renderUserRow),
			),
		),
	),
	);
}

registerLazyPakkiOverlay('user-select-dialog', PakkiUserSelectDialog);
