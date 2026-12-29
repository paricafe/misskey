/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createSubmissionIdempotencyTracker } from '@@/js/network.js';
import { acquirePakkiPopover } from '../../overlays/overlay-stack.js';
import { PakkiAutocompleteController } from '../../composer/autocomplete-controller.js';
import { pakkiApi, pakkiUploadFile, subscribePakkiNote } from '../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { chooseDriveFile, chooseFileFromUrl } from '../../drive/drive-launchers.js';
import {
	checkPakkiDragDataType,
	getPakkiDragData,
	isFileDragEvent,
	resolveDropEffectForDrag,
} from '../../drive/PakkiDriveProvider.js';
import { PakkiEmojiPicker } from '../../emoji/PakkiEmojiPicker.js';
import { warmPakkiEmojiSearchIntent } from '../../emoji/pakki-emoji-warmup.js';
import { PakkiUserName } from '../../note/PakkiUserName.js';
import { pakkiAlert, pakkiConfirm, pakkiPopupMenu, pakkiToast } from '../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiInfo } from '../../ui/PakkiInfo.js';
import { PakkiInput } from '../../ui/PakkiInput.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiSwitch } from '../../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../../ui/PakkiTextarea.js';
import { PakkiVirtualList } from '../../ui/PakkiVirtualList.js';
import { getPakkiScrollContainer } from '../../ui/shared-gesture-state.js';
import { PakkiDateSeparator } from '../shared/PakkiDateSeparator.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { PakkiUserCardMini } from '../shared/PakkiUserCard.js';
import { usePakkiPageMetadata, userPage } from '../shared/route-url.js';
import { computeDateSeparatorPair } from '../shared/use-pakki-paginator.js';
import { PakkiChatMessageItem } from './PakkiChatMessageItem.js';
import {
	applyChatReactionUpdate, attachedFileToDriveFile, deleteChatDraft, fetchOlderChatMessagesPage,
	formatPastedChatFilename, getDirectMessageTransport, isUnknownChatReactionPeerId, loadChatRoomConversation, mergeChatMessagesAscending,
	parseDirectParticipantsParam, parsePakkiChatRoute, reconcileFederatedChatMessageDiff, resolvePakkiChatAvailability,
	resolvePickedChatUser, searchUnifiedChatMessages, sendChatRoomMessage, serializeDirectParticipantsParam,
	subscribeChatRoomRealtime, toChatErrorMessage, toChatFetchErrorType, viewerToUserLite,
} from './pakki-chat-types.js';
import { useChatDraft } from './use-chat-draft.js';
import styles from './pakki-chat.module.scss';
import type { SubmissionIdempotencyTracker } from '@@/js/network.js';
import type { PakkiChatMessageItemProps } from './PakkiChatMessageItem.js';
import type { PakkiChatRoomTab, PakkiUnifiedChatMessage } from './pakki-chat-types.js';
import type { PakkiPageHeaderAction, PakkiPageMetadata } from '../../ui/PakkiPageHeader.js';
import type { PakkiTab } from '../../ui/PakkiTabs.js';
import type { PakkiMenuItemInput } from '../../overlays/pakki-menu-types.js';
import type * as Misskey from 'misskey-js';
import type { ChangeEvent as ReactChangeEvent, ClipboardEvent as ReactClipboardEvent, DragEvent as ReactDragEvent, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, ReactNode } from 'react';

export type PakkiChatRoomPageProps = {
	userId?: string;
	participants?: string;
	roomId?: string;
	messageId?: string;
	onNavigate?: (path: string) => void;
};

const INITIAL_LIMIT = 20;
const MORE_LIMIT = 30;
const SCROLL_HEAD_THRESHOLD = 200;
const MAX_CAPTURED_CHAT_NOTES = 40;

const ChatMessageRow = memo(({ previousCreatedAt, ...props }: PakkiChatMessageItemProps & { previousCreatedAt?: string }) => {
	const sep = computeDateSeparatorPair(previousCreatedAt, props.message.createdAt);
	return h('div', { className: styles.messageWrap },
		sep && h(PakkiDateSeparator, { prevText: sep.prevText, nextText: sep.nextText }),
		h(PakkiChatMessageItem, props),
	);
});

const ChatMessageRows = memo(({
	messages, highlightedMessageId, onVisibleRangeChange, ...events
}: Pick<PakkiChatMessageItemProps, 'onDeleted' | 'onReacted' | 'onUnreacted' | 'onNavigate'> & {
	messages: PakkiUnifiedChatMessage[];
	highlightedMessageId: string | null;
	onVisibleRangeChange?: (start: number, end: number) => void;
}) => {
	return h(PakkiVirtualList<PakkiUnifiedChatMessage>, {
		items: messages,
		reversed: true,
		estimatedHeight: 96,
		gap: 16,
		pinnedItemId: highlightedMessageId,
		onVisibleRangeChange,
		renderItem: (message, i) => h(ChatMessageRow, {
			previousCreatedAt: messages[i - 1]?.createdAt,
			message,
			highlighted: highlightedMessageId === message.id,
			...events,
		}),
	});
});

function ChatSearchTab(props: {
	me: Misskey.entities.UserLite; canLocalChat: boolean; userId?: string; roomId?: string;
	isFederated: boolean; peer: Misskey.entities.UserDetailed | null; participantIds?: string[];
	peersMap: ReadonlyMap<string, Misskey.entities.UserLite>; onNavigate: (path: string) => void;
}) {
	const [query, setQuery] = useState('');
	const [searched, setSearched] = useState(false);
	const [searching, setSearching] = useState(false);
	const [results, setResults] = useState<PakkiUnifiedChatMessage[]>([]);

	const runSearch = async () => {
		if (!query.trim()) return;
		setSearching(true);
		try {
			setResults(await searchUnifiedChatMessages({ ...props, query }));
			setSearched(true);
		} finally {
			setSearching(false);
		}
	};

	return h('div', { className: '_gaps' },
		h(PakkiInput, {
			value: query, type: 'search', placeholder: pakkiI18n.ts._chat.searchMessages,
			prefix: h('i', { className: 'ti ti-search' }),
			onChange: (val) => setQuery(String(val)), onEnter: () => { void runSearch(); },
		}),
		h(PakkiButton, { primary: true, rounded: true, wait: searching, dataTestId: 'chat-room-search-btn', onClick: () => { void runSearch(); } }, pakkiI18n.ts.search),
		searched && (results.length > 0
			? h('div', { className: '_gaps_s' }, results.map((m) => h('div', { key: m.id, className: styles.searchResultItem }, h(PakkiChatMessageItem, { message: m, isSearchResult: true, onNavigate: props.onNavigate }))))
			: h(PakkiResult, { type: 'notFound' })),
	);
}

