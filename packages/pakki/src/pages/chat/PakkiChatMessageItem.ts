/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo } from 'react';
import { url as configUrl } from '@@/js/config.js';
import { isLink } from '@@/js/is-link.js';
import { normalizeLocalReaction } from '@@/js/emoji-name.js';
import { generateIdempotencyKey } from '@@/js/network.js';
import { classifyNoteReactionError } from '@@/js/note-reaction-outbox.js';
import { onPakkiApiRuntimeReset, pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot, usePakkiSnapshotField } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { isPakkiMobile } from '../../core/viewport.js';
import { pakkiReactionPicker } from '../../emoji/emoji-picker-controller.js';
import { PakkiMfmProvider, parseMfmCached, usePakkiMfmContext } from '../../mfm/mfm-context.js';
import { PakkiMfm } from '../../mfm/PakkiMfm.js';
import { PakkiTime } from '../../mfm/PakkiMfmLeafNodes.js';
import { extractPakkiPreviewUrls } from '../../note/note-context.js';
import { PakkiMediaList } from '../../note/PakkiMediaList.js';
import { PakkiReactionIcon } from '../../note/PakkiReactionIcon.js';
import { PakkiUrlPreview } from '../../note/PakkiUrlPreview.js';
import { PakkiUserName } from '../../note/PakkiUserName.js';
import { pakkiContextMenu, pakkiPopupMenu, pakkiToast } from '../../overlays/PakkiOverlayHost.js';
import { rememberPakkiAnchor } from '../../overlays/popup-anchor.js';
import { cx, h } from '../../shell/h.js';
import { PakkiAvatar } from '../../ui/PakkiAvatar.js';
import {
	resolvePakkiChatAvailability,
	toChatErrorMessage,
	viewerToUserLite,
} from './pakki-chat-types.js';
import styles from './pakki-chat.module.scss';
import type { PakkiUnifiedChatMessage } from './pakki-chat-types.js';
import type { PakkiMenuItemInput } from '../../overlays/pakki-menu-types.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

const federatedReactionStates = new Map<string, {
	accountId: string | null;
	controller: AbortController;
	chain: Promise<void>;
	latestSeq: number;
}>();

function abortAllFederatedChatReactions(exceptAccountId?: string | null): void {
	for (const [key, state] of federatedReactionStates) {
		if (exceptAccountId !== undefined && state.accountId === exceptAccountId) continue;
		state.controller.abort();
		federatedReactionStates.delete(key);
	}
}

onPakkiApiRuntimeReset(() => {
	abortAllFederatedChatReactions();
});

function enqueueFederatedChatReaction(
	accountId: string | null,
	messageId: string,
	getCurrentAccountId: () => string | null,
	run: (signal: AbortSignal) => Promise<void>,
	onSuccess: () => void,
	onError: (err: unknown) => void,
): void {
	const key = `${accountId ?? 'anon'}:${messageId}`;
	const prev = federatedReactionStates.get(key);
	prev?.controller.abort();
	const controller = new AbortController();
	const seq = (prev?.latestSeq ?? 0) + 1;
	const base = prev ? prev.chain.catch(() => {}) : Promise.resolve();
	const chain = base.then(async () => {
		if (controller.signal.aborted || getCurrentAccountId() !== accountId) return;
		try {
			await run(controller.signal);
			if (!controller.signal.aborted && federatedReactionStates.get(key)?.latestSeq === seq) {
				onSuccess();
			}
		} catch (err) {
			if (!controller.signal.aborted && federatedReactionStates.get(key)?.latestSeq === seq) {
				onError(err);
			}
		}
	}).finally(() => {
		if (federatedReactionStates.get(key)?.latestSeq === seq) {
			federatedReactionStates.delete(key);
		}
	});
	federatedReactionStates.set(key, { accountId, controller, chain, latestSeq: seq });
}

