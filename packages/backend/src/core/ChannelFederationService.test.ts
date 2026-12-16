/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, it, vi } from 'vitest';
import {
	CHANNEL_HANDLE_INVALID_ERROR_ID,
	CHANNEL_HANDLE_TAKEN_ERROR_ID,
	ChannelFederationService,
	normalizeChannelHandle,
} from './ChannelFederationService.js';
import type { MiChannel, MiNote } from '@/models/_.js';
import type { MiRemoteUser } from '@/models/User.js';

function createFixture(overrides: {
	meta?: Partial<{ federation: 'all' | 'specified' | 'none' }>;
	channels?: MiChannel[];
	channelFollowings?: Array<{ followerId: string; followeeId: string }>;
	blocks?: Array<{ id: string; channelId: string; userId: string | null; host: string | null }>;
	remoteFollowerRows?: Array<{ inbox: string | null; sharedInbox: string | null }>;
	authorRemoteSharedRows?: Array<{ sharedInbox: string | null }>;
	usersExists?: boolean;
	usedUsernamesExists?: boolean;
} = {}) {
	const channels = new Map((overrides.channels ?? []).map(c => [c.id, { ...c }]));
	const followings = [...(overrides.channelFollowings ?? [])];
	const blocks = [...(overrides.blocks ?? [])];
	const redisKeys = new Set<string>();
	const delivered: Array<{ user: any; content: any; to: any; isSharedInbox?: boolean }> = [];
	let seq = 1;

	const redisClient = {
		set: vi.fn(async (key: string, _val: string, _ex: string, _ttl: number, nx?: string) => {
			if (nx === 'NX' && redisKeys.has(key)) return null;
			redisKeys.add(key);
			return 'OK';
		}),
		del: vi.fn(async (key: string) => {
			redisKeys.delete(key);
			return 1;
		}),
	};

	const channelsRepository = {
		findOneBy: vi.fn(async (where: any) => {
			if (where.id) return channels.get(where.id) ?? null;
			return null;
		}),
		findOne: vi.fn(async ({ where }: any) => {
			for (const ch of channels.values()) {
				if (where.handleLower && ch.handleLower !== where.handleLower) continue;
				if (where.id && typeof where.id === 'object' && where.id._value === ch.id) continue;
				return ch;
			}
			return null;
		}),
		update: vi.fn(async (where: any, patch: any) => {
			const id = typeof where === 'string' ? where : where.id;
			const ch = channels.get(id);
			if (ch) Object.assign(ch, patch);
			return { affected: ch ? 1 : 0 };
		}),
		createQueryBuilder: vi.fn(() => {
			const qb: any = {
				update: () => qb,
				set: () => qb,
				where: () => qb,
				execute: vi.fn(async () => ({ affected: 1 })),
			};
			return qb;
		}),
	};

	const channelFollowingsRepository = {
		insert: vi.fn(async (row: any) => {
			if (followings.some(f => f.followerId === row.followerId && f.followeeId === row.followeeId)) {
				const err: any = new Error('duplicate');
				err.code = '23505';
				throw err;
			}
			followings.push({ followerId: row.followerId, followeeId: row.followeeId });
		}),
		delete: vi.fn(async (where: any) => {
			const before = followings.length;
			for (let i = followings.length - 1; i >= 0; i--) {
				if ((!where.followerId || followings[i].followerId === where.followerId)
					&& (!where.followeeId || followings[i].followeeId === where.followeeId)) {
					followings.splice(i, 1);
				}
			}
			return { affected: before - followings.length };
		}),
		exists: vi.fn(async ({ where }: any) =>
			followings.some(f => f.followerId === where.followerId && f.followeeId === where.followeeId),
		),
		createQueryBuilder: vi.fn(() => {
			const qb: any = {
				innerJoin: () => qb,
				select: () => qb,
				addSelect: () => qb,
				where: () => qb,
				andWhere: () => qb,
				delete: () => qb,
				getRawMany: vi.fn(async () => overrides.remoteFollowerRows ?? []),
				execute: vi.fn(async () => ({ affected: 1 })),
			};
			return qb;
		}),
	};

	const channelBlocksRepository = {
		exists: vi.fn(async ({ where }: any) => {
			const list = Array.isArray(where) ? where : [where];
			return list.some((cond: any) => blocks.some(b =>
				b.channelId === cond.channelId
				&& (cond.userId ? b.userId === cond.userId : true)
				&& (cond.host ? b.host === cond.host : true),
			));
		}),
		findOneBy: vi.fn(async (where: any) => blocks.find(b =>
			b.channelId === where.channelId
			&& (where.userId ? b.userId === where.userId : true)
			&& (where.host ? b.host === where.host : true),
		) ?? null),
		insertOne: vi.fn(async (row: any) => {
			blocks.push(row);
			return row;
		}),
		delete: vi.fn(async (where: any) => {
			const idx = blocks.findIndex(b => b.id === where.id && b.channelId === where.channelId);
			if (idx >= 0) {
				blocks.splice(idx, 1);
				return { affected: 1 };
			}
			return { affected: 0 };
		}),
		find: vi.fn(async ({ where }: any) => blocks.filter(b => b.channelId === where.channelId)),
	};

	const usersRepository = {
		exists: vi.fn(async () => overrides.usersExists ?? false),
		findOne: vi.fn(async () => null),
	};
	const usedUsernamesRepository = {
		exists: vi.fn(async () => overrides.usedUsernamesExists ?? false),
		insert: vi.fn(async () => ({})),
	};
	const notesRepository = {
		update: vi.fn(async () => ({ affected: 1 })),
	};
	const pollsRepository = {
		update: vi.fn(async () => ({ affected: 1 })),
	};
	const fanoutTimelineService = {
		remove: vi.fn(async () => 1),
	};
	const featuredService = {
		removeInChannelNoteFromRanking: vi.fn(async () => undefined),
	};
	const channelFollowingService = {
		userFollowingChannelsCache: { delete: vi.fn(async () => undefined) },
	};
	const globalEventService = {
		publishInternalEvent: vi.fn(),
	};
	const followingsRepository = {
		createQueryBuilder: vi.fn(() => {
			const qb: any = {
				select: () => qb,
				where: () => qb,
				andWhere: () => qb,
				getRawMany: vi.fn(async () => overrides.authorRemoteSharedRows ?? []),
			};
			return qb;
		}),
	};

	const queueService = {
		deliver: vi.fn(async (user: any, content: any, to: any, isSharedInbox: boolean) => {
			delivered.push({ user, content, to, isSharedInbox });
		}),
		deliverMany: vi.fn(async (user: any, content: any, inboxes: Map<string, boolean>) => {
			delivered.push({ user, content, to: inboxes });
		}),
	};

	const apRendererService = {
		addContext: vi.fn((x: any) => ({ '@context': 'https://www.w3.org/ns/activitystreams', ...x })),
		renderChannelAccept: vi.fn((object: any, channel: any) => ({ type: 'Accept', actor: `https://pari.cafe/channels/${channel.id}`, object })),
		renderChannelReject: vi.fn((object: any, channel: any) => ({ type: 'Reject', actor: `https://pari.cafe/channels/${channel.id}`, object })),
		renderChannelAnnounce: vi.fn((channel: any, note: any, authorUri?: string, publishedAt?: Date) => ({
			id: `https://pari.cafe/channels/${channel.id}/announces/${note.id}`,
			type: 'Announce',
			actor: `https://pari.cafe/channels/${channel.id}`,
			published: (publishedAt ?? new Date()).toISOString(),
			object: note.uri || `https://pari.cafe/notes/${note.id}`,
			to: [`https://pari.cafe/channels/${channel.id}/followers`],
			cc: ['https://www.w3.org/ns/activitystreams#Public', ...(authorUri ? [authorUri] : [])],
		})),
		renderChannelUndo: vi.fn((object: any, channel: any) => ({
			type: 'Undo',
			actor: `https://pari.cafe/channels/${channel.id}`,
			object,
		})),
		renderGroup: vi.fn(async (channel: any) => ({ type: 'Group', id: `https://pari.cafe/channels/${channel.id}`, name: channel.name })),
		renderChannelUpdate: vi.fn((object: any, channel: any) => ({ type: 'Update', actor: `https://pari.cafe/channels/${channel.id}`, object })),
	};

	const service = new ChannelFederationService(
		{ url: 'https://pari.cafe', host: 'pari.cafe' } as any,
		{ federation: 'all', ...overrides.meta } as any,
		redisClient as any,
		channelsRepository as any,
		channelFollowingsRepository as any,
		channelBlocksRepository as any,
		usersRepository as any,
		usedUsernamesRepository as any,
		notesRepository as any,
		{ gen: () => `id_${seq++}` } as any,
		{ toPuny: (h: string) => h.toLowerCase() } as any,
		queueService as any,
		apRendererService as any,
		{ getLogger: () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }) } as any,
		followingsRepository as any,
		pollsRepository as any,
		fanoutTimelineService as any,
		featuredService as any,
		channelFollowingService as any,
		globalEventService as any,
	);

	return {
		service,
		channels,
		followings,
		blocks,
		delivered,
		queueService,
		notesRepository,
		channelsRepository,
		apRendererService,
		fanoutTimelineService,
		featuredService,
		channelFollowingService,
		globalEventService,
		usedUsernamesRepository,
		redisClient,
	};
}

