/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { EventEmitter } from 'node:events';
import { describe, expect, test, vi } from 'vitest';
import type { MiAntenna } from '@/models/social-models.js';
import type { MiNote } from '@/models/Note.js';
import type { MiUser } from '@/models/User.js';
import { AntennaService, stripMentionsForAntenna } from './AntennaService.js';

function makeAntenna(overrides: Partial<MiAntenna> = {}): MiAntenna {
	return {
		id: 'antenna-1',
		userId: 'owner-1',
		name: 'Test',
		src: 'all',
		userListId: null,
		keywords: [['hello']],
		excludeKeywords: [],
		users: [],
		caseSensitive: false,
		localOnly: false,
		excludeBots: false,
		withReplies: true,
		withFile: false,
		hasUnreadNote: false,
		notify: false,
		lastUsedAt: new Date(),
		user: null,
		userList: null,
		...overrides,
	} as MiAntenna;
}

function makeNote(overrides: Partial<MiNote> = {}): MiNote {
	return {
		id: 'note-1',
		userId: 'author-1',
		userHost: null,
		visibility: 'public',
		text: 'Hello world',
		cw: null,
		replyId: null,
		renoteId: null,
		fileIds: [],
		localOnly: false,
		...overrides,
	} as MiNote;
}

function makeUser(overrides: Partial<MiUser> = {}): MiUser {
	return {
		id: 'author-1',
		username: 'alice',
		host: null,
		isBot: false,
		...overrides,
	} as MiUser;
}

function createService(antennas: MiAntenna[]) {
	const redisForSub = new EventEmitter();
	const exec = vi.fn().mockResolvedValue([]);
	const pipeline = vi.fn(() => ({ exec }));
	const antennasRepository = { findBy: vi.fn().mockResolvedValue(antennas) };
	const userListMembershipsRepository = {
		find: vi.fn().mockResolvedValue([]),
		findOneBy: vi.fn().mockResolvedValue(null),
	};
	const userFollowingsCache = { fetch: vi.fn().mockResolvedValue({}) };
	const fanoutTimelineService = { push: vi.fn() };
	const globalEventService = { publishAntennaStream: vi.fn(), publishMainStream: vi.fn() };
	const utilityService = { toPuny: (h: string) => h };

	const service = new AntennaService(
		{ pipeline } as never,
		redisForSub as never,
		antennasRepository as never,
		userListMembershipsRepository as never,
		{ userFollowingsCache } as never,
		utilityService as never,
		globalEventService as never,
		fanoutTimelineService as never,
	);

	return {
		service,
		exec,
		pipeline,
		userListMembershipsRepository,
		userFollowingsCache,
		fanoutTimelineService,
		globalEventService,
	};
}

