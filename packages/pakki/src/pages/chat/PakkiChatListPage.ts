/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { connectPakkiChannel, onPakkiApiRuntimeReset, pakkiApi } from '../../core/api-client.js';
import {
	getPakkiEntityStoreGeneration,
	getPakkiTimelineCacheVersion,
	registerPakkiTimelineCachePurgeHandler,
	subscribePakkiTimelineCacheInvalidation,
} from '../../core/entity-store.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { getAccount, subscribeSession } from '../../runtime/session.js';
import { PakkiAcct } from '../../mfm/PakkiAcct.js';
import { PakkiTime } from '../../mfm/PakkiMfmLeafNodes.js';
import { PakkiUserName } from '../../note/PakkiUserName.js';
import { PakkiModalWindow } from '../../overlays/PakkiModalWindow.js';
import { pakkiAlert, pakkiToast } from '../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../shell/h.js';
import { PakkiAvatar } from '../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiFolder } from '../../ui/PakkiFolder.js';
import { PakkiInfo } from '../../ui/PakkiInfo.js';
import { PakkiInput } from '../../ui/PakkiInput.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiTextarea } from '../../ui/PakkiTextarea.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { PakkiChatMessageItem } from './PakkiChatMessageItem.js';
import {
	beginFederatedDmReadAll,
	buildUnifiedHistory,
	fetchChatListHomeData,
	formatCanonicalMention,
	getDirectMessageOtherIds,
	getReadStateKeyForOtherIds,
	handleReadAllDirectMessagesEvent,
	isFederatedDmRead,
	makeDirectConversationPath,
	markFederatedDmRead,
	markFederatedDmUnread,
	resolveDirectNotePeers,
	resolvePakkiChatAvailability,
	resolvePickedChatUser,
	searchUnifiedChatMessages,
	serializeDirectParticipantsParam,
	sortHistoryEntries,
	toChatErrorMessage,
	toChatHistoryEntryFromStreamMessage,
	viewerToUserLite,
} from './pakki-chat-types.js';
import styles from './pakki-chat.module.scss';
import type { PakkiChatHistoryEntry, PakkiChatListTab, PakkiUnifiedChatMessage } from './pakki-chat-types.js';
import type { PakkiTab } from '../../ui/PakkiTabs.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

export type PakkiChatListPageProps = {
	initialTab?: PakkiChatListTab;
	onNavigate?: (path: string) => void;
};

function ChatRoomCard({ room, onNavigate }: { room: Misskey.entities.ChatRoom; onNavigate: (path: string) => void }) {
	const href = `/chat/room/${room.id}`;
	return h('a', {
		href,
		className: cx('_panel', '_gaps_s', styles.roomCard),
		'data-pakki-chat-room-card': room.id,
		onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
			if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
			ev.preventDefault();
			onNavigate(href);
		},
	},
	h('div', { className: styles.roomHeader },
		h('div', { className: styles.roomName }, room.name),
		h(PakkiAvatar, { user: room.owner, link: false, className: styles.roomAvatar }),
	),
	h('hr'),
	h('div', null, room.description || pakkiI18n.ts.noDescription),
	);
}

const PAKKI_MAX_CHAT_SWR_SLOTS = 2;
const PAKKI_MAX_CHAT_SWR_ITEMS = 25;

type ChatListPeerSwrEntry = {
	viewerId: string;
	canLocalChat: boolean;
	cacheVersion: number;
	entityGeneration: number;
	history: PakkiChatHistoryEntry[];
	invitations: Misskey.entities.ChatRoomInvitation[];
};

const chatListPeerSwrCache = new Map<string, ChatListPeerSwrEntry>();
let chatSwrListenersBound = false;
let lastChatSwrAccountId: string | null = null;

function ensureChatSwrListeners(): void {
	if (chatSwrListenersBound) return;
	chatSwrListenersBound = true;
	lastChatSwrAccountId = getAccount()?.id ?? null;
	subscribePakkiTimelineCacheInvalidation(clearPakkiChatListPeerSwrCache);
	registerPakkiTimelineCachePurgeHandler(clearPakkiChatListPeerSwrCache);
	onPakkiApiRuntimeReset(clearPakkiChatListPeerSwrCache);
	subscribeSession(() => {
		const nextId = getAccount()?.id ?? null;
		if (nextId !== lastChatSwrAccountId) {
			lastChatSwrAccountId = nextId;
			clearPakkiChatListPeerSwrCache();
		}
	});
}

function chatSwrKey(viewerId: string, canLocalChat: boolean): string {
	return `${viewerId}\0${canLocalChat ? '1' : '0'}`;
}

function readChatListPeerSwr(viewerId: string | null, canLocalChat: boolean): ChatListPeerSwrEntry | undefined {
	if (!viewerId) return undefined;
	ensureChatSwrListeners();
	const key = chatSwrKey(viewerId, canLocalChat);
	const entry = chatListPeerSwrCache.get(key);
	if (!entry) return undefined;
	if (
		entry.viewerId !== viewerId
		|| entry.canLocalChat !== canLocalChat
		|| entry.cacheVersion !== getPakkiTimelineCacheVersion()
		|| entry.entityGeneration !== getPakkiEntityStoreGeneration()
	) {
		chatListPeerSwrCache.delete(key);
		return undefined;
	}
	chatListPeerSwrCache.delete(key);
	chatListPeerSwrCache.set(key, entry);
	return entry;
}

