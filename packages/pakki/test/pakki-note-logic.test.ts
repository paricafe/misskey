/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, it } from 'vitest';
import {
	checkPakkiWordMute,
	testPakkiWordMute,
	decodeBlurhashPixels,
	extractPakkiPreviewUrls,
	formatPakkiBytes,
	getPakkiMediaType,
	isPakkiPreviewableMime,
	shouldCollapsePakkiNote,
	shouldHidePakkiFileByDefault,
	transformPakkiPlayerUrl,
} from '../src/note/index.js';
import type * as Misskey from 'misskey-js';

function makeUser(overrides: Partial<Misskey.entities.UserLite> = {}): Misskey.entities.UserLite {
	return {
		id: 'u1',
		username: 'alice',
		name: 'Alice',
		host: null,
		avatarUrl: '/avatar.png',
		avatarBlurhash: null,
		avatarDecorations: [],
		emojis: {},
		onlineStatus: 'online',
		...overrides,
	};
}

function makeNote(overrides: Partial<Misskey.entities.Note> = {}): Misskey.entities.Note {
	return {
		id: 'n1',
		createdAt: '2026-01-01T00:00:00.000Z',
		text: 'hello',
		userId: 'u1',
		user: makeUser(),
		visibility: 'public',
		reactionAcceptance: null,
		reactionEmojis: {},
		reactions: {},
		reactionCount: 0,
		renoteCount: 0,
		repliesCount: 0,
		...overrides,
	};
}

