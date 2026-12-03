/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { DataSource } from 'typeorm';
import { describe, expect, test } from 'vitest';
import {
	excludeFederatedDirectMessages,
	getSpecifiedOtherRecipientIds,
	isFederatedDirectMessageNote,
} from './is-direct-message-note.js';

describe('is-direct-message-note', () => {
	test('extracts unique recipient IDs excluding the note author', () => {
		expect(getSpecifiedOtherRecipientIds({
			userId: 'u-author',
			visibleUserIds: ['u-author', 'u-peer', 'u-peer', 'u-third'],
		})).toEqual(['u-peer', 'u-third']);
	});

	test('detects strictly 1-on-1 federated direct message notes and spares multi-user or local notes', () => {
		expect(isFederatedDirectMessageNote({
			visibility: 'specified',
			userId: 'remote-carol',
			userHost: 'remote.example',
			visibleUserIds: ['local-alice'],
		})).toBe(true);

		expect(isFederatedDirectMessageNote({
			visibility: 'specified',
			userId: 'local-alice',
			userHost: null,
			visibleUserIds: ['remote-carol'],
		}, [
			{ id: 'remote-carol', host: 'remote.example' },
		])).toBe(true);

		expect(isFederatedDirectMessageNote({
			visibility: 'specified',
			userId: 'local-alice',
			userHost: null,
			visibleUserIds: ['local-bob'],
		}, [
			{ id: 'local-bob', host: null },
		])).toBe(false);

		expect(isFederatedDirectMessageNote({
			visibility: 'specified',
			userId: 'remote-carol',
			userHost: 'remote.example',
			visibleUserIds: ['local-alice', 'remote-dave'],
		})).toBe(false);

		expect(isFederatedDirectMessageNote({
			visibility: 'public',
			userId: 'remote-carol',
			userHost: 'remote.example',
			visibleUserIds: ['local-alice'],
		})).toBe(false);
	});

	test('appends SQL filter excluding 1-on-1 federated direct messages while preserving other visibility notes', () => {
		const query = new DataSource({ type: 'postgres' }).createQueryBuilder().select('note.*').from('note', 'note');
		excludeFederatedDirectMessages(query);
		const [sql] = query.getQueryAndParameters();

		expect(sql).toContain("note.visibility != 'specified'");
		expect(sql).toContain('cardinality(array_remove(note.visibleUserIds, note.userId)) != 1');
		expect(sql).toContain('note.userHost IS NULL');
		expect(sql).toContain('NOT EXISTS (SELECT 1 FROM "user" "dm_peer"');
	});
});