export type PakkiChatMessageItemProps = {
	message: PakkiUnifiedChatMessage | Misskey.entities.ChatMessage;
	isSearchResult?: boolean;
	highlighted?: boolean;
	showSenderName?: boolean;
	onDeleted?: (messageId: string) => void;
	onReacted?: (payload: { messageId: string; reaction: string }) => void;
	onUnreacted?: (payload: { messageId: string; reaction: string }) => void;
	onNavigate?: (path: string) => void;
};

const TAIL_PATH = 'm188.19 87.657c-1.469 2.3218-3.9315 3.8312-6.667 4.0865-2.2309-1.7379-4.9781-2.6816-7.8061-2.6815h-5.1e-4v12.702h12.702v-5.1e-4c2e-5 -1.9998-0.47213-3.9713-1.378-5.754 2.0709-1.6834 3.2732-4.2102 3.273-6.8791-6e-5 -0.49375-0.0413-0.98662-0.1235-1.4735z';

function createFallbackSender(userId: string): Misskey.entities.UserLite {
	return {
		id: userId,
		name: null,
		username: userId,
		host: null,
		avatarUrl: '',
		avatarBlurhash: null,
		avatarDecorations: [],
		emojis: {},
		onlineStatus: 'unknown',
	};
}

function copyTextWithToast(text: string): void {
	if (typeof window !== 'undefined' && window.navigator?.clipboard?.writeText) {
		void window.navigator.clipboard.writeText(text).catch(() => {});
	}
	pakkiToast(pakkiI18n.ts.copiedToClipboard);
}