function ChatRoomMembersTab({ room, meId, onInviteUser, onNavigate }: {
	room: Misskey.entities.ChatRoom; meId: string; onInviteUser: () => Promise<boolean>; onNavigate: (path: string) => void;
}) {
	const isOwner = room.ownerId === meId;
	const [memberships, setMemberships] = useState<Misskey.entities.ChatRoomMembership[]>([]);
	const [invitations, setInvitations] = useState<Misskey.entities.ChatRoomInvitation[]>([]);

	const loadMembers = useCallback(async () => {
		const mems = await pakkiApi<Misskey.entities.ChatRoomMembership[]>('chat/rooms/members', { roomId: room.id, limit: 50 }).catch(() => []);
		setMemberships(Array.isArray(mems) ? mems : []);
		if (isOwner) {
			const outbox = await pakkiApi<Misskey.entities.ChatRoomInvitation[]>('chat/rooms/invitations/outbox', { roomId: room.id, limit: 50 }).catch(() => []);
			setInvitations(Array.isArray(outbox) ? outbox : []);
		}
	}, [isOwner, room.id]);

	useEffect(() => { void loadMembers(); }, [loadMembers]);

	return h('div', { className: '_gaps' },
		isOwner && h('div', { className: styles.startActions },
			h(PakkiButton, {
				primary: true, rounded: true, dataTestId: 'chat-invite-user-btn',
				onClick: () => { void onInviteUser().then((ok) => { if (ok) void loadMembers(); }); },
			}, h('i', { className: 'ti ti-plus' }), ' ', pakkiI18n.ts._chat.inviteUser),
		),
		h('div', { className: styles.memberRow }, h(PakkiUserCardMini, { user: room.owner, link: true, className: styles.memberBody, onNavigate })),
		memberships.length > 0 && h('hr'),
		memberships
			.filter((m): m is Misskey.entities.ChatRoomMembership & { user: Misskey.entities.UserLite } => m.user != null)
			.map((m) => h('div', { key: m.id, className: styles.memberRow }, h(PakkiUserCardMini, { user: m.user, link: true, className: styles.memberBody, onNavigate }))),
		isOwner && h('div', { className: '_gaps_s' },
			h('hr'),
			h('div', null, pakkiI18n.ts._chat.sentInvitations),
			invitations.map((inv) => h('div', { key: inv.id, className: styles.memberRow }, h(PakkiUserCardMini, { user: inv.user, link: true, className: styles.memberBody, onNavigate }))),
		),
	);
}

function ChatRoomInfoTab({ room, isOwner, canDelete, onRoomUpdated, onNavigate }: {
	room: Misskey.entities.ChatRoom; isOwner: boolean; canDelete: boolean;
	onRoomUpdated: (next: Misskey.entities.ChatRoom) => void; onNavigate: (path: string) => void;
}) {
	const [name, setName] = useState(room.name);
	const [description, setDescription] = useState(room.description);
	const [isMuted, setIsMuted] = useState(Boolean(room.isMuted));
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		setName(room.name);
		setDescription(room.description);
		setIsMuted(Boolean(room.isMuted));
	}, [room.description, room.id, room.isMuted, room.name]);

	const save = async () => {
		if (!isOwner || saving) return;
		setSaving(true);
		try {
			const updated = await pakkiApi<Misskey.entities.ChatRoom>('chat/rooms/update', { roomId: room.id, name, description });
			onRoomUpdated(updated ?? { ...room, name, description });
			pakkiToast(pakkiI18n.ts.done);
		} catch (err: unknown) {
			void pakkiAlert({ type: 'error', text: toChatErrorMessage(err, pakkiI18n.ts.somethingHappened) });
		} finally {
			setSaving(false);
		}
	};

	const deleteRoom = async () => {
		const { canceled } = await pakkiConfirm({ type: 'warning', text: pakkiI18n.tsx.deleteAreYouSure({ x: name }) });
		if (!canceled) { await pakkiApi('chat/rooms/delete', { roomId: room.id }); onNavigate('/chat'); }
	};

	const toggleMute = async (next: boolean) => {
		setIsMuted(next);
		await pakkiApi('chat/rooms/mute', { roomId: room.id, mute: next });
		onRoomUpdated({ ...room, isMuted: next });
	};

	return h('div', { className: '_gaps' },
		h(PakkiInput, { value: name, disabled: !isOwner, label: pakkiI18n.ts.name, onChange: (val) => setName(String(val)) }),
		h(PakkiTextarea, { value: description, disabled: !isOwner, label: pakkiI18n.ts.description, onChange: (val) => setDescription(val) }),
		isOwner && h(PakkiButton, { primary: true, wait: saving, dataTestId: 'chat-room-save-btn', onClick: () => { void save(); } }, pakkiI18n.ts.save),
		h('hr'),
		canDelete && h(PakkiButton, { danger: true, dataTestId: 'chat-room-delete-btn', onClick: () => { void deleteRoom(); } }, pakkiI18n.ts._chat.deleteRoom),
		!isOwner && h(PakkiSwitch, { checked: isMuted, label: pakkiI18n.ts._chat.muteThisRoom, onChange: (next) => { void toggleMute(next); } }),
	);
}

function renderUserChatScopeHint(chatScope: Misskey.entities.UserDetailed['chatScope'] | undefined) {
	if (chatScope === 'followers') return h('div', null, pakkiI18n.ts._chat.thisUserAllowsChatOnlyFromFollowers);
	if (chatScope === 'following') return h('div', null, pakkiI18n.ts._chat.thisUserAllowsChatOnlyFromFollowing);
	if (chatScope === 'mutual') return h('div', null, pakkiI18n.ts._chat.thisUserAllowsChatOnlyFromMutualFollowing);
	if (chatScope === 'none') return h('div', null, pakkiI18n.ts._chat.thisUserNotAllowedChatAnyone);
	return null;
}

function renderRoomGuardShell(child: ReactNode) {
	return h('div', { className: '_pageContainer' },
		h(PakkiPageWithHeader, { metadata: { title: pakkiI18n.ts.directMessage, icon: 'ti ti-messages' } },
			h('div', { className: cx('_spacer', styles.spacer) }, child),
		),
	);
}

export function PakkiChatRoomPage({
	userId: userIdProp, participants: participantsProp, roomId: roomIdProp, messageId: messageIdProp, onNavigate: onNavigateProp,
}: PakkiChatRoomPageProps) {
	const snapshot = useOptionalPakkiSnapshot();
	const parsedRoute = useMemo(() => (userIdProp || participantsProp || roomIdProp || messageIdProp ? null : parsePakkiChatRoute(snapshot?.fullPath ?? '')), [messageIdProp, participantsProp, roomIdProp, snapshot?.fullPath, userIdProp]);

	const rawUserId = userIdProp ?? (parsedRoute?.kind === 'room' && parsedRoute.mode === 'user' ? parsedRoute.userId : undefined);
	const rawParticipants = participantsProp ?? (parsedRoute?.kind === 'room' && parsedRoute.mode === 'direct' ? parsedRoute.participants : undefined);
	const rawRoomId = roomIdProp ?? (parsedRoute?.kind === 'room' && parsedRoute.mode === 'room' ? parsedRoute.roomId : undefined);
	const rawMessageId = messageIdProp ?? (parsedRoute?.kind === 'room' && parsedRoute.mode === 'messages' ? parsedRoute.messageId : undefined);

	return h(ChatRoom, {
		key: JSON.stringify([snapshot?.user?.id, rawUserId, rawParticipants, rawRoomId, rawMessageId]),
		snapshot, userId: rawUserId, participants: rawParticipants, roomId: rawRoomId, messageId: rawMessageId, onNavigate: onNavigateProp,
	});
}

