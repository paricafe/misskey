/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
	applyFederatedReactionUpdate,
	canAccessDirectMessages,
	canDirectMessageUser,
	formatFederatedDirectMessageText,
	getDirectMessageTransport,
	getFederatedDirectMessagePeerId,
	isDirectMessageNoteWithPeer,
	isFederatedDmRead,
	markFederatedDmRead,
	noteToUnifiedMessage,
	stripLeadingDirectMention,
} from '@/utility/direct-message.js';

const mockStorage = new Map<string, string>();

vi.mock('@/local-storage.js', () => ({
	miLocalStorage: {
		getItem: (key: string) => mockStorage.get(key) ?? null,
		setItem: (key: string, value: string) => {
			mockStorage.set(key, value);
		},
		removeItem: (key: string) => {
			mockStorage.delete(key);
		},
	},
}));

const me = {
	id: 'me-1',
	username: 'alice',
	host: null,
	name: 'Alice',
	avatarUrl: 'https://example.com/a.png',
	policies: { chatAvailability: 'available' },
} as never;

const localBob = {
	id: 'local-2',
	username: 'bob',
	host: null,
	name: 'Bob',
	avatarUrl: 'https://example.com/b.png',
	canChat: true,
} as never;

const remoteCarol = {
	id: 'remote-3',
	username: 'carol',
	host: 'remote.example',
	name: 'Carol',
	avatarUrl: 'https://remote.example/c.png',
} as never;

describe('direct-message utility', () => {
	beforeEach(() => {
		mockStorage.clear();
	});

	test('selects internal chat for local users and federated transport for remote users', () => {
		expect(getDirectMessageTransport(localBob)).toBe('chat');
		expect(getDirectMessageTransport(remoteCarol)).toBe('federated');

		expect(canDirectMessageUser(me, me, 'all')).toBe(false);
		expect(canDirectMessageUser(localBob, me, 'all')).toBe(true);
		expect(canDirectMessageUser({ ...(localBob as Record<string, unknown>), canChat: false } as never, me, 'all')).toBe(false);
		expect(canDirectMessageUser(remoteCarol, me, 'all')).toBe(true);
		expect(canDirectMessageUser(remoteCarol, me, 'none')).toBe(false);

		const chatDisabledMe = { id: 'me-1', policies: { chatAvailability: 'unavailable' } } as never;
		expect(canAccessDirectMessages(chatDisabledMe, 'all')).toBe(true);
		expect(canAccessDirectMessages(chatDisabledMe, 'none')).toBe(false);
		expect(canDirectMessageUser(remoteCarol, chatDisabledMe, 'all')).toBe(true);
		expect(canDirectMessageUser(localBob, chatDisabledMe, 'all')).toBe(false);
	});

	test('extracts strict 1-on-1 federated peer ID and rejects group specified notes', () => {
		expect(getFederatedDirectMessagePeerId({
			visibility: 'public',
			userId: 'me-1',
			visibleUserIds: ['remote-3'],
		}, 'me-1')).toBeNull();

		expect(getFederatedDirectMessagePeerId({
			visibility: 'specified',
			userId: 'me-1',
			visibleUserIds: ['remote-3', 'me-1'],
		}, 'me-1')).toBe('remote-3');

		expect(getFederatedDirectMessagePeerId({
			visibility: 'specified',
			userId: 'remote-3',
			visibleUserIds: ['remote-3', 'me-1'],
		}, 'me-1')).toBe('remote-3');

		expect(getFederatedDirectMessagePeerId({
			visibility: 'specified',
			userId: 'remote-3',
			visibleUserIds: ['me-1', 'other-9'],
		}, 'me-1')).toBeNull();

		expect(isDirectMessageNoteWithPeer({
			visibility: 'specified',
			userId: 'remote-3',
			visibleUserIds: ['me-1'],
		}, 'me-1', 'remote-3')).toBe(true);
	});

	test('formats outgoing mentions and strips leading direct mentions cleanly', () => {
		expect(formatFederatedDirectMessageText('hello there', remoteCarol)).toBe('@carol@remote.example hello there');
		expect(formatFederatedDirectMessageText('@Carol@remote.example already tagged', remoteCarol)).toBe('@Carol@remote.example already tagged');
		expect(formatFederatedDirectMessageText('@carol partial match', remoteCarol)).toBe('@carol@remote.example @carol partial match');
		expect(formatFederatedDirectMessageText('   ', remoteCarol)).toBe('@carol@remote.example');

		expect(stripLeadingDirectMention('@carol@remote.example hello\nworld', remoteCarol)).toBe('hello\nworld');
		expect(stripLeadingDirectMention('@alice@local.example ping', me)).toBe('ping');
		expect(stripLeadingDirectMention('@someone_else ping', me)).toBe('@someone_else ping');
	});

	test('converts federated Note to UnifiedChatMessage with stripped mention, files, and reactions', () => {
		const note = {
			id: 'note-1',
			createdAt: '2026-01-01T00:00:00.000Z',
			userId: 'remote-3',
			user: remoteCarol,
			text: '@alice@local.example hey',
			visibility: 'specified',
			visibleUserIds: ['me-1'],
			files: [{ id: 'f1', name: 'pic.png', type: 'image/png', url: 'https://example.com/pic.png' }],
			reactions: { '❤️': 2, '👍': 1 },
			myReaction: '❤️',
			reactionEmojis: {},
		} as never;

		const unified = noteToUnifiedMessage(note, me, remoteCarol);
		expect(unified.transport).toBe('federated');
		expect(unified.text).toBe('hey');
		expect(unified.file?.id).toBe('f1');
		expect(unified.noteFiles).toHaveLength(1);
		expect(unified.reactions).toHaveLength(3);
		expect(unified.reactions.filter((r) => r.user.id === 'me-1')).toHaveLength(1);

		const reacted = applyFederatedReactionUpdate(unified, me, '🎉', true);
		expect(reacted.reactions.some((r) => r.user.id === 'me-1' && r.reaction === '🎉')).toBe(true);
		expect(reacted.reactions.some((r) => r.user.id === 'me-1' && r.reaction === '❤️')).toBe(false);

		const unreacted = applyFederatedReactionUpdate(reacted, me, '🎉', false);
		expect(unreacted.reactions.some((r) => r.user.id === 'me-1')).toBe(false);
	});

	test('persists federated DM read timestamps monotonically', () => {
		expect(isFederatedDmRead('remote-3', '2026-01-01T00:00:00.000Z')).toBe(false);
		markFederatedDmRead('remote-3', '2026-01-01T00:05:00.000Z');
		expect(isFederatedDmRead('remote-3', '2026-01-01T00:00:00.000Z')).toBe(true);
		expect(isFederatedDmRead('remote-3', '2026-01-01T00:06:00.000Z')).toBe(false);
		markFederatedDmRead('remote-3', '2026-01-01T00:01:00.000Z');
		expect(isFederatedDmRead('remote-3', '2026-01-01T00:04:00.000Z')).toBe(true);
	});
});