describe('AntennaService', () => {
	test('batches list membership checks across 100 list antennas into a single SQL query', async () => {
		const antennas = Array.from({ length: 100 }, (_, i) => makeAntenna({
			id: `antenna-${i}`,
			src: 'list',
			userListId: i < 50 ? `list-${i}` : `list-${i - 50}`,
			keywords: [['hello']],
		}));
		const { service, userListMembershipsRepository, exec, fanoutTimelineService } = createService(antennas);
		userListMembershipsRepository.find.mockResolvedValue([
			{ userListId: 'list-3' },
			{ userListId: 'list-7' },
		]);

		const hit = await service.addNoteToAntennas(makeNote(), makeUser());

		expect(userListMembershipsRepository.find).toHaveBeenCalledTimes(1);
		expect(userListMembershipsRepository.findOneBy).not.toHaveBeenCalled();
		expect(hit.map(a => a.id).sort()).toEqual(['antenna-3', 'antenna-53', 'antenna-57', 'antenna-7']);
		expect(fanoutTimelineService.push).toHaveBeenCalledTimes(4);
		expect(exec).toHaveBeenCalledTimes(1);
	});

	test('skips DB queries and Redis pipeline execution when no antennas pass synchronous filters', async () => {
		const antennas = [
			makeAntenna({ id: 'a-list', src: 'list', userListId: 'list-1', keywords: [['nomatch']] }),
			makeAntenna({ id: 'a-excl', src: 'all', keywords: [['hello']], excludeKeywords: [['world']] }),
			makeAntenna({ id: 'a-file', src: 'all', keywords: [['hello']], withFile: true }),
		];
		const { service, userListMembershipsRepository, userFollowingsCache, pipeline, exec } = createService(antennas);

		const hit = await service.addNoteToAntennas(makeNote({ text: 'Hello world', fileIds: [] }), makeUser());

		expect(hit).toEqual([]);
		expect(userListMembershipsRepository.find).not.toHaveBeenCalled();
		expect(userFollowingsCache.fetch).not.toHaveBeenCalled();
		expect(pipeline).not.toHaveBeenCalled();
		expect(exec).not.toHaveBeenCalled();
	});

	test('deduplicates follower visibility checks per antenna owner across multiple antennas', async () => {
		const antennas = [
			makeAntenna({ id: 'a1', userId: 'owner-1', keywords: [['hello']] }),
			makeAntenna({ id: 'a2', userId: 'owner-1', keywords: [['world']] }),
			makeAntenna({ id: 'a3', userId: 'owner-2', keywords: [['hello']] }),
		];
		const { service, userFollowingsCache } = createService(antennas);
		userFollowingsCache.fetch.mockImplementation(async (userId: string) => (
			userId === 'owner-1' ? { 'author-1': true } : {}
		));

		const hit = await service.addNoteToAntennas(makeNote({ visibility: 'followers' }), makeUser());

		expect(hit.map(a => a.id)).toEqual(['a1', 'a2']);
		expect(userFollowingsCache.fetch).toHaveBeenCalledTimes(2);
	});

	test('ignores local and cross-instance @mentions in text and cw when matching keywords and excludeKeywords', async () => {
		const antennas = [
			makeAntenna({ id: 'hit-username', keywords: [['rustacean']] }),
			makeAntenna({ id: 'hit-domain', keywords: [['misskey']] }),
			makeAntenna({ id: 'hit-cw-mention', keywords: [['spoiler_bot']] }),
			makeAntenna({ id: 'glued-neighbors', keywords: [['回复今天']] }),
			makeAntenna({ id: 'hit-body', keywords: [['天气']], excludeKeywords: [['misskey'], ['rustacean']] }),
			makeAntenna({ id: 'hit-cw-body', keywords: [['剧透']] }),
		];
		const { service } = createService(antennas);
		const note = makeNote({
			text: '回复@rustacean@misskey.example.com 今天天气不错 @local_friend',
			cw: '@spoiler_bot@remote.host.org 剧透预警',
			replyId: 'parent-1',
		});

		const hit = await service.addNoteToAntennas(note, makeUser());

		expect(hit.map(a => a.id)).toEqual(['hit-body', 'hit-cw-body']);
		await expect(service.checkHitAntenna(antennas[0], note, makeUser())).resolves.toBe(false);
		await expect(service.checkHitAntenna(antennas[1], note, makeUser())).resolves.toBe(false);
		await expect(service.checkHitAntenna(antennas[4], note, makeUser())).resolves.toBe(true);
	});

	test('preserves emails, URLs, inline/fenced code, and <plain> blocks while stripping MFM mentions', async () => {
		expect(stripMentionsForAntenna('contact@example.com first.last+1@sub.domain.org user_@mail.test'))
			.toBe('contact@example.com first.last+1@sub.domain.org user_@mail.test');
		expect(stripMentionsForAntenna('See https://misskey.io/@alice and `@Injectable()` cc @bob@xn--efvy67h.example.'))
			.toBe('See https://misskey.io/@alice and `@Injectable()` cc \n.');
		expect(stripMentionsForAntenna('```ts\n@Component()\nclass Demo {}\n```\n$[tada @carol@remote-site.net] <plain>@literal_acct</plain>'))
			.toBe('```ts\n@Component()\nclass Demo {}\n```\n$[tada \n] <plain>@literal_acct</plain>');

		const antennas = [
			makeAntenna({ id: 'email', keywords: [['contact@example.com']] }),
			makeAntenna({ id: 'code', keywords: [['@injectable()']] }),
			makeAntenna({ id: 'mention', keywords: [['bob']] }),
		];
		const { service } = createService(antennas);
		const hit = await service.addNoteToAntennas(makeNote({
			text: 'Reach contact@example.com about `@Injectable()` (@bob@remote.example)',
		}), makeUser());

		expect(hit.map(a => a.id)).toEqual(['email', 'code']);
	});

	test('preserves @segments inside URLs with balanced parentheses or brackets while stripping trailing mentions outside', async () => {
		expect(stripMentionsForAntenna('https://example.org/(community)/@alice'))
			.toBe('https://example.org/(community)/@alice');
		expect(stripMentionsForAntenna('https://example.org/users?filter[account]=@alice'))
			.toBe('https://example.org/users?filter[account]=@alice');
		expect(stripMentionsForAntenna('(https://example.org)@bob'))
			.toBe('(https://example.org)\n');

		const includeAntenna = makeAntenna({ id: 'inc-alice', keywords: [['alice']] });
		const excludeAntenna = makeAntenna({ id: 'exc-alice', keywords: [['example.org']], excludeKeywords: [['alice']] });
		const { service } = createService([includeAntenna, excludeAntenna]);

		for (const url of [
			'https://example.org/(community)/@alice',
			'https://example.org/users?filter[account]=@alice',
		]) {
			const note = makeNote({ text: url });
			await expect(service.checkHitAntenna(includeAntenna, note, makeUser())).resolves.toBe(true);
			await expect(service.checkHitAntenna(excludeAntenna, note, makeUser())).resolves.toBe(false);
		}
	});
});
