/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	useCallback,
	useEffect,
	useEffectEvent,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { createPortal } from 'react-dom';
import { acct } from '@@/js/user.js';
import { emojilist } from '@@/js/emojilist.js';
import { getSharedOffthreadComputeClient } from '@@/js/offthread-compute-client.js';
import { pakkiApi } from '../core/api-client.js';
import { useOptionalPakkiBridge, usePakkiSnapshotField } from '../core/host-context.js';
import { schedulePakkiEnterFrame } from '../core/pakki-motion.js';
import { pakkiI18n } from '../core/runtime.js';
import { pakkiStorage } from '../core/storage.js';
import { getDefaultPakkiDriveLaunchers } from '../drive/drive-types.js';
import { recordPakkiRecentlyUsedEmoji, usePakkiEmojiPickerRuntime } from '../emoji/emoji-catalog.js';
import { PakkiCustomEmoji, PakkiEmoji } from '../mfm/PakkiMfmEmojiNodes.js';
import { PakkiUserName } from '../note/PakkiUserName.js';
import { acquirePakkiPopover, claimPakkiZIndex, isTopPakkiFocusTrap } from '../overlays/overlay-stack.js';
import { getPakkiPopupViewport } from '../overlays/popup-anchor.js';
import { cx, h } from '../shell/h.js';
import { resolvePakkiStaticAvatarUrl } from '../ui/PakkiAvatar.js';
import {
	getAutocompleteMfmParams,
	getAutocompleteMfmTags,
	getPakkiEmojiListVersion,
	mapEmojiSearchResultsToAutocompleteDefs,
	searchAutocompleteEmojis,
	searchAutocompleteExactUnicodeEmojis,
} from './autocomplete.js';
import styles from './pakki-autocomplete.module.scss';
import type {
	PakkiAutocompleteCompleteInfo,
	PakkiAutocompleteCompletionResult,
	PakkiAutocompleteEmojiDef,
	PakkiAutocompleteMode,
} from './autocomplete.js';
import type * as Misskey from 'misskey-js';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';

export type PakkiAutocompleteProps<T extends PakkiAutocompleteMode = PakkiAutocompleteMode> = {
	type: T;
	q: PakkiAutocompleteCompleteInfo[T]['query'];
	textarea: HTMLElement;
	x: number;
	y: number;
	recentUsers?: readonly Misskey.entities.User[];
	pinnedUsers?: readonly Misskey.entities.User[];
	searchUsers?: (username: string, host?: string) => Promise<Misskey.entities.User[]>;
	searchHashtags?: (query: string) => Promise<string[]>;
	selectUser?: () => Promise<Misskey.entities.UserLite | null>;
	close: () => void;
	onDone?: (result: PakkiAutocompleteCompletionResult<T>) => void;
	onClosed?: () => void;
};

const REMOTE_SEARCH_DEBOUNCE_MS = 150;

function readSessionCache<T>(key: string): T | null {
	if (typeof window === 'undefined') return null;
	try {
		const raw = window.sessionStorage?.getItem(key);
		if (!raw) return null;
		return JSON.parse(raw) as T;
	} catch {
		return null;
	}
}

function writeSessionCache(key: string, value: unknown): void {
	if (typeof window === 'undefined') return;
	try {
		window.sessionStorage?.setItem(key, JSON.stringify(value));
	} catch {
	}
}

function buildUserDefaultSuggestions(
	recentUsers?: readonly Misskey.entities.User[],
	pinnedUsers?: readonly Misskey.entities.User[],
): Misskey.entities.User[] {
	const seen = new Set<string>();
	const merged: Misskey.entities.User[] = [];
	for (const list of [pinnedUsers, recentUsers]) {
		if (!list) continue;
		for (const u of list) {
			if (seen.has(u.id)) continue;
			seen.add(u.id);
			merged.push(u);
		}
	}
	return merged;
}