describe('Batch 1.4 note sub-blocks pure logic', () => {
	it('formats byte sizes matching Misskey filter semantics', () => {
		expect(formatPakkiBytes(null)).toBe('?');
		expect(formatPakkiBytes(0)).toBe('0');
		expect(formatPakkiBytes(512)).toBe('512B');
		expect(formatPakkiBytes(1536, 1)).toBe('1.5KB');
		expect(formatPakkiBytes(1024 * 1024)).toBe('1MB');
		expect(formatPakkiBytes(-2048)).toBe('-2KB');
	});

	it('classifies previewable MIME types and media categories', () => {
		expect(isPakkiPreviewableMime('image/png')).toBe(true);
		expect(isPakkiPreviewableMime('image/svg+xml')).toBe(true);
		expect(isPakkiPreviewableMime('video/mp4; codecs="avc1"')).toBe(true);
		expect(isPakkiPreviewableMime('audio/mpeg')).toBe(true);
		expect(isPakkiPreviewableMime('application/pdf')).toBe(false);
		expect(isPakkiPreviewableMime('application/x-unknown-binary')).toBe(false);

		expect(getPakkiMediaType({ type: 'image/webp' })).toBe('image');
		expect(getPakkiMediaType({ type: 'video/mp4' })).toBe('video');
		expect(getPakkiMediaType({ type: 'audio/ogg' })).toBe('audio');
		expect(getPakkiMediaType({ type: 'application/zip' })).toBe('unknown');
	});

	it('respects NSFW and dataSaver visibility rules for attached files', () => {
		const normal = { isSensitive: false };
		const sensitive = { isSensitive: true };

		expect(shouldHidePakkiFileByDefault(normal, null)).toBe(false);
		expect(shouldHidePakkiFileByDefault(sensitive, null)).toBe(true);
		expect(shouldHidePakkiFileByDefault(sensitive, { nsfw: 'ignore' })).toBe(false);
		expect(shouldHidePakkiFileByDefault(normal, { nsfw: 'force' })).toBe(true);
		expect(shouldHidePakkiFileByDefault(normal, { dataSaverMedia: true })).toBe(true);
		expect(shouldHidePakkiFileByDefault(normal, { dataSaverMedia: true }, true)).toBe(false);
	});

	it('evaluates note collapse rules for long text, scaled MFM, many files, and CW notes', () => {
		expect(shouldCollapsePakkiNote(makeNote({ text: 'short' }), [])).toBe(false);
		expect(shouldCollapsePakkiNote(makeNote({ cw: 'spoiler', text: 'a'.repeat(600) }), [])).toBe(false);
		expect(shouldCollapsePakkiNote(makeNote({ text: 'a'.repeat(501) }), [])).toBe(true);
		expect(shouldCollapsePakkiNote(makeNote({ text: '1\n2\n3\n4\n5\n6\n7\n8\n9\n10' }), [])).toBe(true);
		expect(shouldCollapsePakkiNote(makeNote({ text: '$[x2 big]' }), [])).toBe(true);
		expect(shouldCollapsePakkiNote(makeNote({ text: 'ok' }), ['a', 'b', 'c', 'd'])).toBe(true);
	});

	it('matches muted keywords and regexes while exempting self notes', () => {
		const me = makeUser({ id: 'me' });
		const otherNote = makeNote({
			id: 'other',
			userId: 'other-user',
			cw: 'warning badge',
			text: 'Contains Spoiler Token',
		});
		const selfNote = makeNote({
			id: 'mine',
			userId: 'me',
			text: 'Contains Spoiler Token',
		});

		expect(checkPakkiWordMute(selfNote, me, [['Spoiler']])).toBe(false);
		expect(checkPakkiWordMute(otherNote, me, [])).toBe(false);
		expect(checkPakkiWordMute(otherNote, me, [['warning', 'Spoiler']])).toEqual([['warning', 'Spoiler']]);
		expect(checkPakkiWordMute(otherNote, me, [['missing', 'Spoiler']])).toBe(false);
		expect(checkPakkiWordMute(otherNote, me, ['/spoiler\\s+token/i'])).toEqual(['/spoiler\\s+token/i']);
		expect(checkPakkiWordMute(otherNote, me, ['[broken-not-regex'])).toBe(false);
		expect(testPakkiWordMute(selfNote, me, [['Spoiler']])).toBe(false);
		expect(testPakkiWordMute(otherNote, me, [['warning', 'Spoiler']])).toBe(true);
		expect(testPakkiWordMute(otherNote, me, ['/spoiler\\s+token/gi'])).toBe(true);
		expect(testPakkiWordMute(otherNote, me, ['/spoiler\\s+token/gi'])).toBe(true);
		expect(checkPakkiWordMute(otherNote, null, [['Spoiler']])).toEqual([['Spoiler']]);
	});

	it('transforms YouTube & Twitch player URLs and rejects unsafe protocols', () => {
		const yt = transformPakkiPlayerUrl('https://www.youtube.com/embed/abc', { autoplay: true });
		expect(yt).toContain('autoplay=1');
		expect(yt).toContain('auto_play=1');

		const twitch = transformPakkiPlayerUrl('https://player.twitch.tv/?channel=demo', {
			parentHost: 'misskey.test',
			autoplay: false,
		});
		const twitchUrl = new URL(twitch);
		expect(twitchUrl.searchParams.get('parent')).toBe('misskey.test');
		expect(twitchUrl.searchParams.get('autoplay')).toBe('false');
		expect(twitchUrl.searchParams.has('allowfullscreen')).toBe(true);

		expect(() => transformPakkiPlayerUrl('javascript:alert(1)')).toThrow('Invalid protocol');
	});

	it('extracts unique preview URLs while skipping silent links and decodes BlurHash pixels', () => {
		const urls = extractPakkiPreviewUrls(
			'Check https://example.com/a and [shown](https://example.com/b) and ?[silent](https://example.com/silent) and https://example.com/a',
		);
		expect(urls).toEqual(['https://example.com/a', 'https://example.com/b']);
		expect(extractPakkiPreviewUrls(null)).toEqual([]);

		const decoded = decodeBlurhashPixels('LEHV6nWB2yk8pyo0adR*.7kCMdnj', 8, 6);
		expect(decoded).not.toBeNull();
		expect(decoded!.length).toBe(8 * 6 * 4);
		expect(decodeBlurhashPixels('bad', 8, 6)).toBeNull();
	});
});