function writeChatListPeerSwr(
	viewerId: string | null,
	canLocalChat: boolean,
	history: PakkiChatHistoryEntry[],
	invitations: Misskey.entities.ChatRoomInvitation[],
): void {
	if (!viewerId) return;
	ensureChatSwrListeners();
	const key = chatSwrKey(viewerId, canLocalChat);
	chatListPeerSwrCache.delete(key);
	chatListPeerSwrCache.set(key, {
		viewerId,
		canLocalChat,
		cacheVersion: getPakkiTimelineCacheVersion(),
		entityGeneration: getPakkiEntityStoreGeneration(),
		history: history.slice(0, PAKKI_MAX_CHAT_SWR_ITEMS),
		invitations: invitations.slice(0, PAKKI_MAX_CHAT_SWR_ITEMS),
	});
	while (chatListPeerSwrCache.size > PAKKI_MAX_CHAT_SWR_SLOTS) {
		const oldestKey = chatListPeerSwrCache.keys().next().value;
		if (oldestKey === undefined) break;
		chatListPeerSwrCache.delete(oldestKey);
	}
}

export function clearPakkiChatListPeerSwrCache(): void {
	chatListPeerSwrCache.clear();
}

export function getPakkiChatListPeerSwrEntryCount(): number {
	return chatListPeerSwrCache.size;
}

function CreateRoomModal({ onCreated, onClose }: { onCreated: (room: Misskey.entities.ChatRoom) => void; onClose: () => void }) {
	const [name, setName] = useState('');
	const [description, setDescription] = useState('');
	const [submitting, setSubmitting] = useState(false);

	const submit = async () => {
		const trimmed = name.trim();
		if (!trimmed || submitting) return;
		setSubmitting(true);
		try {
			const created = await pakkiApi<Misskey.entities.ChatRoom>('chat/rooms/create', {
				name: trimmed,
				description: description.trim() || undefined,
			});
			onCreated(created);
		} catch (err: unknown) {
			void pakkiAlert({ type: 'error', text: toChatErrorMessage(err, pakkiI18n.ts.somethingHappened) });
		} finally {
			setSubmitting(false);
		}
	};

	return h(PakkiModalWindow, {
		withOkButton: true,
		okButtonDisabled: !name.trim() || submitting,
		width: 420,
		height: 360,
		header: pakkiI18n.ts.createNew,
		onClick: onClose,
		onClose,
		onEsc: onClose,
		onOk: () => { void submit(); },
	},
	h('div', { className: styles.modalStack },
		h(PakkiInput, {
			value: name,
			autofocus: true,
			label: pakkiI18n.ts.name,
			name: 'roomName',
			onChange: (v) => setName(String(v)),
			onEnter: () => { void submit(); },
		}),
		h(PakkiTextarea, {
			value: description,
			label: pakkiI18n.ts.description,
			name: 'roomDescription',
			onChange: (v) => setDescription(v),
		}),
	),
	);
}

