/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { MfmService } from '@/core/MfmService.js';
import type { Config } from '@/config.js';
import type { MiChannel, MiNote } from '@/models/_.js';
import { ApMfmService } from './ApMfmService.js';
import { ApRendererService } from './ApRendererService.js';

function createRenderer(options: {
	channel?: Partial<MiChannel> | null;
	renote?: Partial<MiNote> | null;
} = {}) {
	const config = { url: 'https://pari.cafe', host: 'pari.cafe' } as Config;
	const mfmService = new MfmService(config);
	const apMfmService = new ApMfmService(mfmService);
	const channelRow = options.channel === null
		? null
		: {
			id: 'ch1',
			name: 'Coffee Club',
			federationEnabled: true,
			handle: 'ch_coffee',
			isArchived: false,
			allowRenoteToExternal: true,
			...options.channel,
		};

	const notesRepository = {
		findOneBy: vi.fn(async ({ id }: { id: string }) => {
			if (options.renote && id === options.renote.id) return options.renote;
			return null;
		}),
	};
	const channelsRepository = {
		findOne: vi.fn(async () => channelRow),
	};

	const renderer = new ApRendererService(
		config,
		{ iconUrl: null, bannerUrl: null } as never,
		{ findBy: vi.fn().mockResolvedValue([]), exists: vi.fn().mockResolvedValue(false) } as never,
		{} as never,
		notesRepository as never,
		{ findBy: vi.fn().mockResolvedValue([]) } as never,
		{ findOneBy: vi.fn().mockResolvedValue(null) } as never,
		{ localEmojisCache: { fetch: vi.fn().mockResolvedValue(new Map()) } } as never,
		{ genLocalUserUri: (id: string) => `https://pari.cafe/users/${id}` } as never,
		{} as never,
		{} as never,
		{} as never,
		apMfmService,
		mfmService,
		{ parse: () => ({ date: new Date('2026-12-17T00:00:00.000Z') }) } as never,
		{} as never,
		channelsRepository as never,
	);

	return { renderer, apMfmService };
}

function makeNote(overrides: Partial<MiNote> = {}): MiNote {
	return {
		id: 'note1',
		userId: 'user1',
		channelId: 'ch1',
		replyId: null,
		renoteId: null,
		text: 'Pour-over morning',
		cw: null,
		visibility: 'public',
		localOnly: false,
		fileIds: [],
		mentions: [],
		mentionedRemoteUsers: '[]',
		tags: [],
		emojis: [],
		hasPoll: false,
		updatedAt: null,
		...overrides,
	} as unknown as MiNote;
}

describe('ApRendererService.renderNote federated channel footer', () => {
	test('appends "📺 @ch_<slug>@<host>" without channel name at the very end of HTML and MFM payloads', async () => {
		const { renderer, apMfmService } = createRenderer({
			renote: { id: 'q1', uri: 'https://remote.example/notes/q1' },
		});
		const rendered = await renderer.renderNote(makeNote({ renoteId: 'q1' }), false);

		expect(rendered._misskey_content).toBe('Pour-over morning\n\n📺 @ch_coffee@pari.cafe');
		expect(rendered.source).toEqual({
			content: 'Pour-over morning\n\n📺 @ch_coffee@pari.cafe',
			mediaType: 'text/x.misskeymarkdown',
		});
		expect(rendered.content).toBe(
			'Pour-over morning<br><br>'
			+ '<span class="quote-inline">RE: <a href="https://remote.example/notes/q1">https://remote.example/notes/q1</a></span><br><br>'
			+ '<span class="channel-inline">📺 <span class="h-card"><a href="https://pari.cafe/channels/ch1" class="u-url mention">@<span>ch_coffee@pari.cafe</span></a></span></span>',
		);
		expect(rendered.content).not.toContain('Coffee Club');
		expect(apMfmService.htmlToMfm(rendered.content!, { tag: rendered.tag, hasQuote: true }))
			.toBe('Pour-over morning\n\n📺 @ch_coffee@pari.cafe');
		expect(rendered.audience).toBe('https://pari.cafe/channels/ch1');
		expect(rendered.tag).toContainEqual({
			type: 'Mention',
			href: 'https://pari.cafe/channels/ch1',
			name: '@ch_coffee@pari.cafe',
		});
	});

	test('renders clean footer without leading blank lines when channel note text is empty', async () => {
		const { renderer } = createRenderer();
		const rendered = await renderer.renderNote(makeNote({ text: null, visibility: 'home' }), false);

		expect(rendered._misskey_content).toBe('📺 @ch_coffee@pari.cafe');
		expect(rendered.content).toBe(
			'<span class="channel-inline">📺 <span class="h-card"><a href="https://pari.cafe/channels/ch1" class="u-url mention">@<span>ch_coffee@pari.cafe</span></a></span></span>',
		);
		expect(rendered.to).toContain('https://pari.cafe/channels/ch1');
		expect(rendered.to).not.toContain('https://pari.cafe/users/user1/followers');
	});

	test('skips duplicate footer when note already mentions the channel handle, but not on matching email domain', async () => {
		const { renderer } = createRenderer();

		const withMention = await renderer.renderNote(makeNote({ text: 'Hello @ch_coffee everyone' }), false);
		expect(withMention.content).not.toContain('channel-inline');

		const withEmail = await renderer.renderNote(makeNote({ text: 'Mail info@ch_coffee.org please' }), false);
		expect(withEmail._misskey_content).toBe('Mail info@ch_coffee.org please\n\n📺 @ch_coffee@pari.cafe');
	});

	test('omits channel footer and audience when channel federation or external renote is disabled', async () => {
		const nonFed = createRenderer({ channel: { federationEnabled: false } });
		const r1 = await nonFed.renderer.renderNote(makeNote(), false);
		expect(r1.audience).toBeUndefined();
		expect(r1.content).toBe('Pour-over morning');

		const noExternal = createRenderer({ channel: { allowRenoteToExternal: false } });
		const r2 = await noExternal.renderer.renderNote(makeNote(), false);
		expect(r2.audience).toBeUndefined();
		expect(r2.content).toBe('Pour-over morning');
	});
});