export function PakkiChatMessageItem({
	message,
	isSearchResult = false,
	highlighted = false,
	showSenderName: showSenderNameProp,
	onDeleted,
	onReacted,
	onUnreacted,
	onNavigate,
}: PakkiChatMessageItemProps) {
	const bridge = useOptionalPakkiBridge();
	const viewport = usePakkiSnapshotField('viewport');
	const snapshotUser = usePakkiSnapshotField('user');
	const chatShowSenderName = usePakkiSnapshotField('chatShowSenderName');
	const useStickyIcons = usePakkiSnapshotField('useStickyIcons');
	const isMobile = isPakkiMobile(viewport);
	const parentMfmCtx = usePakkiMfmContext();

	const viewerId = snapshotUser?.id ?? null;
	const chatAvailability = resolvePakkiChatAvailability(snapshotUser);
	const isMe = viewerId != null && message.fromUserId === viewerId;
	const isFederated = 'transport' in message && message.transport === 'federated';
	const canReact = isFederated || chatAvailability === 'available';
	const canDelete = isMe && (isFederated || chatAvailability === 'available');
	const shouldShowSenderName = showSenderNameProp ?? Boolean(chatShowSenderName);

	const fromUser: Misskey.entities.UserLite = useMemo(() => {
		if (message.fromUser != null) return message.fromUser;
		if (isMe && snapshotUser) return viewerToUserLite(snapshotUser);
		return createFallbackSender(message.fromUserId);
	}, [isMe, message.fromUser, message.fromUserId, snapshotUser]);

	const mediaFiles = useMemo<Misskey.entities.DriveFile[]>(() => {
		if ('noteFiles' in message && message.noteFiles && message.noteFiles.length > 0) {
			return message.noteFiles;
		}
		return message.file ? [message.file] : [];
	}, [message]);

	const parsedAst = useMemo(
		() => (message.text ? parseMfmCached(message.text, false) : null),
		[message.text],
	);
	const urls = useMemo(() => extractPakkiPreviewUrls(message.text), [message.text]);

	const navigateTo = useCallback((ev: ReactMouseEvent<HTMLAnchorElement>, path: string) => {
		if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
		ev.preventDefault();
		if (onNavigate) {
			onNavigate(path);
		} else {
			bridge?.actions.navigate(path);
		}
	}, [bridge, onNavigate]);

	const snapshot = useOptionalPakkiSnapshot();
	const currentAccountId = snapshot?.user?.id ?? null;
	useEffect(() => {
		if (currentAccountId !== null) {
			abortAllFederatedChatReactions(currentAccountId);
		}
	}, [currentAccountId]);

	const sendReaction = useCallback((reaction: string) => {
		if (!canReact) return;
		bridge?.actions.playSfx?.('reaction');
		if (isFederated) {
			enqueueFederatedChatReaction(
				currentAccountId,
				message.id,
				() => (bridge ? (bridge.getSnapshot().user?.id ?? null) : currentAccountId),
				async (signal) => {
					try {
						await pakkiApi('notes/reactions/create', {
							noteId: message.id,
							reaction,
						}, signal, undefined, {
							idempotencyKey: generateIdempotencyKey(),
							...(currentAccountId ? { expectedAccountId: currentAccountId } : {}),
						});
					} catch (err: unknown) {
						if (classifyNoteReactionError(err, reaction).kind !== 'converged') {
							throw err;
						}
					}
				},
				() => onReacted?.({ messageId: message.id, reaction }),
				(err: unknown) => pakkiToast(toChatErrorMessage(err, pakkiI18n.ts.somethingHappened)),
			);
			return;
		}
		void pakkiApi('chat/messages/react', {
			messageId: message.id,
			reaction,
		}).then(() => {
			onReacted?.({ messageId: message.id, reaction });
		}).catch((err: unknown) => {
			pakkiToast(toChatErrorMessage(err, pakkiI18n.ts.somethingHappened));
		});
	}, [bridge, canReact, currentAccountId, isFederated, message.id, onReacted]);

	const removeReaction = useCallback((reaction: string) => {
		if (!canReact) return;
		if (isFederated) {
			enqueueFederatedChatReaction(
				currentAccountId,
				message.id,
				() => (bridge ? (bridge.getSnapshot().user?.id ?? null) : currentAccountId),
				async (signal) => {
					try {
						await pakkiApi('notes/reactions/delete', {
							noteId: message.id,
						}, signal, undefined, {
							idempotencyKey: generateIdempotencyKey(),
							...(currentAccountId ? { expectedAccountId: currentAccountId } : {}),
						});
					} catch (err: unknown) {
						if (classifyNoteReactionError(err, null).kind !== 'converged') {
							throw err;
						}
					}
				},
				() => onUnreacted?.({ messageId: message.id, reaction }),
				(err: unknown) => pakkiToast(toChatErrorMessage(err, pakkiI18n.ts.somethingHappened)),
			);
			return;
		}
		void pakkiApi('chat/messages/unreact', {
			messageId: message.id,
			reaction,
		}).then(() => {
			onUnreacted?.({ messageId: message.id, reaction });
		}).catch((err: unknown) => {
			pakkiToast(toChatErrorMessage(err, pakkiI18n.ts.somethingHappened));
		});
	}, [bridge, canReact, currentAccountId, isFederated, message.id, onUnreacted]);

	const mfmCtxValue = useMemo(() => ({
		...(parentMfmCtx ?? {}),
		onEmojiReact: canReact ? sendReaction : null,
	}), [canReact, parentMfmCtx, sendReaction]);

	const handleReactionChipClick = useCallback((record: Misskey.entities.ChatMessage['reactions'][number]) => {
		if (!canReact || viewerId == null) return;
		const actor = record.user;
		if (actor && actor.id === viewerId) {
			removeReaction(record.reaction);
			return;
		}
		const alreadyReacted = (message.reactions ?? []).some(
			(r) => r.user?.id === viewerId && r.reaction === record.reaction,
		);
		if (!alreadyReacted) {
			sendReaction(record.reaction);
		}
	}, [canReact, message.reactions, removeReaction, sendReaction, viewerId]);

	const openReactionPicker = useCallback((anchorEl: HTMLElement | null) => {
		if (!canReact) return;
		pakkiReactionPicker.show(anchorEl, null, (reaction) => {
			sendReaction(reaction);
		});
	}, [canReact, sendReaction]);

	const showMenu = useCallback((ev: ReactMouseEvent<HTMLElement>, contextmenu = false) => {
		const anchorEl = ev.currentTarget instanceof HTMLElement
			? ev.currentTarget
			: (ev.target instanceof HTMLElement ? ev.target : null);
		const menu: PakkiMenuItemInput[] = [];

		if (!isMe && canReact) {
			menu.push(
				{
					text: pakkiI18n.ts.reaction,
					icon: 'ti ti-mood-plus',
					action: event => openReactionPicker(isMobile ? rememberPakkiAnchor(event.currentTarget) : anchorEl),
				},
				{ type: 'divider' },
			);
		}

		menu.push({
			text: pakkiI18n.ts.copyContent,
			icon: 'ti ti-copy',
			action: () => copyTextWithToast(message.text ?? ''),
		});

		if (canDelete) {
			menu.push(
				{ type: 'divider' },
				{
					text: pakkiI18n.ts.delete,
					icon: 'ti ti-trash',
					danger: true,
					action: () => {
						if (isFederated) {
							void pakkiApi('notes/delete', { noteId: message.id })
								.then(() => onDeleted?.(message.id))
								.catch((err: unknown) => {
									pakkiToast(toChatErrorMessage(err, pakkiI18n.ts.somethingHappened));
								});
						} else {
							void pakkiApi('chat/messages/delete', { messageId: message.id })
								.then(() => onDeleted?.(message.id))
								.catch((err: unknown) => {
									pakkiToast(toChatErrorMessage(err, pakkiI18n.ts.somethingHappened));
								});
						}
					},
				},
			);
		}

		if (!isMe && message.fromUser != null && bridge?.actions.openAbuseReport) {
			const targetUser = message.fromUser;
			const openAbuseReport = bridge.actions.openAbuseReport;
			menu.push({
				text: pakkiI18n.ts.reportAbuse,
				icon: 'ti ti-exclamation-circle',
				action: () => {
					const localUrl = isFederated
						? `${configUrl}/notes/${message.id}`
						: `${configUrl}/chat/messages/${message.id}`;
					void openAbuseReport(targetUser, `${localUrl}\n-----\n`);
				},
			});
		}

		if (contextmenu) {
			void pakkiContextMenu(menu, { pageX: ev.pageX, pageY: ev.pageY });
		} else {
			void pakkiPopupMenu(menu, anchorEl);
		}
	}, [
		bridge,
		canDelete,
		canReact,
		isFederated,
		isMe,
		isMobile,
		message.fromUser,
		message.id,
		message.text,
		onDeleted,
		openReactionPicker,
	]);

	const handleContextMenu = useCallback((ev: ReactMouseEvent<HTMLDivElement>) => {
		if (ev.target instanceof HTMLElement && isLink(ev.target)) return;
		if (typeof window !== 'undefined' && window.getSelection()?.toString() !== '') return;
		ev.preventDefault();
		ev.stopPropagation();
		showMenu(ev, true);
	}, [showMenu]);

	const reactionEmojis = 'reactionEmojis' in message ? message.reactionEmojis : undefined;
	const toRoom = 'toRoom' in message ? message.toRoom : null;
	const toRoomId = message.toRoomId;
	const toUser = 'toUser' in message ? message.toUser : null;
	const toUserId = message.toUserId;
	const reactions = message.reactions ?? [];

	return h('div', {
		className: cx(
			styles.messageRoot,
			isMe && styles.messageIsMe,
			highlighted && styles.highlightedMessage,
		),
		'data-pakki-chat-message': message.id,
		'data-pakki-profile-source': '',
		'data-highlighted-message': highlighted ? 'true' : undefined,
	},
	h(PakkiAvatar, {
		user: fromUser,
		link: !isMe,
		preview: false,
		onNavigate,
		className: cx(styles.messageAvatar, useStickyIcons && styles.messageAvatarSticky),
	}),
	h('div', {
		className: cx(styles.messageBody, mediaFiles.length > 0 && styles.messageBodyFullWidth),
		onContextMenu: handleContextMenu,
	},
	h('div', { className: styles.messageHeader, 'data-pakki-profile-part': 'name' },
		!isMe && shouldShowSenderName && message.fromUser != null && h(PakkiUserName, { user: message.fromUser }),
	),
	h('div', {
		className: cx(
			styles.fukidashi,
			isMe ? styles.fukidashiRight : styles.fukidashiLeft,
			isMe && styles.fukidashiAccented,
			mediaFiles.length > 0 && styles.fukidashiFullWidth,
		),
	},
	h('div', { className: styles.fukidashiBg },
		h('svg', {
			className: styles.fukidashiTail,
			version: '1.1',
			viewBox: '0 0 14.597 14.58',
			xmlns: 'http://www.w3.org/2000/svg',
			'aria-hidden': true,
		}, h('g', { transform: 'translate(-173.71 -87.184)' },
			h('path', {
				d: TAIL_PATH,
				fillRule: 'evenodd',
				strokeLinecap: 'round',
				strokeLinejoin: 'round',
				strokeWidth: '.33225',
				style: { paintOrder: 'stroke fill markers' },
			}),
		)),
		h('div', { className: styles.fukidashiContent },
			message.text && h(PakkiMfmProvider, { value: mfmCtxValue },
				h(PakkiMfm, {
					text: message.text,
					parsedNodes: parsedAst,
					author: fromUser,
					nyaize: 'respect',
					enableEmojiMenu: true,
					enableEmojiMenuReaction: true,
					className: '_selectable',
				}),
			),
			mediaFiles.length > 0 && h(PakkiMediaList, {
				mediaList: mediaFiles,
				user: fromUser,
			}),
		),
	),
	),
	urls.map((url) => h('div', { key: url, className: styles.messageUrlPreview },
		h(PakkiUrlPreview, { url }),
	)),
	h('div', { className: styles.messageFooter },
		h('button', {
			type: 'button',
			className: cx('_textButton', styles.messageMenuBtn),
			'aria-label': pakkiI18n.ts.menu,
			'data-testid': 'chat-message-menu',
			onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => showMenu(ev, false),
		}, h('i', { className: 'ti ti-dots-circle-horizontal' })),
		h('span', { className: styles.messageTime }, h(PakkiTime, { time: message.createdAt })),
		isSearchResult && toRoom != null && toRoomId != null && h('a', {
			href: `/chat/room/${toRoomId}`,
			className: '_link',
			onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigateTo(ev, `/chat/room/${toRoomId}`),
		}, toRoom.name),
		isSearchResult && toUser != null && toUserId != null && isMe && h('a', {
			href: `/chat/user/${toUserId}`,
			className: '_link',
			onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigateTo(ev, `/chat/user/${toUserId}`),
		}, `@${toUser.username}`),
	),
	reactions.length > 0 && h('div', { className: styles.messageReactions },
		reactions.map((record, idx) => {
			const reactionUser = record.user;
			const isMine = viewerId != null && reactionUser?.id === viewerId;
			const normalizedKey = record.reaction.replace(/^:|:$/g, '');
			return h('button', {
				key: `${record.reaction}:${reactionUser?.id ?? idx}`,
				type: 'button',
				className: cx('_button', styles.reactionChip, isMine && styles.reactionChipMine),
				'data-pakki-chat-reaction': record.reaction,
				onClick: () => handleReactionChipClick(record),
			},
			reactionUser && !reactionUser.id.startsWith('unknown-peer:') && h(PakkiAvatar, {
				user: reactionUser,
				link: false,
				className: styles.reactionAvatar,
			}),
			h(PakkiReactionIcon, {
				withTooltip: true,
				reaction: normalizeLocalReaction(record.reaction),
				emojiUrl: reactionEmojis?.[normalizedKey],
				noStyle: true,
				className: styles.reactionIcon,
			}),
			);
		}),
	),
	),
	);
}