function GroupDirectStartModal({ meId, canLocalRoom, canFederated, onNavigate, onClose }: {
	meId: string;
	canLocalRoom: boolean;
	canFederated: boolean;
	onNavigate: (path: string) => void;
	onClose: () => void;
}) {
	const [query, setQuery] = useState('');
	const [roomName, setRoomName] = useState('');
	const [recentUsers, setRecentUsers] = useState<Misskey.entities.UserLite[]>([]);
	const [searchResults, setSearchResults] = useState<Misskey.entities.UserLite[]>([]);
	const [selectedUsers, setSelectedUsers] = useState<Misskey.entities.UserLite[]>([]);
	const [searching, setSearching] = useState(false);
	const [submitting, setSubmitting] = useState(false);
	const timerRef = useRef<number | null>(null);

	const filterCandidates = useCallback((list: Misskey.entities.UserLite[]): Misskey.entities.UserLite[] => (
		list.filter((u) => u.id !== meId && (canFederated || u.host == null))
	), [canFederated, meId]);

	useEffect(() => {
		let cancelled = false;
		void pakkiApi<Array<{ followee?: Misskey.entities.UserDetailedNotMe }>>('users/following', {
			userId: meId,
			limit: 12,
		}).then((followings) => {
			if (cancelled || !Array.isArray(followings)) return;
			const users = followings.map((f) => f.followee).filter((u): u is Misskey.entities.UserDetailedNotMe => u != null);
			setRecentUsers(filterCandidates(users));
		}).catch(() => {});
		return () => {
			cancelled = true;
			if (timerRef.current != null && typeof window !== 'undefined') window.clearTimeout(timerRef.current);
		};
	}, [filterCandidates, meId]);

	const runSearch = useCallback(async (raw: string) => {
		const q = raw.trim();
		if (q === '') {
			setSearchResults([]);
			setSearching(false);
			return;
		}
		setSearching(true);
		try {
			const trimmed = q.startsWith('@') ? q.slice(1) : q;
			const atIndex = trimmed.indexOf('@');
			const users = atIndex > 0
				? await pakkiApi<Misskey.entities.UserLite[]>('users/search-by-username-and-host', {
					username: trimmed.slice(0, atIndex),
					host: canFederated ? trimmed.slice(atIndex + 1) : '.',
					limit: 12,
					detail: false,
				})
				: await pakkiApi<Misskey.entities.UserLite[]>('users/search', {
					query: trimmed,
					origin: canFederated ? 'combined' : 'local',
					limit: 12,
					detail: false,
				});
			setSearchResults(Array.isArray(users) ? filterCandidates(users) : []);
		} catch {
			setSearchResults([]);
		} finally {
			setSearching(false);
		}
	}, [canFederated, filterCandidates]);

	const onQueryChange = useCallback((next: string) => {
		setQuery(next);
		if (typeof window === 'undefined') return;
		if (timerRef.current != null) window.clearTimeout(timerRef.current);
		timerRef.current = window.setTimeout(() => { void runSearch(next); }, 180);
	}, [runSearch]);

	const toggleUser = useCallback((user: Misskey.entities.UserLite) => {
		setSelectedUsers((prev) => (prev.some((u) => u.id === user.id) ? prev.filter((u) => u.id !== user.id) : [...prev, user]));
	}, []);

	const submit = async () => {
		if (selectedUsers.length === 0 || submitting) return;
		setSubmitting(true);
		try {
			if (selectedUsers.length === 1) {
				onClose();
				onNavigate(`/chat/user/${selectedUsers[0]!.id}`);
				return;
			}
			const allLocal = selectedUsers.every((u) => u.host == null);
			if (allLocal && canLocalRoom) {
				const defaultName = selectedUsers.map((u) => u.name || u.username).slice(0, 3).join(', ');
				const createdRoom = await pakkiApi<Misskey.entities.ChatRoom>('chat/rooms/create', {
					name: roomName.trim() || defaultName,
				});
				await Promise.all(selectedUsers.map((u) => pakkiApi('chat/rooms/invitations/create', {
					roomId: createdRoom.id,
					userId: u.id,
				})));
				onClose();
				onNavigate(`/chat/room/${createdRoom.id}`);
				return;
			}
			const participantIds = selectedUsers.map((u) => u.id).sort();
			onClose();
			onNavigate(`/chat/direct/${serializeDirectParticipantsParam(participantIds)}`);
		} catch (err: unknown) {
			void pakkiAlert({ type: 'error', text: toChatErrorMessage(err, pakkiI18n.ts.somethingHappened) });
		} finally {
			setSubmitting(false);
		}
	};

	const showRoomNameInput = canLocalRoom && selectedUsers.length >= 2 && selectedUsers.every((u) => u.host == null);
	const displayUsers = query.trim() !== '' ? searchResults : recentUsers;

	return h(PakkiModalWindow, {
		withOkButton: true,
		okButtonDisabled: selectedUsers.length === 0 || submitting,
		width: 440,
		height: 520,
		header: pakkiI18n.ts._pakki.startConversation,
		onClick: onClose,
		onClose,
		onEsc: onClose,
		onOk: () => { void submit(); },
	},
	h('div', { className: styles.modalStack },
		h('div', { className: styles.modalHint }, pakkiI18n.ts._pakki.selectParticipantsHint),
		selectedUsers.length > 0 && h('div', { className: styles.selectedList },
			selectedUsers.map((u) => h('button', {
				key: u.id,
				type: 'button',
				className: styles.selectedChip,
				onClick: () => toggleUser(u),
			},
			h(PakkiAvatar, { user: u, className: styles.chipAvatar, link: false }),
			h('span', { className: styles.chipName }, formatCanonicalMention(u)),
			h('i', { className: 'ti ti-x' }),
			)),
		),
		showRoomNameInput && h(PakkiInput, {
			value: roomName,
			label: pakkiI18n.ts.name,
			placeholder: pakkiI18n.ts._pakki.groupNameOptional,
			onChange: (v) => setRoomName(String(v)),
		}),
		h(PakkiInput, {
			value: query,
			autofocus: true,
			type: 'search',
			placeholder: pakkiI18n.ts.search,
			prefix: h('i', { className: 'ti ti-search' }),
			onChange: (v) => onQueryChange(String(v)),
		}),
		searching
			? h('div', { className: styles.modalState }, h(PakkiLoading, { mini: true }))
			: displayUsers.length > 0
				? h('div', { className: styles.modalUsers },
					displayUsers.map((user) => {
						const selected = selectedUsers.some((u) => u.id === user.id);
						return h('button', {
							key: user.id,
							type: 'button',
							className: cx('_button', styles.modalUser, selected && styles.modalUserSelected),
							onClick: () => toggleUser(user),
						},
						h(PakkiAvatar, { user, className: styles.modalUserAvatar, indicator: true, link: false }),
						h('div', { className: styles.modalUserBody },
							h('div', { className: styles.modalUserName }, h(PakkiUserName, { user })),
							h('div', { className: styles.modalUserAcct }, h(PakkiAcct, { user })),
						),
						selected && h('i', { className: 'ti ti-check' }),
						);
					}),
				)
				: query.trim() !== '' && h('div', { className: styles.modalState }, pakkiI18n.ts.noUsers),
	),
	);
}