export function PakkiAutocomplete<T extends PakkiAutocompleteMode = PakkiAutocompleteMode>({
	type,
	q,
	textarea,
	x,
	y,
	recentUsers,
	pinnedUsers,
	searchUsers,
	searchHashtags,
	selectUser,
	close,
	onDone,
	onClosed,
}: PakkiAutocompleteProps<T>): ReactNode {
	const emojiRuntime = usePakkiEmojiPickerRuntime();
	const bridge = useOptionalPakkiBridge();
	const useStaticAvatars = usePakkiSnapshotField('useStaticAvatars') ?? false;
	const rootElRef = useRef<HTMLDivElement | null>(null);
	const suggestsRef = useRef<HTMLOListElement | null>(null);
	const hasPositionedRef = useRef(false);
	const enterCancelRef = useRef<(() => void) | null>(null);
	const [zIndex] = useState(() => claimPakkiZIndex('high'));

	const [users, setUsers] = useState<Misskey.entities.User[]>(() => (
		type === 'user' && !q ? buildUserDefaultSuggestions(recentUsers, pinnedUsers) : []
	));
	const [hashtags, setHashtags] = useState<string[]>([]);
	const [emojis, setEmojis] = useState<PakkiAutocompleteEmojiDef[]>([]);
	const [mfmTags, setMfmTags] = useState<string[]>([]);
	const [mfmParams, setMfmParams] = useState<string[]>([]);
	const [selectedIndex, setSelectedIndex] = useState(-1);
	const usersRef = useRef(users);
	usersRef.current = users;
	const hashtagsRef = useRef(hashtags);
	hashtagsRef.current = hashtags;
	const emojisRef = useRef(emojis);
	emojisRef.current = emojis;
	const selectedIndexRef = useRef(selectedIndex);
	selectedIndexRef.current = selectedIndex;

	const requestSeqRef = useRef(0);
	const remoteTimerRef = useRef<number | null>(null);
	const requestedEmojiCatalogRef = useRef(false);

	useEffect(() => {
		if (type !== 'emoji') {
			requestedEmojiCatalogRef.current = false;
			return;
		}
		if (emojiRuntime.customEmojis.length === 0 && !requestedEmojiCatalogRef.current) {
			requestedEmojiCatalogRef.current = true;
			void emojiRuntime.ensureCustomEmojis?.();
		}
	}, [emojiRuntime.customEmojis.length, emojiRuntime.ensureCustomEmojis, type]);

	const clearRemoteTimer = useCallback(() => {
		if (remoteTimerRef.current != null && typeof window !== 'undefined') {
			window.clearTimeout(remoteTimerRef.current);
			remoteTimerRef.current = null;
		}
		requestSeqRef.current += 1;
	}, []);

	const complete = useCallback(<K extends PakkiAutocompleteMode>(
		completeType: K,
		value: PakkiAutocompleteCompleteInfo[K]['payload'],
	) => {
		if (completeType === 'emoji' || completeType === 'emojiComplete') {
			recordPakkiRecentlyUsedEmoji(value as string, null, emojiRuntime);
		}
		onDone?.({ type: completeType, value } as unknown as PakkiAutocompleteCompletionResult<T>);
		onClosed?.();
	}, [emojiRuntime, onClosed, onDone]);

	const completeMfmParam = useCallback((param: string) => {
		if (type !== 'mfmParam') return;
		const paramQuery = q as PakkiAutocompleteCompleteInfo['mfmParam']['query'];
		const nextParams = [...paramQuery.params.slice(0, -1), param];
		complete('mfmParam', nextParams.join(','));
	}, [complete, q, type]);

	const handleChooseUser = useCallback(() => {
		close();
		const picker = selectUser ?? getDefaultPakkiDriveLaunchers()?.selectUser;
		if (!picker) return;
		void picker().then((picked) => {
			if (!picked) return;
			complete('user', picked as Misskey.entities.User);
			textarea.focus({ preventScroll: true });
		});
	}, [close, complete, selectUser, textarea]);

	useEffect(() => {
		clearRemoteTimer();
		selectedIndexRef.current = -1;
		setSelectedIndex(-1);

		if (type === 'user') {
			const queryStr = typeof q === 'string' ? q : null;
			if (!queryStr) {
				const defaultUsers = buildUserDefaultSuggestions(recentUsers, pinnedUsers);
				usersRef.current = defaultUsers;
				itemsCountRef.current = defaultUsers.length + 1;
				setUsers(defaultUsers);
				return undefined;
			}
			const cacheKey = `autocomplete:user:${queryStr}`;
			const cached = readSessionCache<Misskey.entities.User[]>(cacheKey);
			if (cached) {
				usersRef.current = cached;
				itemsCountRef.current = cached.length + 1;
				setUsers(cached);
				return undefined;
			}
			const seq = requestSeqRef.current;
			remoteTimerRef.current = window.setTimeout(() => {
				remoteTimerRef.current = null;
				const [username = '', host] = queryStr.split('@');
				const req = searchUsers
					? searchUsers(username, host)
					: pakkiApi<Misskey.entities.User[]>('users/search-by-username-and-host', {
						username,
						host,
						limit: 10,
						detail: false,
					});
				void req.then((searchedUsers) => {
					writeSessionCache(cacheKey, searchedUsers);
					if (seq !== requestSeqRef.current) return;
					const prevIdx = selectedIndexRef.current;
					let nextIdx = -1;
					if (prevIdx === usersRef.current.length) {
						nextIdx = searchedUsers.length;
					} else if (prevIdx >= 0 && prevIdx < usersRef.current.length) {
						const selectedId = usersRef.current[prevIdx]?.id;
						nextIdx = selectedId != null ? searchedUsers.findIndex((u) => u.id === selectedId) : -1;
					}
					usersRef.current = searchedUsers;
					itemsCountRef.current = searchedUsers.length + 1;
					selectedIndexRef.current = nextIdx;
					setUsers(searchedUsers);
					setSelectedIndex(nextIdx);
				}).catch(() => {});
			}, REMOTE_SEARCH_DEBOUNCE_MS);
			return clearRemoteTimer;
		}

		if (type === 'hashtag') {
			const queryStr = typeof q === 'string' ? q : '';
			if (queryStr === '') {
				const recentHashtags = pakkiStorage.getJson<string[]>('hashtags') ?? [];
				hashtagsRef.current = recentHashtags;
				itemsCountRef.current = recentHashtags.length;
				setHashtags(recentHashtags);
				return undefined;
			}
			const cacheKey = `autocomplete:hashtag:${queryStr}`;
			const cached = readSessionCache<string[]>(cacheKey);
			if (cached) {
				hashtagsRef.current = cached;
				itemsCountRef.current = cached.length;
				setHashtags(cached);
				return undefined;
			}
			const seq = requestSeqRef.current;
			remoteTimerRef.current = window.setTimeout(() => {
				remoteTimerRef.current = null;
				const req = searchHashtags
					? searchHashtags(queryStr)
					: pakkiApi<string[]>('hashtags/search', {
						query: queryStr,
						limit: 30,
					});
				void req.then((searched) => {
					writeSessionCache(cacheKey, searched);
					if (seq !== requestSeqRef.current) return;
					const prevIdx = selectedIndexRef.current;
					const selectedTag = prevIdx >= 0 && prevIdx < hashtagsRef.current.length ? hashtagsRef.current[prevIdx] : undefined;
					const nextIdx = selectedTag != null ? searched.indexOf(selectedTag) : -1;
					hashtagsRef.current = searched;
					itemsCountRef.current = searched.length;
					selectedIndexRef.current = nextIdx;
					setHashtags(searched);
					setSelectedIndex(nextIdx);
				}).catch(() => {});
			}, REMOTE_SEARCH_DEBOUNCE_MS);
			return clearRemoteTimer;
		}

		if (type === 'emoji') {
			const queryStr = typeof q === 'string' ? q : '';
			if (queryStr === '') {
				const initialEmojis = searchAutocompleteEmojis('', {
					customEmojis: emojiRuntime.customEmojis,
					additionalUnicodeEmojiIndexes: emojiRuntime.additionalUnicodeEmojiIndexes,
					recentlyUsedEmojis: emojiRuntime.recentlyUsedEmojis,
				});
				emojisRef.current = initialEmojis;
				itemsCountRef.current = initialEmojis.length;
				setEmojis(initialEmojis);
				return undefined;
			}
			const seq = requestSeqRef.current;
			const currentCustom = emojiRuntime.customEmojis;
			const additionalUnicodeMap = emojiRuntime.additionalUnicodeEmojiIndexes;
			const additionalUnicodeIndexes = additionalUnicodeMap ? Object.values(additionalUnicodeMap) : [];
			void getSharedOffthreadComputeClient().searchEmojis({
				query: queryStr,
				max: 30,
				customVersion: getPakkiEmojiListVersion(currentCustom),
				customEmojis: currentCustom,
				unicodeBase: emojilist,
				additionalUnicodeIndexes,
			}).then((res) => {
				if (!res || seq !== requestSeqRef.current) return;
				const customMatches: Misskey.entities.EmojiSimple[] = [];
				for (const idx of res.customIndices) {
					const item = currentCustom[idx];
					if (item) customMatches.push(item);
				}
				const unicodeMatches: (typeof emojilist)[number][] = [];
				for (const idx of res.unicodeIndices) {
					const item = emojilist[idx];
					if (item) unicodeMatches.push(item);
				}
				const nextEmojis = mapEmojiSearchResultsToAutocompleteDefs(
					queryStr,
					customMatches,
					unicodeMatches,
					additionalUnicodeMap,
					30,
				);
				const prevIdx = selectedIndexRef.current;
				const selectedDef = prevIdx >= 0 && prevIdx < emojisRef.current.length
					? emojisRef.current[prevIdx]
					: undefined;
				const nextIdx = selectedDef != null
					? nextEmojis.findIndex((item) => (
						Boolean(item.isCustomEmoji) === Boolean(selectedDef.isCustomEmoji)
						&& item.emoji === selectedDef.emoji
					))
					: -1;
				emojisRef.current = nextEmojis;
				itemsCountRef.current = nextEmojis.length;
				selectedIndexRef.current = nextIdx;
				setEmojis(nextEmojis);
				setSelectedIndex(nextIdx);
			});
			return clearRemoteTimer;
		}

		if (type === 'emojiComplete') {
			const queryStr = typeof q === 'string' ? q : '';
			const exactEmojis = searchAutocompleteExactUnicodeEmojis(
				queryStr,
				emojiRuntime.additionalUnicodeEmojiIndexes,
			);
			emojisRef.current = exactEmojis;
			itemsCountRef.current = exactEmojis.length;
			setEmojis(exactEmojis);
			return undefined;
		}

		if (type === 'mfmTag') {
			const queryStr = typeof q === 'string' ? q : '';
			const nextTags = getAutocompleteMfmTags(queryStr);
			itemsCountRef.current = nextTags.length;
			setMfmTags(nextTags);
			return undefined;
		}

		if (type === 'mfmParam') {
			const paramQuery = q as PakkiAutocompleteCompleteInfo['mfmParam']['query'];
			const nextParams = getAutocompleteMfmParams(paramQuery);
			itemsCountRef.current = nextParams.length;
			setMfmParams(nextParams);
		}
		return undefined;
	}, [
		clearRemoteTimer,
		emojiRuntime.additionalUnicodeEmojiIndexes,
		emojiRuntime.customEmojis,
		emojiRuntime.recentlyUsedEmojis,
		pinnedUsers,
		q,
		recentUsers,
		searchHashtags,
		searchUsers,
		type,
	]);

	useEffect(() => () => {
		enterCancelRef.current?.();
		enterCancelRef.current = null;
	}, []);

	useLayoutEffect(() => {
		const root = rootElRef.current;
		if (!root || typeof window === 'undefined') return;
		const align = () => {
			const viewport = getPakkiPopupViewport();
			const bottom = viewport.top + viewport.height;
			const space = Math.max(y - viewport.top, bottom - y - 24);
			root.style.setProperty('--pakki-autocomplete-height', `${Math.min(viewport.height, space)}px`);
			const left = Math.max(viewport.left, Math.min(x, viewport.left + viewport.width - root.offsetWidth));
			const height = root.offsetHeight;
			const above = y + height + 24 > bottom;
			const top = Math.max(viewport.top, above ? Math.min(y, bottom) - height : y);
			root.style.marginTop = above ? '0' : 'calc(1em + 8px)';
			root.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
		};
		align();
		window.visualViewport?.addEventListener('resize', align);
		window.visualViewport?.addEventListener('scroll', align);
		if (!hasPositionedRef.current) {
			hasPositionedRef.current = true;
			enterCancelRef.current?.();
			enterCancelRef.current = schedulePakkiEnterFrame(() => {
				if (rootElRef.current === root && root.isConnected) {
					root.dataset.positioned = 'true';
				}
			});
		}
		return () => {
			window.visualViewport?.removeEventListener('resize', align);
			window.visualViewport?.removeEventListener('scroll', align);
		};
	});

	const itemsCount = useMemo(() => {
		if (type === 'user') return users.length + 1;
		if (type === 'hashtag') return hashtags.length;
		if (type === 'emoji' || type === 'emojiComplete') return emojis.length;
		if (type === 'mfmTag') return mfmTags.length;
		if (type === 'mfmParam') return mfmParams.length;
		return 0;
	}, [emojis.length, hashtags.length, mfmParams.length, mfmTags.length, type, users.length]);

	const itemsCountRef = useRef(itemsCount);
	itemsCountRef.current = itemsCount;

	const selectNext = useCallback(() => {
		const count = itemsCountRef.current;
		if (count === 0) {
			setSelectedIndex(-1);
			return;
		}
		setSelectedIndex((prev) => {
			const next = prev + 1 >= count ? 0 : prev + 1;
			selectedIndexRef.current = next;
			return next;
		});
	}, []);

	const selectPrev = useCallback(() => {
		const count = itemsCountRef.current;
		if (count === 0) {
			setSelectedIndex(-1);
			return;
		}
		setSelectedIndex((prev) => {
			const next = prev - 1 < 0 ? count - 1 : prev - 1;
			selectedIndexRef.current = next;
			return next;
		});
	}, []);

	const activateSelected = useCallback((idx: number): boolean => {
		const list = suggestsRef.current;
		if (!list || idx < 0 || idx >= list.children.length) return false;
		const target = list.children[idx] as HTMLElement | undefined;
		target?.click();
		return Boolean(target);
	}, []);

	const handleNavigationKey = useCallback((event: globalThis.KeyboardEvent | ReactKeyboardEvent<HTMLElement>): boolean => {
		const nativeEv = 'nativeEvent' in event ? event.nativeEvent : event;
		if (nativeEv.isComposing || event.key === 'Process' || nativeEv.keyCode === 229) {
			return false;
		}

		const cancelEvent = () => {
			event.preventDefault();
			event.stopPropagation();
		};

		if (itemsCountRef.current <= 0) {
			if (event.key === 'Escape' || event.key === 'Enter') {
				close();
			}
			return false;
		}

		switch (event.key) {
			case 'Enter':
				if (selectedIndexRef.current >= 0 && selectedIndexRef.current < itemsCountRef.current) {
					cancelEvent();
					activateSelected(selectedIndexRef.current);
					return true;
				}
				close();
				return false;
			case 'Escape':
				cancelEvent();
				close();
				return true;
			case 'ArrowUp':
				if (selectedIndexRef.current >= 0 && selectedIndexRef.current < itemsCountRef.current) {
					cancelEvent();
					selectPrev();
					return true;
				}
				close();
				return false;
			case 'ArrowDown':
				cancelEvent();
				selectNext();
				return true;
			case 'Tab':
				if (event.shiftKey) {
					if (selectedIndexRef.current >= 0 && selectedIndexRef.current < itemsCountRef.current) {
						cancelEvent();
						selectPrev();
						return true;
					}
					close();
					return false;
				}
				cancelEvent();
				selectNext();
				return true;
			default:
				return false;
		}
	}, [activateSelected, close, selectNext, selectPrev]);

	useEffect(() => {
		const onTextareaKeydown = (ev: globalThis.KeyboardEvent) => {
			if (!rootElRef.current || isTopPakkiFocusTrap(rootElRef.current)) handleNavigationKey(ev);
		};
		textarea.addEventListener('keydown', onTextareaKeydown);
		return () => textarea.removeEventListener('keydown', onTextareaKeydown);
	}, [handleNavigationKey, textarea]);

	useEffect(() => {
		const list = suggestsRef.current;
		if (!list || selectedIndex < 0 || selectedIndex >= list.children.length) return;
		const el = list.children[selectedIndex] as HTMLElement | undefined;
		el?.scrollIntoView?.({ block: 'nearest' });
	}, [selectedIndex]);

	const emojiItems = useMemo(() => {
		const query = typeof q === 'string' && q.length > 0 ? q.toLowerCase() : null;
		return emojis.map((emoji) => {
			if (!query) return { emoji, highlight: null as [string, string, string] | null };
			const index = emoji.name.toLowerCase().indexOf(query);
			if (index === -1) return { emoji, highlight: null as [string, string, string] | null };
			return {
				emoji,
				highlight: [
					emoji.name.slice(0, index),
					emoji.name.slice(index, index + query.length),
					emoji.name.slice(index + query.length),
				] as [string, string, string],
			};
		});
	}, [emojis, q]);

	const onItemKeyDown = useCallback((ev: ReactKeyboardEvent<HTMLElement>) => {
		const handled = handleNavigationKey(ev);
		if (!handled) {
			ev.stopPropagation();
			textarea.focus({ preventScroll: true });
		}
	}, [handleNavigationKey, textarea]);

	const renderList = (): ReactNode => {
		if (type === 'user') {
			return h('ol', {
				ref: suggestsRef,
				role: 'listbox',
				className: styles.list,
			},
			users.map((user, idx) => h('li', {
				key: user.id,
				role: 'option',
				tabIndex: -1,
				'aria-selected': selectedIndex === idx,
				'data-selected': selectedIndex === idx ? 'true' : undefined,
				className: styles.item,
				onClick: () => complete('user', user),
				onKeyDown: onItemKeyDown,
			},
			h('img', {
				className: styles.avatar,
				src: resolvePakkiStaticAvatarUrl(user.avatarUrl, useStaticAvatars, bridge?.actions.getStaticImageUrl) ?? user.avatarUrl,
				alt: '',
			}),
			h('span', { className: styles.userName }, h(PakkiUserName, { user })),
			h('span', null, `@${acct(user)}`),
			)),
			h('li', {
				key: '__select_user__',
				role: 'option',
				tabIndex: -1,
				'aria-selected': selectedIndex === users.length,
				'data-selected': selectedIndex === users.length ? 'true' : undefined,
				className: styles.item,
				onClick: handleChooseUser,
				onKeyDown: onItemKeyDown,
			}, pakkiI18n.ts.selectUser),
			);
		}

		if (type === 'hashtag' && hashtags.length > 0) {
			return h('ol', {
				ref: suggestsRef,
				role: 'listbox',
				className: styles.list,
			}, hashtags.map((hashtag, idx) => h('li', {
				key: hashtag,
				role: 'option',
				tabIndex: -1,
				'aria-selected': selectedIndex === idx,
				'data-selected': selectedIndex === idx ? 'true' : undefined,
				className: styles.item,
				onClick: () => complete('hashtag', hashtag),
				onKeyDown: onItemKeyDown,
			}, h('span', { className: 'name' }, hashtag))));
		}

		if ((type === 'emoji' || type === 'emojiComplete') && emojis.length > 0) {
			return h('ol', {
				ref: suggestsRef,
				role: 'listbox',
				className: styles.list,
			}, emojiItems.map(({ emoji, highlight }, idx) => h('li', {
				key: `${emoji.emoji}:${emoji.name}`,
				role: 'option',
				tabIndex: -1,
				'aria-selected': selectedIndex === idx,
				'data-selected': selectedIndex === idx ? 'true' : undefined,
				className: styles.item,
				onClick: () => complete(type, emoji.emoji),
				onKeyDown: onItemKeyDown,
			},
			emoji.isCustomEmoji
				? h(PakkiCustomEmoji, { name: emoji.emoji, className: styles.emoji, fallbackToImage: true })
				: h(PakkiEmoji, { emoji: emoji.emoji, className: styles.emoji }),
			highlight
				? h('span', { className: styles.emojiName }, highlight[0], h('b', null, highlight[1]), highlight[2])
				: h('span', { className: styles.emojiName }, emoji.name),
			emoji.aliasOf && h('span', { className: styles.emojiAlias }, `(${emoji.aliasOf})`),
			)));
		}

		if (type === 'mfmTag' && mfmTags.length > 0) {
			return h('ol', {
				ref: suggestsRef,
				role: 'listbox',
				className: styles.list,
			}, mfmTags.map((tag, idx) => h('li', {
				key: tag,
				role: 'option',
				tabIndex: -1,
				'aria-selected': selectedIndex === idx,
				'data-selected': selectedIndex === idx ? 'true' : undefined,
				className: styles.item,
				onClick: () => complete('mfmTag', tag),
				onKeyDown: onItemKeyDown,
			}, h('span', null, tag))));
		}

		if (type === 'mfmParam' && mfmParams.length > 0) {
			return h('ol', {
				ref: suggestsRef,
				role: 'listbox',
				className: styles.list,
			}, mfmParams.map((param, idx) => h('li', {
				key: param,
				role: 'option',
				tabIndex: -1,
				'aria-selected': selectedIndex === idx,
				'data-selected': selectedIndex === idx ? 'true' : undefined,
				className: styles.item,
				onClick: () => completeMfmParam(param),
				onKeyDown: onItemKeyDown,
			}, h('span', null, param))));
		}

		return null;
	};

	const listNode = renderList();
	const visible = listNode != null;
	const dismiss = useEffectEvent(close);
	useLayoutEffect(() => {
		if (!visible || !rootElRef.current) return;
		return acquirePakkiPopover(rootElRef.current, dismiss, textarea);
	}, [visible, textarea]);
	if (!listNode) return null;

	const popup = h('div', {
		ref: rootElRef,
		className: cx('_popup', '_shadow', styles.root),
		style: { zIndex },
		'data-pakki-autocomplete': type,
		onMouseDown: (ev) => {
			if ((ev.target as Element).closest('[role="option"]')) ev.preventDefault();
		},
		onContextMenu: (ev) => ev.preventDefault(),
	}, listNode);
	// The overlay host is inert while a modal owns focus.
	const modal = textarea.closest('[data-pakki-modal-type]');
	return modal ? createPortal(popup, modal) : popup;
}