function ChatRoom({
	snapshot, userId: rawUserId, participants: rawParticipants, roomId: rawRoomId, messageId: rawMessageId, onNavigate: onNavigateProp,
}: PakkiChatRoomPageProps & { snapshot: ReturnType<typeof useOptionalPakkiSnapshot> }) {
	const bridge = useOptionalPakkiBridge();
	const viewer = snapshot?.user ?? null;
	const viewerId = viewer?.id ?? null;
	const viewerName = viewer?.name ?? null;
	const viewerUsername = viewer?.username ?? '';
	const viewerAvatarUrl = viewer?.avatarUrl ?? '';
	const viewerHasUnreadChatMessages = Boolean(viewer?.hasUnreadChatMessages || viewer?.hasUnreadDirectMessages);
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
	const parsedParticipantIds = useMemo(() => (viewerId ? parseDirectParticipantsParam(rawParticipants, viewerId) : []), [rawParticipants, viewerId]);
	const resolvedSingleUserId = rawUserId ?? (parsedParticipantIds.length === 1 ? parsedParticipantIds[0] : undefined);

	const [tab, setTab] = useState<PakkiChatRoomTab>('chat');
	const [initializing, setInitializing] = useState(true);
	const [initialized, setInitialized] = useState(false);
	const [fetchError, setFetchError] = useState<'notFound' | 'error' | null>(null);
	const [moreFetching, setMoreFetching] = useState(false);
	const [messages, setMessages] = useState<PakkiUnifiedChatMessage[]>([]);
	const [canFetchMore, setCanFetchMore] = useState(false);
	const [user, setUser] = useState<Misskey.entities.UserDetailed | null>(null);
	const [directPeers, setDirectPeers] = useState<Misskey.entities.UserLite[]>([]);
	const [room, setRoom] = useState<Misskey.entities.ChatRoom | null>(null);
	const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
	const [visibleRange, setVisibleRange] = useState<{ start: number; end: number } | null>(null);
	const handleVisibleRangeChange = useCallback((start: number, end: number) => {
		setVisibleRange((prev) => (prev && prev.start === start && prev.end === end ? prev : { start, end }));
	}, []);
	const [showIndicator, setShowIndicator] = useState(false);
	const { draftKey, text, file, setText, setFile, restoreDraft, clearSentDraft } = useChatDraft(viewerId);
	const [sending, setSending] = useState(false);
	const [emojiPopoverOpen, setEmojiPopoverOpen] = useState(false);

	const signinPromptedRef = useRef(false);
	const reqGenRef = useRef(0);
	const submissionIdempotencyRef = useRef<SubmissionIdempotencyTracker | null>(null);
	submissionIdempotencyRef.current ??= createSubmissionIdempotencyTracker();
	useEffect(() => {
		submissionIdempotencyRef.current?.reset();
	}, [draftKey, file?.id, text, viewerId]);
	const timelineElRef = useRef<HTMLDivElement | null>(null);
	const textareaElRef = useRef<HTMLTextAreaElement | null>(null);
	const fileInputElRef = useRef<HTMLInputElement | null>(null);
	const emojiWrapRef = useRef<HTMLDivElement | null>(null);
	const noteUnsubMapRef = useRef(new Map<string, () => void>());
	const unsubscribedFederatedIdsRef = useRef(new Set<string>());
	const revalidatingFederatedIdsRef = useRef(new Set<string>());
	const federatedReactionMutationSeqRef = useRef(new Map<string, number>());
	const messagesRef = useRef(messages);
	messagesRef.current = messages;
	const canFetchMoreRef = useRef(canFetchMore);
	canFetchMoreRef.current = canFetchMore;
	const canFetchMoreChatRef = useRef(false);
	const canFetchMoreDirectRef = useRef(false);
	const chatCursorIdRef = useRef<string | null>(null);
	const directCursorIdRef = useRef<string | null>(null);
	const olderRequestRef = useRef<AbortController | null>(null);

	const isFederated = user != null && getDirectMessageTransport(user) === 'federated';
	const directPeerIds = useMemo(() => directPeers.map((u) => u.id).sort(), [directPeers]);
	const isDirectGroup = directPeers.length >= 2;
	const hasFederatedParticipant = Boolean(user && user.host != null) || directPeers.some((u) => u.host != null);
	const directPeersMap = useMemo(() => {
		const map = new Map<string, Misskey.entities.UserLite>();
		if (user) map.set(user.id, user);
		for (const peer of directPeers) map.set(peer.id, peer);
		return map;
	}, [directPeers, user]);

	const latestDirectNoteId = useMemo(() => {
		for (let i = messages.length - 1; i >= 0; i--) if (messages[i]!.transport === 'federated') return messages[i]!.id;
		return null;
	}, [messages]);

	const directPeersMapRef = useRef(directPeersMap);
	directPeersMapRef.current = directPeersMap;
	const userRef = useRef(user);
	userRef.current = user;
	const viewerEntityRef = useRef(viewerEntity);
	viewerEntityRef.current = viewerEntity;
	const viewerHasUnreadChatMessagesRef = useRef(viewerHasUnreadChatMessages);
	viewerHasUnreadChatMessagesRef.current = viewerHasUnreadChatMessages;

	const navigate = useCallback((path: string) => {
		if (onNavigateProp) onNavigateProp(path);
		else bridge?.actions.navigate(path);
	}, [bridge, onNavigateProp]);

	useEffect(() => {
		if (!viewerId) {
			if (!signinPromptedRef.current) { signinPromptedRef.current = true; void bridge?.actions.openSignin(); }
			return;
		}
		signinPromptedRef.current = false;
	}, [bridge, viewerId]);

	const releaseConversation = useCallback(() => {
		reqGenRef.current += 1;
		olderRequestRef.current?.abort();
		olderRequestRef.current = null;
		for (const unsub of noteUnsubMapRef.current.values()) unsub();
		noteUnsubMapRef.current.clear();
		unsubscribedFederatedIdsRef.current.clear();
		revalidatingFederatedIdsRef.current.clear();
		federatedReactionMutationSeqRef.current.clear();
	}, []);

	useEffect(() => {
		if (!initialized || snapshot?.realtimeMode === false) return;
		const keepIds = new Set<string>();
		const currentFederatedIds = new Set<string>();
		for (const msg of messages) {
			if (msg.transport === 'federated') currentFederatedIds.add(msg.id);
		}
		for (const trackedId of [...unsubscribedFederatedIdsRef.current]) {
			if (!currentFederatedIds.has(trackedId)) {
				unsubscribedFederatedIdsRef.current.delete(trackedId);
			}
		}
		if (visibleRange != null) {
			const endIdx = Math.min(messages.length - 1, visibleRange.end - 1);
			const startIdx = Math.max(0, visibleRange.start);
			for (let i = endIdx; i >= startIdx && keepIds.size < MAX_CAPTURED_CHAT_NOTES; i--) {
				const msg = messages[i]!;
				if (msg.transport === 'federated') keepIds.add(msg.id);
			}
		}
		if (highlightedMessageId != null && keepIds.size < MAX_CAPTURED_CHAT_NOTES) {
			const highlighted = messages.find((m) => m.id === highlightedMessageId);
			if (highlighted?.transport === 'federated') keepIds.add(highlighted.id);
		}
		for (let i = messages.length - 1; i >= 0 && keepIds.size < MAX_CAPTURED_CHAT_NOTES; i--) {
			const msg = messages[i]!;
			if (msg.transport === 'federated') keepIds.add(msg.id);
		}
		for (const [id, unsub] of noteUnsubMapRef.current) {
			if (!keepIds.has(id)) {
				unsub();
				noteUnsubMapRef.current.delete(id);
				if (currentFederatedIds.has(id)) {
					unsubscribedFederatedIdsRef.current.add(id);
				}
			}
		}
		const toRevalidate: string[] = [];
		for (const id of keepIds) {
			if (unsubscribedFederatedIdsRef.current.has(id) && !revalidatingFederatedIdsRef.current.has(id)) {
				unsubscribedFederatedIdsRef.current.delete(id);
				revalidatingFederatedIdsRef.current.add(id);
				toRevalidate.push(id);
			}
			if (noteUnsubMapRef.current.has(id)) continue;
			try {
				const unsub = subscribePakkiNote(id, (type, rawBody) => {
					const body = (rawBody ?? {}) as { userId?: string; reaction?: string };
					const me = viewerEntityRef.current;
					if (type === 'deleted') {
						unsubscribedFederatedIdsRef.current.delete(id);
						revalidatingFederatedIdsRef.current.delete(id);
						setMessages((prev) => prev.filter((m) => m.id !== id));
						noteUnsubMapRef.current.get(id)?.();
						noteUnsubMapRef.current.delete(id);
					} else if ((type === 'reacted' || type === 'unreacted') && body.reaction) {
						federatedReactionMutationSeqRef.current.set(id, (federatedReactionMutationSeqRef.current.get(id) ?? 0) + 1);
						const actorId = body.userId ?? '';
						const actor = (me && actorId === me.id) ? me : (directPeersMapRef.current.get(actorId) ?? userRef.current ?? me);
						if (actor) setMessages((prev) => prev.map((m) => (m.id === id ? applyChatReactionUpdate(m, actor, body.reaction!, type === 'reacted') : m)));
					}
				});
				noteUnsubMapRef.current.set(id, unsub);
			} catch {}
		}
		if (toRevalidate.length > 0) {
			const gen = reqGenRef.current;
			const requestedIds = toRevalidate.slice(0, 100);
			for (let i = 100; i < toRevalidate.length; i++) {
				const overflowId = toRevalidate[i]!;
				revalidatingFederatedIdsRef.current.delete(overflowId);
				unsubscribedFederatedIdsRef.current.add(overflowId);
			}
			const seqSnapshot = new Map<string, number>();
			for (const id of requestedIds) {
				seqSnapshot.set(id, federatedReactionMutationSeqRef.current.get(id) ?? 0);
			}
			void pakkiApi<Array<{
				id: string;
				reactions: Record<string, number>;
				reactionEmojis: Record<string, string>;
				myReaction?: string | null;
			}>>('notes/show-partial-bulk', { noteIds: requestedIds }, undefined, undefined, { silent: true })
				.then((diffs) => {
					if (reqGenRef.current !== gen || !Array.isArray(diffs)) return;
					for (const id of requestedIds) {
						revalidatingFederatedIdsRef.current.delete(id);
					}
					const foundById = new Map(diffs.map((d) => [d.id, d]));
					const deletedSet = new Set<string>();
					for (const id of requestedIds) {
						if (!foundById.has(id)) {
							deletedSet.add(id);
							unsubscribedFederatedIdsRef.current.delete(id);
							noteUnsubMapRef.current.get(id)?.();
							noteUnsubMapRef.current.delete(id);
						}
					}
					const me = viewerEntityRef.current;
					const peerContext = directPeersMapRef.current.size > 0 ? directPeersMapRef.current : userRef.current;
					const ambiguousGroupMessageIds = new Set<string>();
					if (me) {
						for (const msg of messagesRef.current) {
							if (deletedSet.has(msg.id) || msg.transport !== 'federated') continue;
							const diff = foundById.get(msg.id);
							if (!diff || (federatedReactionMutationSeqRef.current.get(msg.id) ?? 0) !== (seqSnapshot.get(msg.id) ?? 0)) continue;
							const preview = reconcileFederatedChatMessageDiff(msg, diff, me, peerContext);
							if (
								directPeersMapRef.current.size > 1
								&& preview.reactions.some((r) => isUnknownChatReactionPeerId(r.user.id))
							) {
								ambiguousGroupMessageIds.add(msg.id);
							}
						}
					}
					setMessages((prev) => {
						let changed = false;
						const next: PakkiUnifiedChatMessage[] = [];
						for (const msg of prev) {
							if (deletedSet.has(msg.id)) {
								changed = true;
								continue;
							}
							const diff = me ? foundById.get(msg.id) : undefined;
							if (
								diff
								&& msg.transport === 'federated'
								&& (federatedReactionMutationSeqRef.current.get(msg.id) ?? 0) === (seqSnapshot.get(msg.id) ?? 0)
							) {
								const reconciled = reconcileFederatedChatMessageDiff(msg, diff, me!, peerContext);
								if (reconciled !== msg) {
									changed = true;
									next.push(reconciled);
									continue;
								}
							}
							next.push(msg);
						}
						return changed ? next : prev;
					});
					for (const ambiguousId of ambiguousGroupMessageIds) {
						const expectedSeq = seqSnapshot.get(ambiguousId) ?? 0;
						void pakkiApi<Misskey.entities.NoteReaction[]>(
							'notes/reactions',
							{ noteId: ambiguousId, limit: 50 },
							undefined,
							undefined,
							{ silent: true },
						).then((rows) => {
							if (reqGenRef.current !== gen || !Array.isArray(rows)) return;
							if ((federatedReactionMutationSeqRef.current.get(ambiguousId) ?? 0) !== expectedSeq) return;
							setMessages((prev) => prev.map((m) => (
								m.id === ambiguousId && m.transport === 'federated'
									? { ...m, reactions: rows.map((r) => ({ reaction: r.type, user: r.user })) }
									: m
							)));
						}).catch(() => {});
					}
				})
				.catch(() => {
					if (reqGenRef.current !== gen) return;
					for (const id of requestedIds) {
						revalidatingFederatedIdsRef.current.delete(id);
						if (messagesRef.current.some((m) => m.id === id && m.transport === 'federated') && !noteUnsubMapRef.current.has(id)) {
							unsubscribedFederatedIdsRef.current.add(id);
						}
					}
				});
		}
	}, [highlightedMessageId, initialized, messages, snapshot?.realtimeMode, visibleRange]);

	const scrollToBottomIfNearHead = useCallback(() => {
		if (!timelineElRef.current) return;
		const scrollContainer = getPakkiScrollContainer(timelineElRef.current);
		if (scrollContainer && -scrollContainer.scrollTop < SCROLL_HEAD_THRESHOLD) scrollContainer.scrollTo({ top: 0, behavior: 'instant' });
	}, []);

	const appendLiveMessage = useCallback((incoming: PakkiUnifiedChatMessage, playSound: boolean) => {
		const scrollContainer = timelineElRef.current ? getPakkiScrollContainer(timelineElRef.current) : null;
		let alreadyPresent = false;
		setMessages((prev) => {
			if (prev.some((m) => m.id === incoming.id)) { alreadyPresent = true; return prev; }
			return mergeChatMessagesAscending([...prev, incoming]);
		});
		if (alreadyPresent) return;
		if (playSound && viewerId && incoming.fromUserId !== viewerId) bridge?.actions.playSfx?.('chatMessage');
		if (!scrollContainer || -scrollContainer.scrollTop < SCROLL_HEAD_THRESHOLD) window.requestAnimationFrame(() => scrollToBottomIfNearHead());
		else if (viewerId && incoming.fromUserId !== viewerId) setShowIndicator(true);
	}, [bridge, scrollToBottomIfNearHead, viewerId]);

	const isRoutePolicyGated = (rawRoomId != null || rawMessageId != null) && !canLocalChat;

	const loadConversation = useCallback(async () => {
		const currentViewerEntity = viewerEntityRef.current;
		if (!viewerId || !currentViewerEntity || isRoutePolicyGated) { setInitializing(false); return; }
		releaseConversation();
		const gen = reqGenRef.current;
		setMoreFetching(false); setSending(false);
		setUser(null); setDirectPeers([]); setRoom(null); setMessages([]);
		canFetchMoreChatRef.current = false;
		canFetchMoreDirectRef.current = false;
		chatCursorIdRef.current = null;
		directCursorIdRef.current = null;
		setCanFetchMore(false); setFetchError(null); setHighlightedMessageId(null);
		setShowIndicator(false); setInitializing(true); setInitialized(false); setTab('chat');

		const res = await loadChatRoomConversation({
			viewerEntity: currentViewerEntity, canLocalChat, resolvedSingleUserId, parsedParticipantIds, rawRoomId, rawMessageId, limit: INITIAL_LIMIT,
		});
		if (reqGenRef.current !== gen) return;
		if (res.kind === 'error') { setFetchError(res.errorType); setInitializing(false); return; }
		if (res.kind === 'invitationPrompt') {
			const { canceled } = await pakkiConfirm({
				type: 'question', title: res.room.name,
				text: `${pakkiI18n.ts._chat.youAreNotAMemberOfThisRoomButInvited}\n${pakkiI18n.ts._chat.doYouAcceptInvitation}`,
			});
			if (reqGenRef.current !== gen) return;
			if (canceled) { setInitializing(false); navigate('/chat'); return; }
			try {
				await pakkiApi('chat/rooms/join', { roomId: res.room.id });
			} catch (err: unknown) {
				if (reqGenRef.current === gen) {
					setFetchError(toChatFetchErrorType(err));
					setInitializing(false);
				}
				return;
			}
			if (reqGenRef.current === gen) void loadConversation();
			return;
		}
		const key = res.directPeers.length > 0 ? `direct:${serializeDirectParticipantsParam(res.directPeers.map(peer => peer.id))}`
			: res.user ? `user:${res.user.id}` : res.room ? `room:${res.room.id}` : '';
		restoreDraft(key);
		setUser(res.user); setDirectPeers(res.directPeers); setRoom(res.room); setMessages(res.messages);
		canFetchMoreChatRef.current = res.canFetchMoreChat ?? res.canFetchMore;
		canFetchMoreDirectRef.current = res.canFetchMoreDirect ?? res.canFetchMore;
		chatCursorIdRef.current = res.chatCursorId ?? null;
		directCursorIdRef.current = res.directCursorId ?? null;
		setCanFetchMore(res.canFetchMore); setHighlightedMessageId(res.highlightedMessageId);
		setInitialized(true); setInitializing(false);
		const readScope = res.directPeers.length > 0 || (res.user != null && getDirectMessageTransport(res.user) === 'federated') || !canLocalChat
			? 'direct'
			: res.room != null
				? 'chat'
				: res.messages.some((m) => m.transport === 'federated')
					? 'all'
					: 'chat';
		bridge?.actions.markChatMessagesReadLocally?.(readScope);
		if (viewerHasUnreadChatMessagesRef.current) void bridge?.actions.refreshCurrentAccount?.();
	}, [
		bridge, canLocalChat, releaseConversation, isRoutePolicyGated, navigate,
		parsedParticipantIds, rawMessageId, rawRoomId, resolvedSingleUserId, restoreDraft, viewerId,
	]);

	useEffect(() => {
		void loadConversation();
		return releaseConversation;
	}, [releaseConversation, loadConversation]);

	useEffect(() => {
		const textarea = textareaElRef.current;
		if (!textarea) return undefined;
		const ctrl = new PakkiAutocompleteController(textarea, () => textarea.value, (next) => setText(next));
		return () => ctrl.detach();
	}, [initialized, setText, tab]);

	useEffect(() => {
		if (!emojiPopoverOpen || !emojiWrapRef.current) return;
		return acquirePakkiPopover(emojiWrapRef.current, () => setEmojiPopoverOpen(false));
	}, [emojiPopoverOpen]);

	useEffect(() => {
		if (!initialized || !viewerEntity || snapshot?.realtimeMode === false) return undefined;
		return subscribeChatRoomRealtime({
			viewerEntity, canLocalChat, isDirectGroup, isFederated, directPeerIds, directPeersMap, user, room, bridge,
			onMessage: (msg) => {
				appendLiveMessage(msg, true);
			},
			onDeleted: (delId) => setMessages((prev) => prev.filter((m) => m.id !== delId)),
			onReaction: (messageId, actor, reaction, added) => {
				setMessages((prev) => prev.map((m) => {
					if (m.id !== messageId) return m;
					const resolvedActor = room == null ? (m.fromUserId === viewerEntity.id ? (user ?? viewerEntity) : viewerEntity) : actor;
					return applyChatReactionUpdate(m, resolvedActor, reaction, added);
				}));
			},
		});
	}, [appendLiveMessage, bridge, canLocalChat, directPeerIds, directPeersMap, initialized, isDirectGroup, isFederated, room, snapshot?.realtimeMode, user, viewerEntity]);

	const fetchMore = useCallback(async () => {
		const oldest = messagesRef.current[0];
		if (!viewerEntity || !oldest || !canFetchMoreRef.current || olderRequestRef.current) return;
		const oldestChat = messagesRef.current.find((m) => m.transport === 'chat');
		const oldestDirect = messagesRef.current.find((m) => m.transport === 'federated');
		const chatUntilId = chatCursorIdRef.current ?? oldestChat?.id;
		const directUntilId = directCursorIdRef.current ?? oldestDirect?.id;
		const untilId = (room ? chatCursorIdRef.current : (chatCursorIdRef.current ?? directCursorIdRef.current)) ?? oldest.id;
		const controller = new AbortController();
		olderRequestRef.current = controller;
		setMoreFetching(true);
		try {
			const page = await fetchOlderChatMessagesPage({
				viewerEntity, canLocalChat, isDirectGroup, isFederated, directPeerIds, directPeersMap, user, room, untilId, limit: MORE_LIMIT,
				chatUntilId, directUntilId,
				canFetchMoreChat: canFetchMoreChatRef.current, canFetchMoreDirect: canFetchMoreDirectRef.current,
			}, controller.signal);
			if (controller.signal.aborted) return;
			if (page.older.length > 0) {
				const olderChats = mergeChatMessagesAscending(page.older.filter((m) => m.transport === 'chat'));
				const olderDirects = mergeChatMessagesAscending(page.older.filter((m) => m.transport === 'federated'));
				if (olderChats.length > 0) chatCursorIdRef.current = olderChats[0]!.id;
				if (olderDirects.length > 0) directCursorIdRef.current = olderDirects[0]!.id;
				setMessages((prev) => mergeChatMessagesAscending([...page.older, ...prev]));
			}
			canFetchMoreChatRef.current = page.canFetchMoreChat ?? page.canFetchMore;
			canFetchMoreDirectRef.current = page.canFetchMoreDirect ?? page.canFetchMore;
			setCanFetchMore(page.canFetchMore);
		} catch (err) {
			if (!controller.signal.aborted) void pakkiAlert({ type: 'error', text: toChatErrorMessage(err, pakkiI18n.ts.somethingHappened) });
		} finally {
			if (olderRequestRef.current === controller) {
				olderRequestRef.current = null;
				setMoreFetching(false);
			}
		}
	}, [canLocalChat, directPeerIds, directPeersMap, isDirectGroup, isFederated, room, user, viewerEntity]);

	useEffect(() => {
		if (tab !== 'chat' || !initialized || !timelineElRef.current) return undefined;
		const scrollContainer = getPakkiScrollContainer(timelineElRef.current);
		if (!scrollContainer) return undefined;
		const onScroll = () => {
			if (-scrollContainer.scrollTop < SCROLL_HEAD_THRESHOLD) setShowIndicator(false);
			if (snapshot?.enableInfiniteScroll !== false && canFetchMoreRef.current && !olderRequestRef.current && scrollContainer.scrollHeight + scrollContainer.scrollTop - scrollContainer.clientHeight < 200) {
				void fetchMore();
			}
		};
		scrollContainer.addEventListener('scroll', onScroll, { passive: true });
		return () => scrollContainer.removeEventListener('scroll', onScroll);
	}, [fetchMore, initialized, snapshot?.enableInfiniteScroll, tab]);

	const handleIndicatorClick = useCallback(() => {
		setShowIndicator(false);
		const scrollContainer = timelineElRef.current ? getPakkiScrollContainer(timelineElRef.current) : null;
		scrollContainer?.scrollTo({ top: 0, behavior: snapshot?.animation ? 'smooth' : 'instant' });
	}, [snapshot?.animation]);

	const uploadSingleFile = useCallback(async (rawFile: File): Promise<Misskey.entities.DriveFile | null> => {
		if (!viewerEntity) return null;
		if (bridge?.actions.uploadFiles) {
			const uploaded = await bridge.actions.uploadFiles([rawFile]);
			return uploaded[0] ? attachedFileToDriveFile(uploaded[0], viewerEntity.id) : null;
		}
		return await pakkiUploadFile(rawFile);
	}, [bridge, viewerEntity]);

	const pickFromDrive = useCallback(async () => {
		if (!viewerEntity) return;
		if (bridge?.actions.pickDriveFiles) {
			const picked = await bridge.actions.pickDriveFiles();
			if (picked[0]) setFile(attachedFileToDriveFile(picked[0], viewerEntity.id));
			return;
		}
		const picked = await chooseDriveFile({ multiple: false });
		if (picked[0]) setFile(picked[0]);
	}, [bridge, setFile, viewerEntity]);

	const openAttachMenu = useCallback((ev: ReactMouseEvent<HTMLButtonElement>) => {
		void pakkiPopupMenu([
			{ text: pakkiI18n.ts.upload, icon: 'ti ti-upload', action: () => { fileInputElRef.current?.click(); } },
			{ text: pakkiI18n.ts.fromDrive, icon: 'ti ti-cloud', action: () => { void pickFromDrive(); } },
			{ text: pakkiI18n.ts.fromUrl, icon: 'ti ti-link', action: () => { void chooseFileFromUrl().then((f) => { if (f) setFile(f); }); } },
		], ev.currentTarget);
	}, [pickFromDrive, setFile]);

	const attachUploadedFile = useCallback(async (rawFile: File) => {
		const uploaded = await uploadSingleFile(rawFile);
		if (uploaded) setFile(uploaded);
	}, [setFile, uploadSingleFile]);

	const handleFileInputChange = useCallback(async (ev: ReactChangeEvent<HTMLInputElement>) => {
		const picked = ev.target.files ? Array.from(ev.target.files) : [];
		ev.target.value = '';
		if (picked.length > 1) void pakkiAlert({ type: 'error', text: pakkiI18n.ts.onlyOneFileCanBeAttached });
		else if (picked[0]) await attachUploadedFile(picked[0]);
	}, [attachUploadedFile]);

	const handlePaste = useCallback((ev: ReactClipboardEvent<HTMLTextAreaElement>) => {
		const items = ev.clipboardData?.items;
		if (!items || items.length === 0) return;
		if (items.length === 1 && items[0]?.kind === 'file') {
			const pasted = items[0].getAsFile();
			if (pasted) void attachUploadedFile(new File([pasted], formatPastedChatFilename(pasted.lastModified, pasted.name), { type: pasted.type }));
		} else if (items[0]?.kind === 'file') {
			void pakkiAlert({ type: 'error', text: pakkiI18n.ts.onlyOneFileCanBeAttached });
		}
	}, [attachUploadedFile]);

	const handleDragOver = useCallback((ev: ReactDragEvent<HTMLDivElement>) => {
		if (ev.dataTransfer && (isFileDragEvent(ev) || checkPakkiDragDataType(ev, ['driveFiles']))) {
			ev.preventDefault(); ev.stopPropagation();
			ev.dataTransfer.dropEffect = resolveDropEffectForDrag(ev);
		}
	}, []);

	const handleDrop = useCallback((ev: ReactDragEvent<HTMLDivElement>) => {
		if (!ev.dataTransfer) return;
		if (ev.dataTransfer.files.length === 1) { ev.preventDefault(); ev.stopPropagation(); void attachUploadedFile(ev.dataTransfer.files[0]!); return; }
		if (ev.dataTransfer.files.length > 1) { ev.preventDefault(); ev.stopPropagation(); void pakkiAlert({ type: 'error', text: pakkiI18n.ts.onlyOneFileCanBeAttached }); return; }
		const dropped = getPakkiDragData(ev, 'driveFiles');
		if (dropped?.[0]) { ev.preventDefault(); ev.stopPropagation(); setFile(dropped[0]); }
	}, [attachUploadedFile, setFile]);

	const insertEmojiAtCursor = useCallback((emoji: string) => {
		const el = textareaElRef.current;
		if (!el) { setText((prev) => `${prev}${emoji}`); return; }
		const start = el.selectionStart ?? text.length;
		const end = el.selectionEnd ?? start;
		setText((prev) => `${prev.slice(0, start)}${emoji}${prev.slice(end)}`);
		window.requestAnimationFrame(() => { el.focus({ preventScroll: true }); el.setSelectionRange(start + emoji.length, start + emoji.length); });
	}, [setText, text.length]);

	const togglePakkiEmojiPickerPopover = useCallback(() => setEmojiPopoverOpen((prev) => !prev), []);

	const roomComposerDisabled = Boolean(room && chatAvailability !== 'available');
	const canSend = Boolean(!sending && !roomComposerDisabled && (text !== '' || file != null));

	const sendMessage = useCallback(async () => {
		if (!viewerEntity || !canSend) return;
		const gen = reqGenRef.current;
		setSending(true);
		try {
			const sent = await sendChatRoomMessage({
				viewerEntity, chatAvailability, isDirectGroup, isFederated, directPeers, directPeersMap,
				user, room, latestDirectNoteId, text, fileId: file?.id,
				idempotencyTracker: submissionIdempotencyRef.current ?? undefined,
			});
			if (!sent) return;
			if (reqGenRef.current !== gen) {
				deleteChatDraft(viewerEntity.id, draftKey, { text, fileId: file?.id });
				return;
			}
			appendLiveMessage(sent.message, false);
			clearSentDraft(text, file?.id);
			setEmojiPopoverOpen(false);
		} catch (err: unknown) {
			if (reqGenRef.current === gen) void pakkiAlert({ type: 'error', text: toChatErrorMessage(err, pakkiI18n.ts.somethingHappened) });
		} finally {
			if (reqGenRef.current === gen) setSending(false);
		}
	}, [
		appendLiveMessage, canSend, chatAvailability, clearSentDraft, directPeers, directPeersMap,
		draftKey, file?.id, isDirectGroup, isFederated, latestDirectNoteId, room, text, user, viewerEntity,
	]);

	const handleTextareaKeyDown = useCallback((ev: ReactKeyboardEvent<HTMLTextAreaElement>) => {
		if (ev.nativeEvent.isComposing || ev.key === 'Process' || ev.keyCode === 229 || ev.key !== 'Enter') return;
		if (snapshot?.chatSendOnEnter ? !(ev.ctrlKey || ev.metaKey || ev.shiftKey) : (ev.ctrlKey || ev.metaKey)) {
			ev.preventDefault();
			void sendMessage();
		}
	}, [sendMessage, snapshot?.chatSendOnEnter]);

	const inviteUser = useCallback(async (): Promise<boolean> => {
		if (!room || !viewerEntity) return false;
		const invitee = await resolvePickedChatUser(bridge, { includeSelf: false, localOnly: snapshot?.federation === 'none' });
		if (!invitee) return false;
		if (invitee.host != null) {
			const { canceled } = await pakkiConfirm({ type: 'question', text: pakkiI18n.ts._pakki.createGroupConfirmRemote });
			if (canceled) return false;
			const memberships = await pakkiApi<Misskey.entities.ChatRoomMembership[]>('chat/rooms/members', { roomId: room.id, limit: 50 }).catch(() => []);
			const nextPeerIds = [...new Set([room.ownerId, ...memberships.map((m) => m.userId), invitee.id])].filter((id) => id !== viewerEntity.id);
			if (nextPeerIds.length === 1) navigate(`/chat/user/${nextPeerIds[0]}`);
			else if (nextPeerIds.length > 1) navigate(`/chat/direct/${serializeDirectParticipantsParam(nextPeerIds)}`);
			return false;
		}
		await pakkiApi('chat/rooms/invitations/create', { roomId: room.id, userId: invitee.id });
		pakkiToast(pakkiI18n.ts.done);
		return true;
	}, [bridge, navigate, room, snapshot?.federation, viewerEntity]);

	const leaveRoom = useCallback(async () => {
		if (!room) return;
		const { canceled } = await pakkiConfirm({ type: 'warning', text: pakkiI18n.ts.areYouSure });
		if (!canceled) { await pakkiApi('chat/rooms/leave', { roomId: room.id }); navigate('/chat'); }
	}, [navigate, room]);

	const showRoomHeaderMenu = useCallback((ev: ReactMouseEvent<HTMLButtonElement>) => {
		if (!room || !viewerEntity) return;
		const items: PakkiMenuItemInput[] = room.ownerId === viewerEntity.id
			? [{ text: pakkiI18n.ts._chat.inviteUser, icon: 'ti ti-user-plus', action: () => { void inviteUser(); } }]
			: [{ text: pakkiI18n.ts._chat.leave, icon: 'ti ti-x', action: () => { void leaveRoom(); } }];
		void pakkiPopupMenu(items, ev.currentTarget);
	}, [inviteUser, leaveRoom, room, viewerEntity]);

	const onMessageDeleted = useCallback((id: string) => {
		unsubscribedFederatedIdsRef.current.delete(id);
		revalidatingFederatedIdsRef.current.delete(id);
		setMessages((prev) => prev.filter((m) => m.id !== id));
		noteUnsubMapRef.current.get(id)?.();
		noteUnsubMapRef.current.delete(id);
	}, []);

	const reactions = useMemo(() => {
		const update = (added: boolean) => ({ messageId, reaction }: { messageId: string; reaction: string }) => {
			if (!viewerEntity) return;
			federatedReactionMutationSeqRef.current.set(messageId, (federatedReactionMutationSeqRef.current.get(messageId) ?? 0) + 1);
			setMessages((prev) => prev.map((m) => (m.id === messageId ? applyChatReactionUpdate(m, viewerEntity, reaction, added) : m)));
		};
		return { onReacted: update(true), onUnreacted: update(false) };
	}, [viewerEntity]);

	const pageMetadata = useMemo<PakkiPageMetadata>(() => {
		if (!initialized) return { title: pakkiI18n.ts.directMessage, icon: 'ti ti-messages' };
		if (isDirectGroup) {
			const names = directPeers.slice(0, 3).map((u) => u.name || `@${u.username}`);
			return { title: `${names.join(', ')}${directPeers.length > 3 ? ` (+${directPeers.length - 3})` : ''}`, icon: 'ti ti-users-group' };
		}
		if (user) return { title: user.name ?? user.username, avatar: user, userName: h(PakkiUserName, { user }) };
		if (room) return { title: room.name, icon: 'ti ti-users' };
		return { title: pakkiI18n.ts.directMessage, icon: 'ti ti-messages' };
	}, [directPeers, initialized, isDirectGroup, room, user]);

	usePakkiPageMetadata({ title: pageMetadata.title, icon: pageMetadata.icon }, [pageMetadata.icon, pageMetadata.title]);

	const headerTabs = useMemo<PakkiTab<PakkiChatRoomTab>[]>(() => {
		const tabs: PakkiTab<PakkiChatRoomTab>[] = [{ key: 'chat', title: pakkiI18n.ts._chat.messages, icon: 'ti ti-messages' }];
		if (room) {
			tabs.push({ key: 'members', title: pakkiI18n.ts._chat.members, icon: 'ti ti-users' }, { key: 'search', title: pakkiI18n.ts.search, icon: 'ti ti-search' }, { key: 'info', title: pakkiI18n.ts.info, icon: 'ti ti-info-circle' });
		} else if (isDirectGroup) {
			tabs.push({ key: 'members', title: pakkiI18n.ts._pakki.groupMembers, icon: 'ti ti-users-group' }, { key: 'search', title: pakkiI18n.ts.search, icon: 'ti ti-search' });
		} else {
			tabs.push({ key: 'search', title: pakkiI18n.ts.search, icon: 'ti ti-search' });
		}
		return tabs;
	}, [isDirectGroup, room]);

	const headerActions = useMemo<PakkiPageHeaderAction[]>(() => (room ? [{ icon: 'ti ti-dots', handler: showRoomHeaderMenu }] : []), [room, showRoomHeaderMenu]);

	if (!viewer || !viewerEntity) {
		return renderRoomGuardShell(h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.signinRequired },
			h(PakkiButton, { primary: true, rounded: true, dataTestId: 'chat-signin-btn', onClick: () => { void bridge?.actions.openSignin(); } }, pakkiI18n.ts.login),
		));
	}
	if (isRoutePolicyGated) return renderRoomGuardShell(h(PakkiResult, { type: 'notFound' }));

	const showComposer = initialized && (!hasFederatedParticipant || snapshot?.federation !== 'none');
	const iconBtn = (testId: string, label: string, icon: string, onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => void, extra?: { cls?: string; disabled?: boolean; child?: ReactNode; onIntent?: () => void }) => h('button', {
		type: 'button', className: cx('_button', styles.composerButton, extra?.cls), title: label, 'aria-label': label,
		disabled: extra?.disabled ?? roomComposerDisabled, 'data-testid': testId, onPointerEnter: extra?.onIntent, onFocus: extra?.onIntent, onClick,
	}, extra?.child ?? h('i', { className: icon }));

	const footerNode = tab === 'chat'
		? h('div', { className: styles.footer },
			h('div', { className: '_gaps' },
				showIndicator && h('div', { className: styles.newIndicatorWrap },
					h('button', { type: 'button', className: cx('_buttonPrimary', styles.newIndicatorBtn), 'data-testid': 'chat-new-indicator', onClick: handleIndicatorClick },
						h('i', { className: 'ti ti-arrow-circle-down' }), pakkiI18n.ts._chat.newMessage,
					),
				),
				showComposer && h('div', { className: styles.composerForm, onDragOver: handleDragOver, onDrop: handleDrop },
					h('div', { className: styles.composerRoot },
						h('textarea', {
							ref: textareaElRef, value: text, className: cx('_acrylic', styles.composerTextarea),
							placeholder: pakkiI18n.ts.inputMessageHere, 'aria-label': pakkiI18n.ts.inputMessageHere,
							readOnly: roomComposerDisabled, disabled: roomComposerDisabled, 'data-testid': 'chat-composer-textarea',
							onChange: (ev: ReactChangeEvent<HTMLTextAreaElement>) => setText(ev.target.value),
							onKeyDown: handleTextareaKeyDown, onPaste: handlePaste,
						}),
						h('footer', { className: styles.composerFooter },
							file && h('button', { type: 'button', className: cx('_button', styles.composerFileChip), 'data-testid': 'chat-attached-file', onClick: () => setFile(null) },
								h('i', { className: 'ti ti-paperclip' }), file.name, h('i', { className: 'ti ti-x' }),
							),
							h('div', { ref: emojiWrapRef, className: styles.composerButtons },
								iconBtn('chat-attach-button', pakkiI18n.ts.attachFile, 'ti ti-photo-plus', openAttachMenu),
								iconBtn('chat-drive-button', pakkiI18n.ts.fromDrive, 'ti ti-cloud', () => { void pickFromDrive(); }),
								iconBtn('chat-emoji-button', pakkiI18n.ts.emoji, 'ti ti-mood-happy', togglePakkiEmojiPickerPopover, { onIntent: warmPakkiEmojiSearchIntent }),
								iconBtn('chat-send-button', pakkiI18n.ts.send, 'ti ti-send', () => { void sendMessage(); }, {
									cls: styles.composerSend, disabled: !canSend, child: sending ? h(PakkiLoading, { em: true, inline: true }) : undefined,
								}),
								emojiPopoverOpen && h('div', { className: cx('_popup', '_shadow', styles.emojiPopover), 'data-testid': 'chat-emoji-popover' },
									h(PakkiEmojiPicker, { onChosen: insertEmojiAtCursor, onEsc: () => setEmojiPopoverOpen(false) }),
								),
							),
						),
						h('input', { ref: fileInputElRef, type: 'file', style: { display: 'none' }, 'data-testid': 'chat-file-input', onChange: (ev: ReactChangeEvent<HTMLInputElement>) => { void handleFileInputChange(ev); } }),
					),
				),
			),
		)
		: undefined;

	return h('div', { className: '_pageContainer' },
		h(PakkiPageWithHeader, {
			metadata: pageMetadata, tabs: headerTabs, tab, actions: headerActions,
			reversed: tab === 'chat', onTabChange: (next) => setTab(next as PakkiChatRoomTab), footer: footerNode,
		},
		h('div', { className: cx('_spacer', styles.spacer) },
			tab === 'chat' && h('div', { className: '_gaps' },
				initializing
					? h(PakkiLoading)
					: fetchError != null
						? h(PakkiResult, { type: fetchError })
						: messages.length === 0
							? h('div', { className: cx('_gaps', styles.emptyScope) },
								h('div', null, pakkiI18n.ts._chat.noMessagesYet),
								user && !isFederated && chatAvailability === 'available' && renderUserChatScopeHint(user.chatScope),
								room && h('div', null, pakkiI18n.ts._chat.inviteUserToChat),
							)
							: h('div', { ref: timelineElRef, className: cx('_gaps', styles.timeline), 'data-testid': 'chat-timeline' },
								canFetchMore && h('div', { className: styles.moreWrap },
									h(PakkiButton, { primary: true, rounded: true, wait: moreFetching, className: styles.moreButton, dataTestId: 'chat-load-more-btn', onClick: () => { void fetchMore(); } }, pakkiI18n.ts.loadMore),
								),
								h(ChatMessageRows, { messages, highlightedMessageId, onVisibleRangeChange: handleVisibleRangeChange, onDeleted: onMessageDeleted, ...reactions, onNavigate: navigate }),
							),
				hasFederatedParticipant && snapshot?.federation === 'none' && h(PakkiInfo, { warn: true }, pakkiI18n.ts._chat.chatNotAvailableInOtherAccount),
				room && chatAvailability !== 'available' && h(PakkiInfo, { warn: true },
					chatAvailability === 'readonly' ? pakkiI18n.ts._chat.chatIsReadOnlyForThisAccountOrServer : pakkiI18n.ts._chat.chatNotAvailableForThisAccountOrServer,
				),
			),
			tab === 'search' && h(ChatSearchTab, {
				me: viewerEntity, canLocalChat, userId: resolvedSingleUserId, roomId: room?.id ?? rawRoomId,
				isFederated, peer: user, participantIds: isDirectGroup ? directPeerIds : undefined, peersMap: directPeersMap, onNavigate: navigate,
			}),
			tab === 'members' && (room != null
				? h(ChatRoomMembersTab, { room, meId: viewerEntity.id, onInviteUser: inviteUser, onNavigate: navigate })
				: isDirectGroup
					? h('div', { className: '_gaps_s' }, [viewerEntity, ...directPeers].map((member) => h(PakkiUserCardMini, { key: member.id, user: member, link: true, onNavigate: () => navigate(userPage(member)) })))
					: null),
			tab === 'info' && room != null && h(ChatRoomInfoTab, {
				room, isOwner: room.ownerId === viewerEntity.id,
				canDelete: room.ownerId === viewerEntity.id || Boolean(viewer.isAdmin || viewer.isModerator),
				onRoomUpdated: (next) => setRoom(next), onNavigate: navigate,
			}),
		),
		),
	);
}
