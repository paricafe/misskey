/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { createPakkiProfileFromExisting, isPakkiLockedPrefKey } from '@pakki/core/pakki-locks.js';
import { getPakkiTheme } from '@pakki/core/pakki-palette.js';
import { compileTheme } from '@/core/theme-compiler.js';
import {
	applyNoteUpdatedEvent,
	clearEntityStore,
	getNoteEntity,
	ingestNote,
	subscribeNoteEntity,
} from '@/core/entity-store.js';
import {
	getServerContextClip,
	getServerContextNote,
	getServerContextUser,
	normalizeUiMode,
} from '@/core/session.js';
import { isWideAreaRoutePath } from '@/core/router.js';

describe('pakki-standalone core foundations', () => {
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

	it('updates normalized notes without touching unrelated note listeners', () => {
		const noteA = {
			id: 'n1',
			userId: 'u1',
			reactions: { '👍': 1 },
			text: 'hello',
			createdAt: '2026-01-01T00:00:00Z',
			visibility: 'public',
			localOnly: false,
			reactionEmojis: {},
			renoteCount: 0,
			repliesCount: 0,
		} as never;
		const noteB = {
			id: 'n2',
			userId: 'u1',
			reactions: {},
			text: 'world',
			createdAt: '2026-01-01T00:00:00Z',
			visibility: 'public',
			localOnly: false,
			reactionEmojis: {},
			renoteCount: 0,
			repliesCount: 0,
		} as never;
		ingestNote(noteA);
		ingestNote(noteB);

		let callsA = 0;
		let callsB = 0;
		const unsubA = subscribeNoteEntity('n1', () => {
			callsA++;
		});
		const unsubB = subscribeNoteEntity('n2', () => {
			callsB++;
		});

		applyNoteUpdatedEvent({ id: 'n1', type: 'reacted', body: { reaction: '👍', userId: 'u2' } }, 'u1');
		expect(callsA).toBe(1);
		expect(callsB).toBe(0);
		expect(getNoteEntity('n1')?.reactions['👍']).toBe(2);

		unsubA();
		unsubB();
	});

	it('normalizes UI modes including legacy pakki-standalone and classifies wide routes', () => {
		expect(normalizeUiMode(null)).toBe('default');
		expect(normalizeUiMode('default')).toBe('default');
		expect(normalizeUiMode('deck')).toBe('deck');
		expect(normalizeUiMode('pakki')).toBe('pakki');
		expect(normalizeUiMode('pakki-standalone')).toBe('pakki');

		expect(isWideAreaRoutePath('/')).toBe(false);
		expect(isWideAreaRoutePath('/admin/users')).toBe(true);
		expect(isWideAreaRoutePath('/scratchpad')).toBe(true);
	});

	it('reads server context entities from #misskey_clientCtx', () => {
		const script = window.document.createElement('script');
		script.id = 'misskey_clientCtx';
		script.type = 'application/json';
		script.textContent = JSON.stringify({
			note: { id: 'ctx-note-1', text: 'from server' },
			user: { id: 'ctx-user-1', username: 'Alice', host: null },
			clip: { id: 'ctx-clip-1', name: 'Clips' },
		});
		window.document.body.appendChild(script);
		try {
			expect(getServerContextNote('ctx-note-1')?.text).toBe('from server');
			expect(getServerContextUser('alice', null)?.id).toBe('ctx-user-1');
			expect(getServerContextClip('ctx-clip-1')?.name).toBe('Clips');
		} finally {
			script.remove();
		}
	});
});