function makeChannel(overrides: Partial<MiChannel> = {}): MiChannel {
	return {
		id: 'ch1',
		userId: 'owner1',
		name: 'Coffee Club',
		description: 'Pour-over chat',
		bannerId: null,
		banner: null,
		avatarId: null,
		avatar: null,
		pinnedNoteIds: [],
		color: '#86b300',
		isArchived: false,
		notesCount: 3,
		usersCount: 2,
		isSensitive: false,
		allowRenoteToExternal: true,
		broadcastToPublicTimeline: false,
		federationEnabled: true,
		handle: 'ch_coffee',
		handleLower: 'ch_coffee',
		postPolicy: 'followers',
		publicKeyPem: 'PUB',
		privateKeyPem: 'PRIV',
		lastNotedAt: null,
		user: null,
		...overrides,
	};
}

function makeRemoteUser(overrides: Partial<MiRemoteUser> = {}): MiRemoteUser {
	return {
		id: 'u_remote',
		username: 'alice',
		host: 'mastodon.social',
		uri: 'https://mastodon.social/users/alice',
		inbox: 'https://mastodon.social/users/alice/inbox',
		sharedInbox: 'https://mastodon.social/inbox',
		isSuspended: false,
		...overrides,
	} as MiRemoteUser;
}

describe('ChannelFederationService', () => {
	it('normalizes and validates ch_ prefixed handles', () => {
		expect(normalizeChannelHandle('coffee')).toEqual({ handle: 'ch_coffee', handleLower: 'ch_coffee' });
		expect(normalizeChannelHandle('ch_Coffee_2026')).toEqual({ handle: 'ch_Coffee_2026', handleLower: 'ch_coffee_2026' });
		expect(normalizeChannelHandle('CH_dev')).toEqual({ handle: 'ch_dev', handleLower: 'ch_dev' });
		expect(normalizeChannelHandle('a')).toBeNull();
		expect(normalizeChannelHandle('bad-slug!')).toBeNull();
		expect(normalizeChannelHandle('ch_')).toBeNull();
	});

	it('throws identifiable errors for invalid or taken handles', async () => {
		const { service } = createFixture({ usersExists: true });
		expect(() => service.normalizeAndValidateHandle('!')).toThrowError(
			expect.objectContaining({ id: CHANNEL_HANDLE_INVALID_ERROR_ID }),
		);
		await expect(service.assertHandleAvailable('ch_taken')).rejects.toMatchObject({
			id: CHANNEL_HANDLE_TAKEN_ERROR_ID,
		});
	});

	it('parses local channel URIs accurately', () => {
		const { service } = createFixture();
		expect(service.parseLocalChannelIdFromUri('https://pari.cafe/channels/9a8b7c')).toBe('9a8b7c');
		expect(service.parseLocalChannelIdFromUri('https://pari.cafe/channels/9a8b7c/followers')).toBe('9a8b7c');
		expect(service.parseLocalChannelIdFromUri('https://other.example/channels/9a8b7c')).toBeNull();
		expect(service.parseLocalChannelIdFromUri('https://pari.cafe/users/9a8b7c')).toBeNull();
	});

	it('accepts remote follow for active federated channel and rejects blocked actors', async () => {
		const channel = makeChannel();
		const alice = makeRemoteUser();
		const spammer = makeRemoteUser({ id: 'u_spam', host: 'spam.example', uri: 'https://spam.example/users/s', inbox: 'https://spam.example/inbox' });

		const { service, followings, delivered } = createFixture({
			channels: [channel],
			blocks: [{ id: 'b1', channelId: channel.id, userId: null, host: 'spam.example' }],
		});

		const acceptRes = await service.handleRemoteFollow(alice, channel.id, {
			'@context': 'https://www.w3.org/ns/activitystreams',
			id: 'https://mastodon.social/follows/1',
			type: 'Follow',
			actor: alice.uri,
			object: 'https://pari.cafe/channels/ch1',
		});
		expect(acceptRes).toBe('ok: channel followed');
		expect(followings).toHaveLength(1);
		expect(delivered[0].user).toEqual({ id: 'ch1', actorType: 'channel' });
		expect(delivered[0].content.type).toBe('Accept');
		expect(delivered[0].content.object).toEqual({
			id: 'https://mastodon.social/follows/1',
			type: 'Follow',
			actor: alice.uri,
			object: 'https://pari.cafe/channels/ch1',
		});

		const rejectRes = await service.handleRemoteFollow(spammer, channel.id, {
			id: 'https://spam.example/follows/2',
			type: 'Follow',
			actor: spammer.uri,
			object: 'https://pari.cafe/channels/ch1',
		});
		expect(rejectRes).toBe('skip: actor blocked by channel');
		expect(followings).toHaveLength(1);
		expect(delivered[1].content.type).toBe('Reject');

		const undoRes = await service.handleRemoteUndoFollow(alice, channel.id);
		expect(undoRes).toBe('ok: channel unfollowed');
		expect(followings).toHaveLength(0);
	});

	it('enforces postPolicy (followers / open / local_only) and blocks for inbound remote notes', async () => {
		const alice = makeRemoteUser();
		const notePayload = {
			id: 'https://mastodon.social/notes/1',
			type: 'Note' as const,
			audience: 'https://pari.cafe/channels/ch1',
		};

		// followers policy without follow -> rejected
		const f1 = createFixture({ channels: [makeChannel({ postPolicy: 'followers' })] });
		expect(await f1.service.resolveTargetChannelForInboundNote(alice, notePayload, null)).toBeNull();

		// followers policy with follow -> accepted
		const f2 = createFixture({
			channels: [makeChannel({ postPolicy: 'followers' })],
			channelFollowings: [{ followerId: alice.id, followeeId: 'ch1' }],
		});
		expect((await f2.service.resolveTargetChannelForInboundNote(alice, notePayload, null))?.id).toBe('ch1');

		// open policy without follow -> accepted
		const f3 = createFixture({ channels: [makeChannel({ postPolicy: 'open' })] });
		expect((await f3.service.resolveTargetChannelForInboundNote(alice, notePayload, null))?.id).toBe('ch1');

		// local_only policy -> rejected even if following
		const f4 = createFixture({
			channels: [makeChannel({ postPolicy: 'local_only' })],
			channelFollowings: [{ followerId: alice.id, followeeId: 'ch1' }],
		});
		expect(await f4.service.resolveTargetChannelForInboundNote(alice, notePayload, null)).toBeNull();

		// blocked user -> rejected even on open channel
		const f5 = createFixture({
			channels: [makeChannel({ postPolicy: 'open' })],
			blocks: [{ id: 'b1', channelId: 'ch1', userId: alice.id, host: null }],
		});
		expect(await f5.service.resolveTargetChannelForInboundNote(alice, notePayload, null)).toBeNull();

		// private inbound notes (specified / followers) must never attach to channel even when replying to channel thread
		const parentChannelNote = { id: 'p1', channelId: 'ch1' } as unknown as MiNote;
		expect(await f3.service.resolveTargetChannelForInboundNote(alice, notePayload, parentChannelNote, 'specified')).toBeNull();
		expect(await f3.service.resolveTargetChannelForInboundNote(alice, notePayload, parentChannelNote, 'followers')).toBeNull();
		expect((await f3.service.resolveTargetChannelForInboundNote(alice, notePayload, parentChannelNote, 'public'))?.id).toBe('ch1');
	});

	it('deduplicates Announce broadcasts and skips pure renotes & localOnly notes', async () => {
		const channel = makeChannel();
		const { service, delivered, apRendererService } = createFixture({
			channels: [channel],
			remoteFollowerRows: [
				{ inbox: 'https://a.example/users/1/inbox', sharedInbox: 'https://a.example/inbox' },
				{ inbox: 'https://a.example/users/2/inbox', sharedInbox: 'https://a.example/inbox' },
				{ inbox: 'https://b.example/users/3/inbox', sharedInbox: null },
			],
			authorRemoteSharedRows: [
				{ sharedInbox: 'https://a.example/inbox' },
				{ sharedInbox: 'https://c.example/inbox' },
			],
		});

		const normalNote = {
			id: 'n1',
			userId: 'owner1',
			userHost: null,
			uri: null,
			visibility: 'public',
			localOnly: false,
			renoteId: null,
			replyId: null,
			text: 'Hello fediverse!',
			cw: null,
			fileIds: [],
			hasPoll: false,
		} as unknown as MiNote;

		await service.announceNoteToFollowers(channel, normalNote, { id: 'owner1', host: null, uri: null, inbox: null, sharedInbox: null });
		await service.announceNoteToFollowers(channel, normalNote, { id: 'owner1', host: null, uri: null, inbox: null, sharedInbox: null }); // duplicate call must be ignored by Redis NX
		expect(delivered).toHaveLength(1);
		expect(delivered[0].user).toEqual({ id: 'ch1', actorType: 'channel' });
		expect(delivered[0].content.type).toBe('Announce');
		expect(apRendererService.renderChannelAnnounce.mock.calls[0][3]).toBeInstanceOf(Date);
		expect(Array.from((delivered[0].to as Map<string, boolean>).entries())).toEqual([
			['https://a.example/inbox', true],
			['https://b.example/users/3/inbox', false],
			['https://c.example/inbox', true],
		]);

		// Home note in quiet channel announces ONLY to channel remote followers (not author's non-channel followers)
		const homeNote = { ...normalNote, id: 'n_home', visibility: 'home' } as unknown as MiNote;
		await service.announceNoteToFollowers(channel, homeNote, { id: 'owner1', host: null, uri: null, inbox: null, sharedInbox: null });
		expect(delivered).toHaveLength(2);
		expect(Array.from((delivered[1].to as Map<string, boolean>).entries())).toEqual([
			['https://a.example/inbox', true],
			['https://b.example/users/3/inbox', false],
		]);

		// Pure renote is skipped
		const pureRenote = { ...normalNote, id: 'n2', text: null, renoteId: 'n0' } as unknown as MiNote;
		await service.announceNoteToFollowers(channel, pureRenote);
		expect(delivered).toHaveLength(2);

		// localOnly note is skipped
		const localNote = { ...normalNote, id: 'n3', localOnly: true } as unknown as MiNote;
		await service.announceNoteToFollowers(channel, localNote);
		expect(delivered).toHaveLength(2);
	});

	it('removes note from channel cleanly and evicts Redis, pins, featured, and Undo(Announce)', async () => {
		const channel = makeChannel({ broadcastToPublicTimeline: true, pinnedNoteIds: ['n_pub', 'n_keep'] });
		const {
			service,
			delivered,
			notesRepository,
			channelsRepository,
			fanoutTimelineService,
			featuredService,
			redisClient,
		} = createFixture({
			channels: [channel],
			remoteFollowerRows: [{ inbox: 'https://a.example/users/1/inbox', sharedInbox: 'https://a.example/inbox' }],
			authorRemoteSharedRows: [{ sharedInbox: 'https://author-follower.example/inbox' }],
		});

		// 1. Public channel note -> strips channelId only, evicts caches & pins, Undo sent to channel + author follower inboxes
		const pubNote = {
			id: 'n_pub',
			channelId: 'ch1',
			userId: 'u1',
			userHost: null,
			uri: null,
			visibility: 'public',
			localOnly: false,
			renoteId: null,
			text: 'hi',
			cw: null,
			replyId: null,
			fileIds: [],
			hasPoll: false,
		} as unknown as MiNote;
		await service.removeNoteFromChannel(channel, pubNote);
		expect(notesRepository.update).toHaveBeenCalledWith({ id: 'n_pub', channelId: 'ch1' }, { channelId: null });
		expect(channelsRepository.update).toHaveBeenCalledWith({ id: 'ch1' }, { pinnedNoteIds: ['n_keep'] });
		expect(fanoutTimelineService.remove).toHaveBeenCalledWith('channelTimeline:ch1', 'n_pub');
		expect(fanoutTimelineService.remove).toHaveBeenCalledWith('userTimelineWithChannel:u1', 'n_pub');
		expect(featuredService.removeInChannelNoteFromRanking).toHaveBeenCalledWith('ch1', 'n_pub');
		expect(redisClient.del).toHaveBeenCalledWith('pari:ap:ch:ann:ch1:n_pub');
		expect(delivered).toHaveLength(1);
		expect(delivered[0].content.type).toBe('Undo');
		expect(delivered[0].content.object.type).toBe('Announce');
		expect(Array.from((delivered[0].to as Map<string, boolean>).keys())).toEqual([
			'https://a.example/inbox',
			'https://author-follower.example/inbox',
		]);

		// 2. Home channel note -> strips channelId and sends Undo(Announce) ONLY to channel remote followers
		const homeNote = {
			...pubNote,
			id: 'n_home',
			visibility: 'home',
		} as unknown as MiNote;
		await service.removeNoteFromChannel(channel, homeNote);
		expect(notesRepository.update).toHaveBeenCalledWith({ id: 'n_home', channelId: 'ch1' }, { channelId: null });
		expect(delivered).toHaveLength(2);
		expect(Array.from((delivered[1].to as Map<string, boolean>).keys())).toEqual([
			'https://a.example/inbox',
		]);

		// 3. localOnly note -> NEVER broadcasts Undo(Announce)
		const localNote = { ...pubNote, id: 'n_local', localOnly: true } as unknown as MiNote;
		await service.removeNoteFromChannel(channel, localNote);
		expect(delivered).toHaveLength(2);

		// 4. Legacy specified channel note -> clears visibleUserIds to avoid turning it into a 1-on-1 DM
		const specNote = {
			...pubNote,
			id: 'n_spec',
			visibility: 'specified',
			visibleUserIds: ['u_other'],
		} as unknown as MiNote;
		await service.removeNoteFromChannel(channel, specNote);
		expect(notesRepository.update).toHaveBeenCalledWith(
			{ id: 'n_spec', channelId: 'ch1' },
			{ channelId: null, visibleUserIds: [] },
		);
		expect(delivered).toHaveLength(2);
	});

	it('invalidates cache and publishes unfollowChannel when blocking a local user', async () => {
		const channel = makeChannel();
		const { service, channelFollowingService, globalEventService } = createFixture({
			channels: [channel],
			channelFollowings: [{ followerId: 'u_local', followeeId: 'ch1' }],
		});

		await service.addBlock(channel, { userId: 'u_local' });
		expect(channelFollowingService.userFollowingChannelsCache.delete).toHaveBeenCalledWith('u_local');
		expect(globalEventService.publishInternalEvent).toHaveBeenCalledWith('unfollowChannel', { userId: 'u_local', channelId: 'ch1' });
	});
});