function ChatHistoryRow({ item, onNavigate }: { item: PakkiChatHistoryEntry; onNavigate: (path: string) => void }) {
	const isUnread = !item.isMe && !item.isRead;
	const previewText = item.message.text ?? (item.message.file ? item.message.file.name : '');
	const avatarNode = item.message.toRoomId
		? h(PakkiAvatar, { user: item.message.fromUser, className: styles.historyAvatar, indicator: true })
		: item.groupPeers.length >= 2
			? h('div', { className: styles.groupAvatarGrid },
				item.groupPeers.slice(0, 4).map((peer) => h(PakkiAvatar, {
					key: peer.id,
					user: peer,
					className: styles.groupMiniAvatar,
					link: false,
				})),
			)
			: item.other && h(PakkiAvatar, { user: item.other, className: styles.historyAvatar, indicator: true });

	const unreadBadge = isUnread && h('span', {
		className: styles.historyUnreadBadge,
		'aria-label': pakkiI18n.ts._chat.newMessage,
	});
	const timeNode = h('span', { className: styles.historyHeaderTime }, h(PakkiTime, { time: item.message.createdAt }));
	const headerNode = item.message.toRoom
		? h('header', { className: styles.historyHeader },
			h('span', { className: styles.historyHeaderName }, h('i', { className: 'ti ti-users' }), ' ', item.message.toRoom.name),
			timeNode,
			unreadBadge,
		)
		: item.groupPeers.length >= 2
			? h('header', { className: styles.historyHeader },
				h('span', { className: styles.historyHeaderName }, h('i', { className: 'ti ti-users-group' }), ' ', item.groupTitle),
				timeNode,
				unreadBadge,
			)
			: item.other && h('header', { className: styles.historyHeader },
				h('span', { className: styles.historyHeaderName }, h(PakkiUserName, { user: item.other })),
				h('span', { className: styles.historyHeaderUsername }, h(PakkiAcct, { user: item.other })),
				timeNode,
				unreadBadge,
			);

	return h('a', {
		href: item.to,
		'data-pakki-chat-history-item': item.key,
		'data-unread': isUnread ? 'true' : 'false',
		className: cx('_panel', styles.historyItem, item.isMe && styles.historyItemMe, item.isRead && styles.historyItemRead),
		onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
			if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
			ev.preventDefault();
			onNavigate(item.to);
		},
	},
	avatarNode,
	h('div', { className: styles.historyBody },
		headerNode,
		h('div', { className: styles.historyBodyText },
			item.isMe && h('span', { className: styles.youSaid }, `${pakkiI18n.ts.you}:`),
			previewText,
		),
	),
	);
}

