/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { registerPakkiReactRoute } from '../../core/route-registry.js';
import { h } from '../../shell/h.js';
import { PakkiChatListPage } from './PakkiChatListPage.js';
import { PakkiChatRoomPage } from './PakkiChatRoomPage.js';
import { parsePakkiChatRoute } from './pakki-chat-types.js';

export * from './pakki-chat-types.js';
export * from './PakkiChatMessageItem.js';
export * from './PakkiChatListPage.js';
export * from './PakkiChatRoomPage.js';

export type PakkiChatRoutePageProps = {
	fullPath?: string;
	onNavigate?: (path: string) => void;
};

export function PakkiChatRoutePage({ fullPath, onNavigate }: PakkiChatRoutePageProps) {
	const snapshot = useOptionalPakkiSnapshot();
	const parsed = parsePakkiChatRoute(fullPath ?? snapshot?.fullPath ?? '/chat');
	if (!parsed || parsed.kind === 'list') {
		return h(PakkiChatListPage, { onNavigate });
	}
	if (parsed.mode === 'user') return h(PakkiChatRoomPage, { userId: parsed.userId, onNavigate });
	if (parsed.mode === 'direct') return h(PakkiChatRoomPage, { participants: parsed.participants, onNavigate });
	if (parsed.mode === 'room') return h(PakkiChatRoomPage, { roomId: parsed.roomId, onNavigate });
	return h(PakkiChatRoomPage, { messageId: parsed.messageId, onNavigate });
}

export function registerPakkiChatRoutes(onNavigate?: (path: string) => void): () => void {
	const disposeList = registerPakkiReactRoute({
		id: 'pakki-chat-list',
		match: (normalizedPath) => (normalizedPath === '/chat' ? {} : null),
		render: () => h(PakkiChatListPage, { onNavigate }),
	});
	const disposeUser = registerPakkiReactRoute({
		id: 'pakki-chat-user',
		match: (normalizedPath) => {
			const parsed = parsePakkiChatRoute(normalizedPath);
			return parsed?.kind === 'room' && parsed.mode === 'user' ? { userId: parsed.userId } : null;
		},
		render: (params) => h(PakkiChatRoomPage, { userId: params.userId, onNavigate }),
	});
	const disposeDirect = registerPakkiReactRoute({
		id: 'pakki-chat-direct',
		match: (normalizedPath) => {
			const parsed = parsePakkiChatRoute(normalizedPath);
			return parsed?.kind === 'room' && parsed.mode === 'direct' ? { participants: parsed.participants } : null;
		},
		render: (params) => h(PakkiChatRoomPage, { participants: params.participants, onNavigate }),
	});
	const disposeRoom = registerPakkiReactRoute({
		id: 'pakki-chat-room',
		match: (normalizedPath) => {
			const parsed = parsePakkiChatRoute(normalizedPath);
			return parsed?.kind === 'room' && parsed.mode === 'room' ? { roomId: parsed.roomId } : null;
		},
		render: (params) => h(PakkiChatRoomPage, { roomId: params.roomId, onNavigate }),
	});
	const disposeMessages = registerPakkiReactRoute({
		id: 'pakki-chat-messages',
		match: (normalizedPath) => {
			const parsed = parsePakkiChatRoute(normalizedPath);
			return parsed?.kind === 'room' && parsed.mode === 'messages' ? { messageId: parsed.messageId } : null;
		},
		render: (params) => h(PakkiChatRoomPage, { messageId: params.messageId, onNavigate }),
	});
	return () => {
		disposeList();
		disposeUser();
		disposeDirect();
		disposeRoom();
		disposeMessages();
	};
}
