/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import {
	getDirectMessageChatPath,
	getDirectMessageNotificationTag,
	shouldSuppressDirectMessagePush,
} from '../../../sw/src/scripts/direct-message.js';

describe('SW direct-message push suppression and multi-account tag isolation', () => {
	const note = {
		userId: 'peerX',
		visibility: 'specified',
		visibleUserIds: ['acctB'],
		channelId: null,
	};

	test('scopes notification tags by recipient account ID to avoid cross-account collisions', () => {
		const pathA = getDirectMessageChatPath({ ...note, visibleUserIds: ['acctA'] }, 'acctA');
		const pathB = getDirectMessageChatPath(note, 'acctB');
		expect(pathA).toBe('/chat/user/peerX');
		expect(pathB).toBe('/chat/user/peerX');

		const tagA = getDirectMessageNotificationTag('acctA', pathA);
		const tagB = getDirectMessageNotificationTag('acctB', pathB);
		expect(tagA).toBe('chat:direct:acctA:/chat/user/peerX');
		expect(tagB).toBe('chat:direct:acctB:/chat/user/peerX');
		expect(tagA).not.toBe(tagB);
	});

	test('suppresses push only when a single stored account matches recipient and a visible window is on the exact DM path', () => {
		const visiblePeerWindow = [{ visibilityState: 'visible', url: 'https://pari.cafe/chat/user/peerX/' }];
		const hiddenPeerWindow = [{ visibilityState: 'hidden', url: 'https://pari.cafe/chat/user/peerX' }];
		const otherPathWindow = [{ visibilityState: 'visible', url: 'https://pari.cafe/' }];

		// Single matching account viewing active DM -> suppress
		expect(shouldSuppressDirectMessagePush(note, 'acctB', visiblePeerWindow, ['acctB'])).toBe(true);
		// Hidden window or other route -> do not suppress
		expect(shouldSuppressDirectMessagePush(note, 'acctB', hiddenPeerWindow, ['acctB'])).toBe(false);
		expect(shouldSuppressDirectMessagePush(note, 'acctB', otherPathWindow, ['acctB'])).toBe(false);
		// Multi-account browser (acctA and acctB both signed in) -> cannot confirm active tab owner, do not suppress
		expect(shouldSuppressDirectMessagePush(note, 'acctB', visiblePeerWindow, ['acctA', 'acctB'])).toBe(false);
		// Stored account mismatch or empty -> do not suppress
		expect(shouldSuppressDirectMessagePush(note, 'acctB', visiblePeerWindow, ['acctA'])).toBe(false);
		expect(shouldSuppressDirectMessagePush(note, 'acctB', visiblePeerWindow, [])).toBe(false);
	});
});
