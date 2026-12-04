/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { compileTheme, getPakkiTheme } from '@/core/palette.js';
import { createPakkiProfileFromExisting, isPakkiLockedPrefKey } from '@/core/pakki-locks.js';
import { parsePakkiRoute } from '@/core/router.js';
import {
	applyNoteUpdatedEvent,
	clearEntityStore,
	getNoteEntity,
	ingestNote,
	subscribeNoteEntity,
} from '@/core/entity-store.js';

describe('pakki core foundations', () => {
	beforeEach(() => {
		clearEntityStore();
	});

	it('compiles monochrome light and dark contrast themes cleanly', () => {
		const lightMed = compileTheme(getPakkiTheme(false, 'medium'));
		expect(lightMed.bg).toBe('rgb(248, 248, 250)');
		expect(lightMed.panel).toBe('rgb(239, 239, 243)');
		expect(lightMed.panelBorder).toBe('none');

		const darkHigh = compileTheme(getPakkiTheme(true, 'high'));
		expect(darkHigh.bg).toBe('rgb(0, 0, 0)');
		expect(darkHigh.panel).toBe('rgb(20, 20, 22)');
	});

	it('enforces pakki lock policy defaults on cloned profile', () => {
		expect(isPakkiLockedPrefKey('instanceTicker')).toBe(true);
		const profile = createPakkiProfileFromExisting(null);
		expect(profile.preferences.instanceTicker[0][1]).toBe('none');
		expect(profile.preferences.squareAvatars[0][1]).toBe(true);
		expect(profile.preferences.collapseRenotes[0][1]).toBe(true);
	});

	it('updates normalized notes in O(1) without touching unrelated note listeners', () => {
		const noteA = { id: 'n1', userId: 'u1', reactions: { '👍': 1 }, text: 'hello', createdAt: '2026-01-01T00:00:00Z', visibility: 'public', localOnly: false, reactionEmojis: {}, renoteCount: 0, repliesCount: 0 } as never;
		const noteB = { id: 'n2', userId: 'u1', reactions: {}, text: 'world', createdAt: '2026-01-01T00:00:00Z', visibility: 'public', localOnly: false, reactionEmojis: {}, renoteCount: 0, repliesCount: 0 } as never;
		ingestNote(noteA);
		ingestNote(noteB);

		let callsA = 0;
		let callsB = 0;
		const unsubA = subscribeNoteEntity('n1', () => { callsA++; });
		const unsubB = subscribeNoteEntity('n2', () => { callsB++; });

		applyNoteUpdatedEvent({ id: 'n1', type: 'reacted', body: { reaction: '👍', userId: 'u2' } }, 'u1');
		expect(callsA).toBe(1);
		expect(callsB).toBe(0);
		expect(getNoteEntity('n1')?.reactions['👍']).toBe(2);

		unsubA();
		unsubB();
	});

	it('routes Pakki native views and falls back to 404 for unknown paths', () => {
		expect(parsePakkiRoute('/').name).toBe('timeline');
		expect(parsePakkiRoute('/notes/rootMulti').name).toBe('note');
		expect(parsePakkiRoute('/@alice').name).toBe('profile');
		expect(parsePakkiRoute('/@alice/pages/pakki-design-notes').name).toBe('pages');
		expect(parsePakkiRoute('/chat/user/u-bob').name).toBe('chat');
		expect(parsePakkiRoute('/settings').name).toBe('settings');
		expect(parsePakkiRoute('/admin/overview').name).toBe('admin');
		expect(parsePakkiRoute('/definitely-nonexistent-page').name).toBe('notFound');
	});
});
