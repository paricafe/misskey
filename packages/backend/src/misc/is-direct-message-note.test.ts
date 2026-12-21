/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { DataSource } from 'typeorm';
import { describe, expect, test } from 'vitest';
import {
	canTokenReadDirectMessages,
	excludeDirectMessages,
	getDirectMessageConversationKey,
	getDirectMessageParticipantIds,
	getSpecifiedOtherRecipientIds,
	isDirectMessageNote,
} from './is-direct-message-note.js';

describe('is-direct-message-note', () => {
	test('extracts unique recipient IDs and canonical participant IDs', () => {
		const note = {
			userId: 'u-author',
			visibleUserIds: ['u-author', 'u-peer', 'u-peer', 'u-third'],
		};
		expect(getSpecifiedOtherRecipientIds(note)).toEqual(['u-peer', 'u-third']);
		expect(getDirectMessageParticipantIds(note)).toEqual(['u-author', 'u-peer', 'u-third']);
	});

	test('computes deterministic 1-on-1 and multi-user conversation keys', () => {
		expect(getDirectMessageConversationKey({
			visibility: 'specified',
			userId: 'u-bob',
			visibleUserIds: ['u-alice'],
		}, 'u-alice')).toBe('fed:u-bob');

		expect(getDirectMessageConversationKey({
			visibility: 'specified',
			userId: 'u-carol',
			visibleUserIds: ['u-alice', 'u-bob'],
		}, 'u-alice')).toBe('fedGroup:u-alice,u-bob,u-carol');

		expect(getDirectMessageConversationKey({
			visibility: 'specified',
			userId: 'u-bob',
			visibleUserIds: ['u-carol'],
		}, 'u-alice')).toBeNull();

		expect(getDirectMessageConversationKey({
			visibility: 'public',
			userId: 'u-bob',
			visibleUserIds: ['u-alice'],
		}, 'u-alice')).toBeNull();
	});

	test('detects all 1-on-1 and multi-user specified DM notes while sparing self-only notes', () => {
		expect(isDirectMessageNote({
			visibility: 'specified',
			userId: 'remote-carol',
			visibleUserIds: ['local-alice'],
		})).toBe(true);

		expect(isDirectMessageNote({
			visibility: 'specified',
			userId: 'local-alice',
			visibleUserIds: ['local-bob'],
		})).toBe(true);

		expect(isDirectMessageNote({
			visibility: 'specified',
			userId: 'local-alice',
			visibleUserIds: ['local-bob', 'remote-carol'],
		})).toBe(true);

		expect(isDirectMessageNote({
			visibility: 'specified',
			userId: 'local-alice',
			visibleUserIds: [],
		})).toBe(false);

		expect(isDirectMessageNote({
			visibility: 'specified',
			userId: 'local-alice',
			visibleUserIds: ['local-bob'],
			channelId: 'ch-1',
		})).toBe(false);

		expect(isDirectMessageNote({
			visibility: 'public',
			userId: 'remote-carol',
			visibleUserIds: ['local-alice'],
		})).toBe(false);
	});

	test('appends SQL filter excluding direct message notes while preserving self-only and non-specified notes', () => {
		const query = new DataSource({ type: 'postgres' }).createQueryBuilder().select('note.*').from('note', 'note');
		excludeDirectMessages(query);
		const [sql] = query.getQueryAndParameters();

		expect(sql).toContain("note.visibility != 'specified'");
		expect(sql).toContain('note.channelId IS NOT NULL');
		expect(sql).toContain('cardinality(array_remove(note.visibleUserIds, note.userId)) = 0');
	});

	test('restricts direct message access for app tokens without read:account permission', () => {
		expect(canTokenReadDirectMessages(null)).toBe(true);
		expect(canTokenReadDirectMessages(undefined)).toBe(true);
		expect(canTokenReadDirectMessages({ permission: ['read:account'] })).toBe(true);
		expect(canTokenReadDirectMessages({ permission: ['write:notes', 'read:drive'] })).toBe(false);
		expect(canTokenReadDirectMessages({ permission: [] })).toBe(false);
	});
});