export function PakkiChatListPage({ initialTab = 'home', onNavigate: onNavigateProp }: PakkiChatListPageProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();

	const viewer = snapshot?.user ?? null;
	const viewerId = viewer?.id ?? null;
	const viewerName = viewer?.name ?? null;
	const viewerUsername = viewer?.username ?? '';
	const viewerAvatarUrl = viewer?.avatarUrl ?? '';
	const viewerEntity = useMemo(() => (
		viewerId != null
			? viewerToUserLite({
				id: viewerId,
				name: viewerName,
				username: viewerUsername,
				avatarUrl: viewerAvatarUrl,
			})
			: null
	), [viewerAvatarUrl, viewerId, viewerName, viewerUsername]);
	const chatAvailability = resolvePakkiChatAvailability(viewer);
	const canLocalChat = chatAvailability !== 'unavailable';
	const canCreateRoom = chatAvailability === 'available';
	const viewerEntityRef = useRef(viewerEntity);
	viewerEntityRef.current = viewerEntity;
	const readRequest = useRef<{ hasIncoming: boolean } | null>(null);
	const [markingRead, setMarkingRead] = useState(false);
	const [readError, setReadError] = useState<string | null>(null);

	const [initialChatSwr] = useState(() => readChatListPeerSwr(viewerId, canLocalChat));
	const [tab, setTab] = useState<PakkiChatListTab>(initialTab);
	const [invitations, setInvitations] = useState<Misskey.entities.ChatRoomInvitation[]>(() => initialChatSwr?.invitations ?? []);
	const [invitationsLoading, setInvitationsLoading] = useState(false);
	const [history, setHistory] = useState<PakkiChatHistoryEntry[]>(() => initialChatSwr?.history ?? []);
	const [historyLoading, setHistoryLoading] = useState(() => !initialChatSwr && Boolean(viewerId));
	const historyRef = useRef(history);
	historyRef.current = history;
	const invitationsRef = useRef(invitations);
	invitationsRef.current = invitations;
	const [joiningMemberships, setJoiningMemberships] = useState<Misskey.entities.ChatRoomMembership[]>([]);
	const [joiningLoading, setJoiningLoading] = useState(false);
	const [ownedRooms, setOwnedRooms] = useState<Misskey.entities.ChatRoom[]>([]);
	const [ownedLoading, setOwnedLoading] = useState(false);
	const [searchQuery, setSearchQuery] = useState('');
	const [searched, setSearched] = useState(false);
	const [searching, setSearching] = useState(false);
	const [searchResults, setSearchResults] = useState<PakkiUnifiedChatMessage[]>([]);
	const [createRoomOpen, setCreateRoomOpen] = useState(false);
	const [groupModalOpen, setGroupModalOpen] = useState(false);

	const signinPromptedRef = useRef(false);

	const navigate = useCallback((path: string) => {
		if (onNavigateProp) onNavigateProp(path);
		else bridge?.actions.navigate(path);
	}, [bridge, onNavigateProp]);

	useEffect(() => {
		if (!viewerId) {
			if (!signinPromptedRef.current) {
				signinPromptedRef.current = true;
				void bridge?.actions.openSignin();
			}
			return;
		}
		signinPromptedRef.current = false;
	}, [bridge, viewerId]);

	usePakkiPageMetadata({ title: pakkiI18n.ts.directMessage, icon: 'ti ti-messages' }, []);

	useEffect(() => {
		setMarkingRead(false);
		setReadError(null);
		const currentViewerEntity = viewerEntityRef.current;
		if (!viewerId || !currentViewerEntity) {
			setHistoryLoading(false);
			setInvitationsLoading(false);
			return undefined;
		}
		let cancelled = false;
		const cached = readChatListPeerSwr(viewerId, canLocalChat);
		if (cached) {
			setInvitations(cached.invitations);
			setHistory(cached.history);
			setHistoryLoading(false);
			setInvitationsLoading(false);
		} else {
			setHistoryLoading(true);
			setInvitationsLoading(canLocalChat);
		}
		void fetchChatListHomeData({ canLocalChat, me: currentViewerEntity }).then((res) => {
			if (cancelled) return;
			setInvitations(res.invitations);
			setHistory(res.history);
			writeChatListPeerSwr(viewerId, canLocalChat, res.history, res.invitations);
		}).catch(() => {
			if (cancelled || cached) return;
			setInvitations([]);
			setHistory([]);
		}).finally(() => {
			if (cancelled) return;
			setHistoryLoading(false);
			setInvitationsLoading(false);
		});
		return () => {
			cancelled = true;
			readRequest.current = null;
		};
	}, [canLocalChat, viewerId]);

	useEffect(() => {
		if (!viewerId || !canLocalChat) return undefined;
		let cancelled = false;
		if (tab === 'joiningRooms') {
			setJoiningLoading(true);
			void pakkiApi<Misskey.entities.ChatRoomMembership[]>('chat/rooms/joining', {})
				.then((res) => { if (!cancelled) setJoiningMemberships(Array.isArray(res) ? res : []); })
				.catch(() => { if (!cancelled) setJoiningMemberships([]); })
				.finally(() => { if (!cancelled) setJoiningLoading(false); });
		} else if (tab === 'ownedRooms') {
			setOwnedLoading(true);
			void pakkiApi<Misskey.entities.ChatRoom[]>('chat/rooms/owned', {})
				.then((res) => { if (!cancelled) setOwnedRooms(Array.isArray(res) ? res : []); })
				.catch(() => { if (!cancelled) setOwnedRooms([]); })
				.finally(() => { if (!cancelled) setOwnedLoading(false); });
		} else if (tab === 'invitations') {
			setInvitationsLoading(true);
			void pakkiApi<Misskey.entities.ChatRoomInvitation[]>('chat/rooms/invitations/inbox', {})
				.then((res) => { if (!cancelled) setInvitations(Array.isArray(res) ? res : []); })
				.catch(() => { if (!cancelled) setInvitations([]); })
				.finally(() => { if (!cancelled) setInvitationsLoading(false); });
		}
		return () => { cancelled = true; };
	}, [canLocalChat, tab, viewerId]);

	useEffect(() => {
		if (!viewerId || !viewerEntityRef.current || snapshot?.realtimeMode === false) return undefined;
		let conn: ReturnType<typeof connectPakkiChannel> | null = null;
		const incoming = () => {
			if (readRequest.current) readRequest.current.hasIncoming = true;
		};
		const upsertChatMessage = (raw: unknown) => {
			const currentViewerEntity = viewerEntityRef.current;
			if (!raw || typeof raw !== 'object' || !currentViewerEntity) return;
			const entry = toChatHistoryEntryFromStreamMessage(raw as Misskey.entities.ChatMessage, currentViewerEntity);
			if (!entry) return;
			if (!entry.isRead) incoming();
			setHistory((prev) => {
				const next = sortHistoryEntries([entry, ...prev.filter((item) => item.key !== entry.key)]);
				writeChatListPeerSwr(viewerId, canLocalChat, next, invitationsRef.current);
				return next;
			});
		};
		const onInvitationReceived = (raw: unknown) => {
			if (!raw || typeof raw !== 'object') return;
			const inv = raw as Misskey.entities.ChatRoomInvitation;
			incoming();
			setInvitations((prev) => {
				const next = prev.some((x) => x.id === inv.id) ? prev : [inv, ...prev];
				writeChatListPeerSwr(viewerId, canLocalChat, historyRef.current, next);
				return next;
			});
		};
		const seenDirectNoteIds = new Set<string>();
		const onDirectNote = (raw: unknown) => {
			const currentViewerEntity = viewerEntityRef.current;
			if (!raw || typeof raw !== 'object' || !currentViewerEntity) return;
			const note = raw as Misskey.entities.Note;
			if (!note.id || seenDirectNoteIds.has(note.id)) return;
			const otherIds = getDirectMessageOtherIds(note, currentViewerEntity.id);
			if (otherIds.length === 0) return;
			seenDirectNoteIds.add(note.id);
			if (seenDirectNoteIds.size > 64) {
				const oldest = seenDirectNoteIds.values().next().value;
				if (oldest != null) seenDirectNoteIds.delete(oldest);
			}
			if (note.userId !== currentViewerEntity.id) {
				incoming();
				markFederatedDmUnread(currentViewerEntity.id, getReadStateKeyForOtherIds(otherIds), note.createdAt);
			}
			void resolveDirectNotePeers([note], currentViewerEntity.id).then((peerMap) => {
				if (viewerEntityRef.current?.id !== currentViewerEntity.id) return;
				const built = buildUnifiedHistory([], [], [note], currentViewerEntity, peerMap);
				if (built.length === 0) return;
				const nextEntry = built[0]!;
				setHistory((prev) => {
					const next = sortHistoryEntries([nextEntry, ...prev.filter((item) => item.key !== nextEntry.key)]);
					writeChatListPeerSwr(viewerId, canLocalChat, next, invitationsRef.current);
					return next;
				});
			});
		};
		const markNativeEntriesRead = () => {
			if (readRequest.current) return;
			setHistory((prev) => prev.map((entry) => (entry.isRead || entry.message.transport === 'federated' ? entry : { ...entry, isRead: true })));
		};
		const markFederatedEntriesRead = () => {
			if (readRequest.current) return;
			const shouldClearAll = handleReadAllDirectMessagesEvent(viewerId);
			setHistory((prev) => prev.map((entry) => {
				if (entry.isRead || entry.message.transport !== 'federated') return entry;
				if (shouldClearAll) return { ...entry, isRead: true };
				const readKey = entry.key.replace(/^user:/, '');
				return isFederatedDmRead(viewerId, readKey, entry.message.createdAt) ? { ...entry, isRead: true } : entry;
			}));
		};
		const onMeUpdated = (raw: unknown) => {
			if (!raw || typeof raw !== 'object') return;
			const updated = raw as { hasUnreadChatMessages?: boolean; hasUnreadDirectMessages?: boolean };
			if (updated.hasUnreadChatMessages === true || updated.hasUnreadDirectMessages === true) incoming();
			if (updated.hasUnreadChatMessages === false) markNativeEntriesRead();
		};
		try {
			conn = connectPakkiChannel('main');
			conn.on('newChatMessage', upsertChatMessage);
			conn.on('unreadChatMessages', incoming);
			conn.on('chatRoomInvitationReceived', onInvitationReceived);
			conn.on('mention', onDirectNote);
			conn.on('reply', onDirectNote);
			conn.on('renote', onDirectNote);
			conn.on('readAllChatMessages', markNativeEntriesRead);
			conn.on('readAllDirectMessages', markFederatedEntriesRead);
			conn.on('meUpdated', onMeUpdated);
		} catch {
		}
		return () => {
			conn?.off('newChatMessage', upsertChatMessage);
			conn?.off('unreadChatMessages', incoming);
			conn?.off('chatRoomInvitationReceived', onInvitationReceived);
			conn?.off('mention', onDirectNote);
			conn?.off('reply', onDirectNote);
			conn?.off('renote', onDirectNote);
			conn?.off('readAllChatMessages', markNativeEntriesRead);
			conn?.off('readAllDirectMessages', markFederatedEntriesRead);
			conn?.off('meUpdated', onMeUpdated);
			conn?.dispose();
		};
	}, [canLocalChat, snapshot?.realtimeMode, viewerId]);

	const acceptInvitation = useCallback(async (invitation: Misskey.entities.ChatRoomInvitation) => {
		await pakkiApi('chat/rooms/join', { roomId: invitation.roomId });
		setInvitations((prev) => {
			const next = prev.filter((x) => x.id !== invitation.id);
			writeChatListPeerSwr(viewerId, canLocalChat, historyRef.current, next);
			return next;
		});
		void bridge?.actions.refreshCurrentAccount?.();
		navigate(`/chat/room/${invitation.roomId}`);
	}, [bridge, canLocalChat, navigate, viewerId]);

	const ignoreInvitation = useCallback(async (invitation: Misskey.entities.ChatRoomInvitation) => {
		await pakkiApi('chat/rooms/invitations/ignore', { roomId: invitation.roomId });
		setInvitations((prev) => {
			const next = prev.filter((x) => x.id !== invitation.id);
			writeChatListPeerSwr(viewerId, canLocalChat, historyRef.current, next);
			return next;
		});
		void bridge?.actions.refreshCurrentAccount?.();
	}, [bridge, canLocalChat, viewerId]);

	const startDirectMessage = useCallback(async () => {
		if (!viewer) return;
		const localOnly = snapshot?.federation === 'none';
		const picked = await resolvePickedChatUser(bridge, { includeSelf: false, localOnly });
		if (!picked || picked.id === viewer.id) return;
		navigate(makeDirectConversationPath([picked.id]));
	}, [bridge, navigate, snapshot?.federation, viewer]);

	const markAllRead = async () => {
		if (!viewerId || historyLoading || readRequest.current) return;
		const clickedAt = Date.now();
		const request = { hasIncoming: false };
		const readAllTracker = beginFederatedDmReadAll(viewerId, clickedAt);
		readRequest.current = request;
		setReadError(null);
		setMarkingRead(true);
		const unread = new Set(history.filter(entry => !entry.isRead && !entry.isMe));
		try {
			await pakkiApi('chat/read-all', { includeDirectMessages: true });
			if (readRequest.current !== request || bridge?.getSnapshot().user?.id !== viewerId) return;
			const { hasIncoming: trackerIncoming } = readAllTracker.finish(true);
			for (const entry of unread) {
				if (entry.message.transport === 'federated') {
					markFederatedDmRead(viewerId, entry.key.replace(/^user:/, ''), entry.message.createdAt, { maxUnreadAt: clickedAt });
				}
			}
			// Live messages replace their history entry, even when the conversation key is unchanged.
			setHistory((prev) => {
				const next = prev.map((entry) => unread.has(entry) ? { ...entry, isRead: true } : entry);
				writeChatListPeerSwr(viewerId, canLocalChat, next, invitationsRef.current);
				return next;
			});
			if (!request.hasIncoming && !trackerIncoming) {
				bridge.actions.markChatMessagesReadLocally?.('all');
			}
			pakkiToast(pakkiI18n.ts.done);
		} catch (err) {
			if (readRequest.current === request) setReadError(toChatErrorMessage(err, pakkiI18n.ts.somethingHappened));
		} finally {
			readAllTracker.finish(false);
			if (readRequest.current === request) {
				readRequest.current = null;
				setMarkingRead(false);
			}
		}
	};

	const runSearch = useCallback(async () => {
		if (!viewerEntity || !searchQuery.trim()) return;
		setSearching(true);
		try {
			const merged = await searchUnifiedChatMessages({ query: searchQuery, me: viewerEntity, canLocalChat });
			setSearchResults(merged);
			setSearched(true);
		} finally {
			setSearching(false);
		}
	}, [canLocalChat, searchQuery, viewerEntity]);

	const headerTabs = useMemo<PakkiTab<PakkiChatListTab>[]>(() => {
		const base: PakkiTab<PakkiChatListTab>[] = [{ key: 'home', title: pakkiI18n.ts._chat.home, icon: 'ti ti-home' }];
		if (canLocalChat) {
			base.push(
				{
					key: 'invitations',
					title: invitations.length > 0 ? `${pakkiI18n.ts._chat.invitations} (${invitations.length})` : pakkiI18n.ts._chat.invitations,
					icon: 'ti ti-ticket',
				},
				{ key: 'joiningRooms', title: pakkiI18n.ts._chat.joiningRooms, icon: 'ti ti-users-group' },
				{ key: 'ownedRooms', title: pakkiI18n.ts._chat.yourRooms, icon: 'ti ti-settings' },
			);
		}
		return base;
	}, [canLocalChat, invitations.length]);

	if (!viewer || !viewerEntity) {
		return h('div', { className: '_pageContainer' },
			h(PakkiPageWithHeader, { metadata: { title: pakkiI18n.ts.directMessage, icon: 'ti ti-messages' } },
				h('div', { className: cx('_spacer', styles.spacer) },
					h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.signinRequired },
						h(PakkiButton, {
							primary: true,
							rounded: true,
							dataTestId: 'chat-signin-btn',
							onClick: () => { void bridge?.actions.openSignin(); },
						}, pakkiI18n.ts.login),
					),
				),
			),
		);
	}

	const hasUnreadInList = history.some((item) => !item.isMe && !item.isRead) || Boolean(viewer.hasUnreadChatMessages || viewer.hasUnreadDirectMessages);

	return h('div', { className: '_pageContainer' },
		h(PakkiPageWithHeader, {
			metadata: { title: pakkiI18n.ts.directMessage, icon: 'ti ti-messages' },
			tabs: headerTabs,
			tab,
			swipable: true,
			onTabChange: (next) => setTab(next as PakkiChatListTab),
		},
		h('div', { className: cx('_spacer', styles.spacer) },
			tab === 'home' && h('div', { className: '_gaps' },
				h('div', { className: styles.startActions },
					h(PakkiButton, {
						primary: true, gradate: true, rounded: true, dataTestId: 'chat-start-dm-btn',
						onClick: () => { void startDirectMessage(); },
					}, h('i', { className: 'ti ti-plus' }), ' ', pakkiI18n.ts.startChat),
					h(PakkiButton, {
						rounded: true, dataTestId: 'chat-start-group-btn',
						onClick: () => setGroupModalOpen(true),
					}, h('i', { className: 'ti ti-users-group' }), ' ', pakkiI18n.ts._pakki.startConversation),
					canCreateRoom && h(PakkiButton, {
						rounded: true, dataTestId: 'chat-create-room-btn',
						onClick: () => setCreateRoomOpen(true),
					}, h('i', { className: 'ti ti-messages' }), ' ', pakkiI18n.ts.createNew),
					hasUnreadInList && h(PakkiButton, {
						rounded: true, disabled: historyLoading, wait: markingRead, dataTestId: 'chat-mark-all-read-btn',
						onClick: () => { void markAllRead(); },
					}, h('i', { className: 'ti ti-checks' }), ' ', pakkiI18n.ts.markAllAsRead),
				),
				readError && hasUnreadInList && h(PakkiInfo, { warn: true },
					h('span', { role: 'alert' }, pakkiI18n.ts.markAllAsRead, ' · ', readError),
				),
				chatAvailability !== 'available' && h(PakkiInfo, { warn: true },
					chatAvailability === 'readonly'
						? pakkiI18n.ts._chat.chatIsReadOnlyForThisAccountOrServer
						: pakkiI18n.ts._chat.chatNotAvailableForThisAccountOrServer,
				),
				invitations.length > 0 && h('div', { className: styles.invitationsCard },
					h('div', { className: styles.invitationsHeader },
						h('i', { className: 'ti ti-mail-opened' }),
						h('span', null, `${pakkiI18n.ts._pakki.pendingInvitations} (${invitations.length})`),
					),
					h('div', { className: '_gaps_s' },
						invitations.map((inv) => h('div', { key: inv.id, className: styles.invitationRow },
							h(PakkiAvatar, { user: inv.room.owner, className: styles.invitationAvatar, link: false }),
							h('div', { className: styles.invitationInfo },
								h('div', { className: styles.invitationRoom }, inv.room.name),
								h('div', { className: styles.invitationOwner }, h(PakkiUserName, { user: inv.room.owner })),
							),
							h('div', { className: styles.invitationActions },
								h(PakkiButton, { small: true, primary: true, onClick: () => { void acceptInvitation(inv); } }, pakkiI18n.ts._chat.join),
								h(PakkiButton, { small: true, onClick: () => { void ignoreInvitation(inv); } }, pakkiI18n.ts._chat.ignore),
							),
						)),
					),
				),
				h('div', { className: styles.searchForm },
					h(PakkiInput, {
						value: searchQuery, type: 'search', placeholder: pakkiI18n.ts._chat.searchMessages,
						prefix: h('i', { className: 'ti ti-search' }),
						onChange: (val) => setSearchQuery(String(val)),
						onEnter: () => { void runSearch(); },
					}),
					searchQuery.length > 0 && h(PakkiButton, {
						primary: true, rounded: true, wait: searching, dataTestId: 'chat-home-search-btn',
						onClick: () => { void runSearch(); },
					}, pakkiI18n.ts.search),
				),
				searched && h(PakkiFolder, { defaultOpen: true, label: pakkiI18n.ts.searchResult },
					searchResults.length > 0
						? h('div', { className: '_gaps_s' },
							searchResults.map((msg) => h('div', { key: msg.id, className: styles.searchResultItem },
								h(PakkiChatMessageItem, { message: msg, isSearchResult: true, onNavigate: navigate }),
							)),
						)
						: h(PakkiResult, { type: 'notFound' }),
				),
				h(PakkiFolder, { defaultOpen: true, label: pakkiI18n.ts._chat.history },
					historyLoading
						? h(PakkiLoading)
						: history.length === 0
							? h(PakkiResult, { type: 'empty', emptyIcon: 'messages', text: pakkiI18n.ts._chat.noHistory })
							: h('div', { className: styles.historyList },
								history.map((item) => h(ChatHistoryRow, { key: item.key, item, onNavigate: navigate })),
							),
				),
			),
			tab === 'invitations' && h('div', { className: '_gaps' },
				invitationsLoading
					? h(PakkiLoading)
					: invitations.length === 0
						? h(PakkiResult, { type: 'empty', emptyIcon: 'messages', text: pakkiI18n.ts._chat.noInvitations })
						: h('div', { className: '_gaps_s' },
							invitations.map((inv) => h(PakkiFolder, {
								key: inv.id,
								defaultOpen: true,
								icon: h('i', { className: 'ti ti-users-group' }),
								label: inv.room.name,
								suffix: h(PakkiTime, { time: inv.createdAt }),
								footer: h('div', { className: '_buttons' },
									h(PakkiButton, { primary: true, onClick: () => { void acceptInvitation(inv); } }, h('i', { className: 'ti ti-plus' }), ' ', pakkiI18n.ts._chat.join),
									h(PakkiButton, { danger: true, onClick: () => { void ignoreInvitation(inv); } }, h('i', { className: 'ti ti-x' }), ' ', pakkiI18n.ts._chat.ignore),
								),
							},
							h('div', { className: styles.invitationBody },
								h(PakkiAvatar, { user: inv.room.owner, className: styles.invitationBodyAvatar, link: true, onNavigate: navigate }),
								h('div', { className: '_gaps_s', style: { flex: 1 } },
									h(PakkiUserName, { user: inv.room.owner }),
									h('hr'),
									h('div', null, inv.room.description === '' ? pakkiI18n.ts.noDescription : inv.room.description),
								),
							),
							)),
						),
			),
			tab === 'joiningRooms' && h('div', { className: '_gaps' },
				joiningLoading
					? h(PakkiLoading)
					: joiningMemberships.length === 0
						? h(PakkiResult, { type: 'empty', emptyIcon: 'messages', text: pakkiI18n.ts._chat.noRooms })
						: h('div', { className: '_gaps_s' },
							joiningMemberships
								.filter((m): m is Misskey.entities.ChatRoomMembership & { room: Misskey.entities.ChatRoom } => m.room != null)
								.map((m) => h(ChatRoomCard, { key: m.id, room: m.room, onNavigate: navigate })),
						),
			),
			tab === 'ownedRooms' && h('div', { className: '_gaps' },
				canCreateRoom && h('div', { className: styles.startActions },
					h(PakkiButton, {
						primary: true, rounded: true, dataTestId: 'chat-owned-create-room-btn',
						onClick: () => setCreateRoomOpen(true),
					}, h('i', { className: 'ti ti-plus' }), ' ', pakkiI18n.ts.createNew),
				),
				ownedLoading
					? h(PakkiLoading)
					: ownedRooms.length === 0
						? h(PakkiResult, { type: 'empty', emptyIcon: 'messages', text: pakkiI18n.ts._chat.noRooms })
						: h('div', { className: '_gaps_s' },
							ownedRooms.map((rm) => h(ChatRoomCard, { key: rm.id, room: rm, onNavigate: navigate })),
						),
			),
		),
		),
		createRoomOpen && h(CreateRoomModal, {
			onCreated: (created) => { setCreateRoomOpen(false); navigate(`/chat/room/${created.id}`); },
			onClose: () => setCreateRoomOpen(false),
		}),
		groupModalOpen && h(GroupDirectStartModal, {
			meId: viewerEntity.id,
			canLocalRoom: canCreateRoom,
			canFederated: snapshot?.federation !== 'none',
			onNavigate: navigate,
			onClose: () => setGroupModalOpen(false),
		}),
	);
}
