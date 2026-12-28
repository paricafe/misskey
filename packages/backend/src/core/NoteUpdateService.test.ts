/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import type { MiNote } from '@/models/Note.js';
import { MiDriveFile } from '@/models/DriveFile.js';
import { MiPoll, MiPollVote } from '@/models/content-models.js';
import { UtilityService } from '@/core/UtilityService.js';
import {
	MAX_NOTE_HISTORY_BYTES,
	MAX_NOTE_HISTORY_REVISIONS,
	NOTE_CANNOT_CHANGE_VISIBILITY_ERROR_ID,
	NOTE_CANNOT_EDIT_POLL_ERROR_ID,
	NOTE_FILE_NOT_FOUND_ERROR_ID,
	NOTE_HISTORY_LIMIT_ERROR_ID,
	NOTE_NO_CONTENT_ERROR_ID,
	NOTE_POLL_ALREADY_EXPIRED_ERROR_ID,
	NOTE_PROHIBITED_WORDS_ERROR_ID,
	NOTE_SENSITIVE_WORDS_ERROR_ID,
	NoteUpdateService,
} from './NoteUpdateService.js';

const oldFile = {
	id: 'old-file',
	createdAt: '2025-01-01T00:00:00.000Z',
	name: 'old.png',
	type: 'image/png',
	md5: '0123456789abcdef0123456789abcdef',
	size: 123,
	isSensitive: true,
	blurhash: 'blur',
	properties: { width: 640, height: 480 },
	url: 'https://cdn.example/old.png',
	thumbnailUrl: 'https://cdn.example/old-thumb.webp',
	comment: 'old alt text',
	folderId: null,
	folder: null,
	userId: null,
	user: null,
};

function createService(lockedNote: MiNote = note, meta: {
	prohibitedWords?: string[];
	sensitiveWords?: string[];
	enableFanoutTimeline?: boolean;
	perLocalUserUserTimelineCacheMax?: number;
	perUserHomeTimelineCacheMax?: number;
} = {}) {
	const notesRepository = {
		update: vi.fn().mockResolvedValue(undefined),
		findOneBy: vi.fn().mockResolvedValue({
			id: 'quoted-note',
			hasPoll: true,
		}),
	};
	const lockedNotesRepository = {
		findOne: vi.fn().mockResolvedValue(lockedNote),
		update: notesRepository.update,
	};
	const transactionalDriveFilesRepository = {
		update: vi.fn().mockResolvedValue({ affected: 1 }),
	};
	const pollsRepository = {
		findOne: vi.fn(async ({ where: { noteId } }: { where: { noteId: string } }) => ({
			noteId,
			multiple: true,
			expiresAt: null as Date | null,
			choices: noteId === 'note-id' ? ['old A', 'old B'] : ['quoted A', 'quoted B'],
			votes: noteId === 'note-id' ? [3, 2] : [4, 1],
		})),
		findOneByOrFail: vi.fn(async ({ noteId }: { noteId: string }) => ({
			noteId,
			multiple: true,
			expiresAt: null as Date | null,
			choices: noteId === 'note-id' ? ['old A', 'old B'] : ['quoted A', 'quoted B'],
			votes: noteId === 'note-id' ? [3, 2] : [4, 1],
		})),
		update: vi.fn().mockResolvedValue({ affected: 1 }),
	};
	const pollVotesRepository = {
		findBy: vi.fn(async ({ noteId }: { noteId: string }) => noteId === 'note-id'
			? [{ choice: 1 }]
			: []),
		delete: vi.fn().mockResolvedValue({ affected: 2 }),
		createQueryBuilder: vi.fn(() => ({
			select: vi.fn().mockReturnThis(),
			where: vi.fn().mockReturnThis(),
			getRawOne: vi.fn().mockResolvedValue({ count: '4' }),
		})),
	};
	Object.assign(notesRepository, {
		manager: {
			transaction: vi.fn(async (callback: (manager: { getRepository: (entity?: unknown) => unknown }) => Promise<unknown>) =>
				callback({
					getRepository: (entity?: unknown) => {
						if (entity === MiDriveFile) return transactionalDriveFilesRepository;
						if (entity === MiPoll) return pollsRepository;
						if (entity === MiPollVote) return pollVotesRepository;
						return lockedNotesRepository;
					},
				})),
		},
	});
	const noteEntityService = {
		pack: vi.fn(async (value: { id: string }) => value.id === 'note-id'
			? {
				files: [oldFile],
				emojis: { party: 'https://cdn.example/party.webp' },
				channel: { isSensitive: false },
			}
			: {
				id: 'quoted-note',
				createdAt: '2024-12-31T00:00:00.000Z',
				text: 'Quoted old state',
				cw: null,
				userId: 'quoted-user',
				user: { id: 'quoted-user', username: 'bob', host: null },
				replyId: null,
				renoteId: 'nested-quote',
				visibility: 'public',
				files: [],
				fileIds: [],
				emojis: {},
				reactions: {},
				reactionEmojis: {},
				reactionCount: 0,
				renoteCount: 0,
				repliesCount: 0,
				history: [{ createdAt: '2024-01-01T00:00:00.000Z', text: 'must not leak' }],
				renote: { id: 'nested-quote' },
				reply: { id: 'nested-reply' },
			}),
	};
	const customEmojiService = {
		populateEmojis: vi.fn().mockResolvedValue({ party: 'https://cdn.example/party.webp' }),
		localEmojisCache: {
			fetch: vi.fn().mockResolvedValue(new Map([
				['party', { name: 'party', publicUrl: 'https://cdn.example/local-party.webp', originalUrl: 'https://origin.example/local-party.png' }],
			])),
		},
	};
	const globalEventService = { publishNoteStream: vi.fn() };
	const searchService = { indexNote: vi.fn(), unindexNote: vi.fn() };
	const driveFileEntityService = {
		packManyByIds: vi.fn().mockResolvedValue([]),
	};
	const userEntityService = {
		isLocalUser: vi.fn().mockReturnValue(false),
	};
	const relayService = {
		deliverToRelays: vi.fn(),
	};
	const apRendererService = {
		renderNote: vi.fn(),
		renderUpdateNote: vi.fn(),
		addContext: vi.fn(),
	};
	const deliverManager = {
		addDirectRecipe: vi.fn(),
		addFollowersRecipe: vi.fn(),
		addInboxes: vi.fn(),
		execute: vi.fn().mockResolvedValue(undefined),
	};
	const apDeliverManagerService = {
		createDeliverManager: vi.fn().mockReturnValue(deliverManager),
	};
	const usersRepository = {
		findOneBy: vi.fn(async ({ id }: { id: string }) => ({ id, host: 'remote.example', inbox: `https://remote.example/users/${id}/inbox` })),
		findOneByOrFail: vi.fn(),
		findBy: vi.fn().mockResolvedValue([]),
	};
	const remoteUserResolveService = {
		resolveUser: vi.fn().mockRejectedValue(new Error('user not found')),
	};
	const channelsRepository = {
		findOne: vi.fn().mockResolvedValue({ id: 'ch-quiet', broadcastToPublicTimeline: false }),
	};
	const channelFederationService = {
		collectFederatedChannelInboxes: vi.fn().mockResolvedValue(new Map([['https://remote.example/inbox', true]])),
	};
	const fanoutTimelineService = {
		upsert: vi.fn().mockResolvedValue(undefined),
		remove: vi.fn().mockResolvedValue(undefined),
	};
	const hashtagService = {
		updateHashtags: vi.fn().mockResolvedValue(undefined),
	};
	const roleService = {
		getUserPolicies: vi.fn().mockResolvedValue({ canPublicNote: true, mentionLimit: 20 }),
	};
	const service = new NoteUpdateService(
		{} as never,
		usersRepository as never,
		notesRepository as never,
		pollsRepository as never,
		pollVotesRepository as never,
		customEmojiService as never,
		driveFileEntityService as never,
		userEntityService as never,
		noteEntityService as never,
		globalEventService as never,
		relayService as never,
		{} as never,
		remoteUserResolveService as never,
		apRendererService as never,
		apDeliverManagerService as never,
		{ fetch: vi.fn().mockResolvedValue({ mediaSilencedHosts: [], silencedHosts: [], prohibitedWords: [], sensitiveWords: [], ...meta }) } as never,
		searchService as never,
		{
			parse: vi.fn().mockReturnValue({ date: new Date('2025-01-01T00:00:00.000Z') }),
		} as never,
		{
			isMediaSilencedHost: vi.fn().mockReturnValue(false),
			isSilencedHost: UtilityService.prototype.isSilencedHost,
			isKeyWordIncluded: UtilityService.prototype.isKeyWordIncluded,
			concatNoteContentsForKeyWordCheck: UtilityService.prototype.concatNoteContentsForKeyWordCheck,
		} as never,
		roleService as never,
		channelsRepository as never,
		channelFederationService as never,
		fanoutTimelineService as never,
		hashtagService as never,
	);
	return {
		service,
		roleService,
		hashtagService,
		notesRepository,
		transactionalDriveFilesRepository,
		pollsRepository,
		pollVotesRepository,
		noteEntityService,
		customEmojiService,
		globalEventService,
		channelsRepository,
		channelFederationService,
		fanoutTimelineService,
		searchService,
		lockedNotesRepository,
		userEntityService,
		relayService,
		apRendererService,
		apDeliverManagerService,
		deliverManager,
		usersRepository,
		remoteUserResolveService,
	};
}

const note = {
	id: 'note-id',
	updatedAt: null,
	history: null,
	text: 'Old text',
	cw: 'Old CW',
	fileIds: ['old-file'],
	emojis: ['party'],
	hasPoll: true,
	renoteId: 'quoted-note',
	userId: 'user-id',
	userHost: null,
	localOnly: true,
	visibility: 'public',
	visibleUserIds: [],
	mentions: [],
	tags: [],
	reactions: {},
	reactionAndUserPairCache: [],
} as unknown as MiNote;

const user = {
	id: 'user-id',
	uri: null,
	host: null,
	isBot: false,
} as never;

describe(NoteUpdateService, () => {
	test('stores a complete immutable bounded snapshot before replacing note state', async () => {
		const { service, notesRepository, noteEntityService, pollVotesRepository } = createService();

		await service.update(user, note, {
			text: 'New text',
			cw: null,
			files: [],
			apHashtags: [],
			apEmojis: [],
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		}, true);

		const persisted = notesRepository.update.mock.calls[0]?.[1];
		expect(persisted.history).toHaveLength(1);
		expect(persisted.history[0]).toMatchObject({
			createdAt: '2025-01-01T00:00:00.000Z',
			text: 'Old text',
			cw: 'Old CW',
			fileIds: ['old-file'],
			files: [oldFile],
			sensitive: true,
			emojis: ['party'],
			emojiUrls: { party: 'https://cdn.example/party.webp' },
			poll: {
				multiple: true,
				choices: [
					{ text: 'old A', votes: 3, isVoted: false },
					{ text: 'old B', votes: 2, isVoted: false },
				],
			},
			pollVotersCount: 4,
			renoteId: 'quoted-note',
		});
		expect(persisted.history[0]).not.toHaveProperty('renote');
		expect(persisted.history[0]).not.toHaveProperty('renotePollVotersCount');
		expect(pollVotesRepository.findBy).not.toHaveBeenCalled();
		expect(noteEntityService.pack).toHaveBeenCalledWith(expect.objectContaining({ id: 'note-id' }), user, expect.objectContaining({ detail: false }));
		expect(noteEntityService.pack).toHaveBeenCalledTimes(1);
	});

	test('normalizes hashtags like note creation', async () => {
		const { service, notesRepository } = createService();

		await service.update(user, note, {
			text: 'New text #FooＢａｒ',
			cw: null,
			files: [],
			apEmojis: [],
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		}, true);

		expect(notesRepository.update.mock.calls[0]?.[1].tags).toEqual(['foobar']);
	});

	test('rebuilds a preflight snapshot from the locked note before persistence', async () => {
		const { service, notesRepository, noteEntityService } = createService();
		const preparedUpdate = await service.prepareUpdate(user, note);

		await service.update(user, note, {
			text: 'New text',
			cw: null,
			files: [],
			apHashtags: [],
			apEmojis: [],
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		}, true);

		expect(noteEntityService.pack).toHaveBeenCalledTimes(2);
		expect(notesRepository.update.mock.calls[0]?.[1].history).toEqual(preparedUpdate.history);
	});

	test('recognizes an already-applied revision timestamp without preparing history', () => {
		const { service, noteEntityService } = createService();
		const updatedAt = new Date('2025-02-01T00:00:00.000Z');

		expect(service.isUpdateAlreadyApplied({
			...note,
			history: [{
				createdAt: updatedAt.toISOString(),
				text: 'already stored',
			}],
		} as never, updatedAt)).toBe(true);
		expect(noteEntityService.pack).not.toHaveBeenCalled();
	});

	test('recognizes the current note timestamp as already applied', () => {
		const { service, noteEntityService } = createService();
		const updatedAt = new Date('2025-02-01T00:00:00.000Z');

		expect(service.isUpdateAlreadyApplied({
			...note,
			updatedAt,
			history: [],
		} as never, updatedAt)).toBe(true);
		expect(noteEntityService.pack).not.toHaveBeenCalled();
	});

	test('recognizes an older note timestamp as stale even when it is absent from history', () => {
		const { service, noteEntityService } = createService();

		expect(service.isUpdateAlreadyApplied({
			...note,
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
			history: [],
		} as never, new Date('2025-01-01T00:00:00.000Z'))).toBe(true);
		expect(noteEntityService.pack).not.toHaveBeenCalled();
	});

	test('rejects an update by a user who does not own the note before preparing or mutating it', async () => {
		const { service, notesRepository, noteEntityService, globalEventService, searchService } = createService();

		await expect(service.update({
			id: 'different-user',
			uri: null,
			host: null,
			isBot: false,
		} as never, note, {
			text: 'New text',
			cw: null,
			files: [],
			apHashtags: [],
			apEmojis: [],
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		}, false)).rejects.toThrow('note author does not match');

		expect(noteEntityService.pack).not.toHaveBeenCalled();
		expect(notesRepository.update).not.toHaveBeenCalled();
		expect(globalEventService.publishNoteStream).not.toHaveBeenCalled();
		expect(searchService.indexNote).not.toHaveBeenCalled();
	});

	test('rejects when the locked note owner changed before preparing or mutating it', async () => {
		const lockedNote = {
			...note,
			userId: 'different-user',
		} as MiNote;
		const {
			service,
			notesRepository,
			noteEntityService,
			globalEventService,
			searchService,
		} = createService(lockedNote);

		await expect(service.update(user, note, {
			text: 'New text',
			cw: null,
			files: [],
			apHashtags: [],
			apEmojis: [],
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		}, false)).rejects.toThrow('note author does not match');

		expect(noteEntityService.pack).not.toHaveBeenCalled();
		expect(notesRepository.update).not.toHaveBeenCalled();
		expect(globalEventService.publishNoteStream).not.toHaveBeenCalled();
		expect(searchService.indexNote).not.toHaveBeenCalled();
	});

	test('treats an update that became stale before the lock as a no-op', async () => {
		const lockedNote = {
			...note,
			text: 'Newer committed text',
			updatedAt: new Date('2025-03-01T00:00:00.000Z'),
			history: [{
				createdAt: '2025-01-01T00:00:00.000Z',
				text: 'Old text',
			}],
		} as MiNote;
		const {
			service,
			notesRepository,
			noteEntityService,
			globalEventService,
			searchService,
		} = createService(lockedNote);

		const result = await service.update(user, note, {
			text: 'Stale edit',
			cw: null,
			files: [],
			apHashtags: [],
			apEmojis: [],
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		}, false);

		expect(result).toEqual(lockedNote);
		expect(noteEntityService.pack).not.toHaveBeenCalled();
		expect(notesRepository.update).not.toHaveBeenCalled();
		expect(globalEventService.publishNoteStream).not.toHaveBeenCalled();
		expect(searchService.indexNote).not.toHaveBeenCalled();
	});

	test('resolves local emoji URLs when the normal packed local Note omits emojis', async () => {
		const { service, notesRepository, noteEntityService, customEmojiService } = createService();
		noteEntityService.pack.mockResolvedValueOnce({
			files: [oldFile],
			channel: { isSensitive: false },
		} as never);

		await service.update(user, note, {
			text: 'New text',
			cw: null,
			files: [],
			apHashtags: [],
			apEmojis: [],
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		}, true);

		expect(notesRepository.update.mock.calls[0]?.[1].history[0].emojiUrls).toEqual({
			party: 'https://cdn.example/local-party.webp',
		});
		expect(customEmojiService.localEmojisCache.fetch).toHaveBeenCalledOnce();
	});

	test('preserves existing attachments when files are omitted from a partial update', async () => {
		const { service, notesRepository } = createService();

		await service.update(user, note, {
			text: 'New text',
			cw: null,
			apHashtags: [],
			apEmojis: [],
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		}, true);

		expect(notesRepository.update).toHaveBeenCalledWith({ id: 'note-id' }, expect.objectContaining({
			fileIds: ['old-file'],
		}));
	});

	test('rejects a final state with neither text nor files', async () => {
		const emptyNote = { ...note, hasPoll: false } as MiNote;
		const { service, notesRepository } = createService(emptyNote);

		await expect(service.update(user, emptyNote, {
			text: null,
			cw: null,
			files: [],
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		}, true)).rejects.toMatchObject({ id: NOTE_NO_CONTENT_ERROR_ID });

		expect(notesRepository.update).not.toHaveBeenCalled();
	});

	test('allows changing the CW of a poll with no text or files', async () => {
		const pollNote = { ...note, text: null, fileIds: [], hasPoll: true } as MiNote;
		const { service, notesRepository } = createService(pollNote);
		await service.update(user, pollNote, { text: null, cw: 'New warning', files: [], updatedAt: new Date('2025-02-01') }, true);
		expect(notesRepository.update).toHaveBeenCalledWith({ id: note.id }, expect.objectContaining({ text: null, cw: 'New warning', fileIds: [] }));
	});

	test('replaces current mention metadata and snapshots the previous recipients', async () => {
		const original = { ...note, mentions: ['alice'], text: '@alice@remote.example', mentionedRemoteUsers: '[]' } as MiNote;
		const { service, remoteUserResolveService, notesRepository } = createService(original);
		remoteUserResolveService.resolveUser.mockResolvedValue({ id: 'bob', username: 'bob', host: 'remote.example', uri: 'https://remote.example/users/bob' });
		const result = await service.update(user, original, { text: '@bob@remote.example', cw: null, updatedAt: new Date('2025-02-01') }, true);
		expect(result.mentions).toEqual(['bob']);
		expect(JSON.parse(result.mentionedRemoteUsers)).toEqual([{ username: 'bob', host: 'remote.example', uri: 'https://remote.example/users/bob' }]);
		expect(notesRepository.update.mock.calls[0]?.[1]).toMatchObject({ mentions: ['bob'], history: [expect.objectContaining({ mentions: ['alice'] })] });
	});

	test('preserves mentions in the unchanged poll choices when editing the text', async () => {
		const { service, pollsRepository, remoteUserResolveService } = createService(note);
		pollsRepository.findOneByOrFail.mockResolvedValue({ noteId: note.id, choices: ['@alice@remote.example', 'Other'], votes: [0, 0], multiple: false, expiresAt: null });
		remoteUserResolveService.resolveUser.mockResolvedValue({ id: 'alice', username: 'alice', host: 'remote.example', uri: 'https://remote.example/users/alice' });
		const result = await service.update(user, note, { text: 'Edited text', cw: null, updatedAt: new Date('2025-02-01') }, true);
		expect(result.mentions).toEqual(['alice']);
	});

	test('keeps direct recipients and does not add a recipient through an edited mention', async () => {
		const directNote = { ...note, visibility: 'specified', visibleUserIds: ['alice'], mentions: ['alice'] } as MiNote;
		const { service, remoteUserResolveService, usersRepository } = createService(directNote);
		remoteUserResolveService.resolveUser.mockResolvedValue({ id: 'bob', host: 'remote.example' });
		usersRepository.findBy.mockResolvedValue([{ id: 'alice', username: 'alice', host: 'remote.example', uri: 'https://remote.example/users/alice' }]);
		const result = await service.update(user, directNote, { text: '@bob@remote.example', cw: null, updatedAt: new Date('2025-02-01') }, true);
		expect(result.mentions).toEqual(['alice']);
		expect(result.visibleUserIds).toEqual(['alice']);
	});

	test('allows the history revision count boundary', async () => {
		const history = Array.from({ length: MAX_NOTE_HISTORY_REVISIONS - 1 }, (_, index) => ({
			createdAt: new Date(index).toISOString(),
			text: `revision-${index}`,
		}));
		const noteWithHistory = { ...note, history } as MiNote;
		const { service, notesRepository } = createService(noteWithHistory);

		await service.update(user, noteWithHistory, {
			text: 'New text',
			cw: null,
			files: [],
			apHashtags: [],
			apEmojis: [],
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		}, true);

		expect(notesRepository.update.mock.calls[0]?.[1].history).toHaveLength(MAX_NOTE_HISTORY_REVISIONS);
	});

	test('rejects before mutation when the history revision count would exceed the limit', async () => {
		const history = Array.from({ length: MAX_NOTE_HISTORY_REVISIONS }, (_, index) => ({
			createdAt: new Date(index).toISOString(),
			text: `revision-${index}`,
		}));
		const noteWithHistory = { ...note, history } as MiNote;
		const { service, notesRepository, globalEventService, searchService } = createService(noteWithHistory);

		await expect(service.update(user, noteWithHistory, {
			text: 'New text',
			cw: null,
			files: [],
			apHashtags: [],
			apEmojis: [],
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		}, false)).rejects.toMatchObject({
			id: NOTE_HISTORY_LIMIT_ERROR_ID,
		});

		expect(notesRepository.update).not.toHaveBeenCalled();
		expect(globalEventService.publishNoteStream).not.toHaveBeenCalled();
		expect(searchService.indexNote).not.toHaveBeenCalled();
	});

	test('allows a history payload below the byte boundary', async () => {
		const history = [{
			createdAt: '2024-01-01T00:00:00.000Z',
			text: 'x'.repeat(MAX_NOTE_HISTORY_BYTES - 2048),
		}];
		const noteWithHistory = { ...note, history } as MiNote;
		const { service, notesRepository } = createService(noteWithHistory);

		await service.update(user, noteWithHistory, {
			text: 'New text',
			cw: null,
			files: [],
			apHashtags: [],
			apEmojis: [],
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		}, true);

		const persistedHistory = notesRepository.update.mock.calls[0]?.[1].history;
		expect(Buffer.byteLength(JSON.stringify(persistedHistory), 'utf8')).toBeLessThanOrEqual(MAX_NOTE_HISTORY_BYTES);
	});

	test('rejects before mutation when the history payload exceeds the byte boundary', async () => {
		const history = [{
			createdAt: '2024-01-01T00:00:00.000Z',
			text: 'x'.repeat(MAX_NOTE_HISTORY_BYTES),
		}];
		const noteWithHistory = { ...note, history } as MiNote;
		const { service, notesRepository, globalEventService, searchService } = createService(noteWithHistory);

		await expect(service.update(user, noteWithHistory, {
			text: 'New text',
			cw: null,
			files: [],
			apHashtags: [],
			apEmojis: [],
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		}, false)).rejects.toMatchObject({
			id: NOTE_HISTORY_LIMIT_ERROR_ID,
		});

		expect(notesRepository.update).not.toHaveBeenCalled();
		expect(globalEventService.publishNoteStream).not.toHaveBeenCalled();
		expect(searchService.indexNote).not.toHaveBeenCalled();
	});

	test('emits no external side effects when persistence fails', async () => {
		const nonLocalOnlyNote = {
			...note,
			localOnly: false,
		} as MiNote;
		const {
			service,
			notesRepository,
			globalEventService,
			searchService,
			userEntityService,
			relayService,
			apRendererService,
			apDeliverManagerService,
		} = createService(nonLocalOnlyNote);
		userEntityService.isLocalUser.mockReturnValue(true);
		notesRepository.update.mockRejectedValueOnce(new Error('database write failed'));

		await expect(service.update(user, nonLocalOnlyNote, {
			text: 'New text',
			cw: null,
			files: [],
			apHashtags: [],
			apEmojis: [],
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		}, false)).rejects.toThrow('database write failed');

		expect(globalEventService.publishNoteStream).not.toHaveBeenCalled();
		expect(searchService.indexNote).not.toHaveBeenCalled();
		expect(apRendererService.renderNote).not.toHaveBeenCalled();
		expect(apDeliverManagerService.createDeliverManager).not.toHaveBeenCalled();
		expect(relayService.deliverToRelays).not.toHaveBeenCalled();
	});

	test('serializes concurrent edits and builds both history revisions from the locked committed note', async () => {
		const { service, notesRepository, pollsRepository, pollVotesRepository, globalEventService, searchService } = createService();
		let persistedNote = { ...note };
		let releaseFirstWrite!: () => void;
		const firstWriteMayFinish = new Promise<void>(resolve => {
			releaseFirstWrite = resolve;
		});
		let signalFirstWrite!: () => void;
		const firstWriteStarted = new Promise<void>(resolve => {
			signalFirstWrite = resolve;
		});
		let transactionTail = Promise.resolve();
		let transactionCount = 0;
		const lockedFindOne = vi.fn(async () => ({ ...persistedNote }));
		const transactionalUpdate = vi.fn(async (_criteria: unknown, patch: Partial<MiNote>) => {
			if (transactionalUpdate.mock.calls.length === 1) {
				signalFirstWrite();
				await firstWriteMayFinish;
			}
			persistedNote = { ...persistedNote, ...patch };
		});
		const transaction = vi.fn(async (callback: (manager: {
			getRepository: (entity?: unknown) => unknown;
		}) => Promise<unknown>) => {
			transactionCount++;
			const previous = transactionTail;
			let releaseTransaction!: () => void;
			transactionTail = new Promise<void>(resolve => {
				releaseTransaction = resolve;
			});
			await previous;
			try {
				return await callback({
					getRepository: (entity?: unknown) => {
						if (entity === MiPoll) return pollsRepository;
						if (entity === MiPollVote) return pollVotesRepository;
						return {
							findOne: lockedFindOne,
							update: transactionalUpdate,
						};
					},
				});
			} finally {
				releaseTransaction();
			}
		});
		Object.assign(notesRepository, {
			manager: { transaction },
		});

		const firstUpdate = service.update(user, note, {
			text: 'First edit',
			cw: null,
			files: [],
			apHashtags: [],
			apEmojis: [],
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		}, false);

		await vi.waitFor(() => {
			expect(transaction).toHaveBeenCalledTimes(1);
		});
		await firstWriteStarted;

		const secondUpdate = service.update(user, note, {
			text: 'Second edit',
			cw: null,
			files: [],
			apHashtags: [],
			apEmojis: [],
			updatedAt: new Date('2025-03-01T00:00:00.000Z'),
		}, false);
		await vi.waitFor(() => {
			expect(transactionCount).toBe(2);
		});

		releaseFirstWrite();
		await Promise.all([firstUpdate, secondUpdate]);

		expect(lockedFindOne).toHaveBeenCalledTimes(4);
		expect(lockedFindOne).toHaveBeenNthCalledWith(1, expect.objectContaining({
			lock: { mode: 'pessimistic_write' },
		}));
		expect(lockedFindOne).toHaveBeenNthCalledWith(2, expect.objectContaining({
			select: { id: true, history: true },
		}));
		expect(persistedNote.text).toBe('Second edit');
		expect(persistedNote.history).toHaveLength(2);
		expect(persistedNote.history?.map(revision => revision.text)).toEqual([
			'Old text',
			'First edit',
		]);
		expect(globalEventService.publishNoteStream).toHaveBeenCalledTimes(2);
		expect(searchService.indexNote).toHaveBeenCalledTimes(2);
	});
	test('rejects an edit that adds prohibited words before mutating the note', async () => {
		const { service, notesRepository } = createService(note, { prohibitedWords: ['forbidden'] });

		await expect(service.update(user, note, {
			text: 'now forbidden text',
			cw: null,
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		})).rejects.toMatchObject({ id: NOTE_PROHIBITED_WORDS_ERROR_ID });

		expect(notesRepository.update).not.toHaveBeenCalled();
	});

	test('rejects a local edit that adds sensitive words to a public note', async () => {
		const publicNote = { ...note, channelId: null } as MiNote;
		const { service, notesRepository } = createService(publicNote, { sensitiveWords: ['spoiler'] });

		await expect(service.update(user, publicNote, {
			text: 'contains spoiler',
			cw: null,
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		})).rejects.toMatchObject({ id: NOTE_SENSITIVE_WORDS_ERROR_ID });

		expect(notesRepository.update).not.toHaveBeenCalled();
	});

	test('allows sensitive words in a non-public note edit', async () => {
		const homeNote = { ...note, visibility: 'home', channelId: null } as MiNote;
		const { service, notesRepository } = createService(homeNote, { sensitiveWords: ['spoiler'] });

		await service.update(user, homeNote, {
			text: 'contains spoiler',
			cw: null,
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		});

		expect(notesRepository.update).toHaveBeenCalled();
	});

	test('delivers the update to remote reply and renote authors from denormalized columns', async () => {
		const replyNote = {
			...note,
			localOnly: false,
			replyId: 'reply-target',
			replyUserId: 'reply-author',
			replyUserHost: 'remote.example',
			renoteUserId: 'renote-author',
			renoteUserHost: 'remote.example',
		} as MiNote;
		const { service, userEntityService, deliverManager, usersRepository } = createService(replyNote);
		userEntityService.isLocalUser.mockReturnValue(true);
		Object.assign(userEntityService, { isRemoteUser: vi.fn().mockReturnValue(true) });

		await service.update(user, replyNote, {
			text: 'New text',
			cw: null,
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		});

		await vi.waitFor(() => expect(deliverManager.execute).toHaveBeenCalled());
		expect(usersRepository.findOneBy).toHaveBeenCalledWith({ id: 'reply-author' });
		expect(usersRepository.findOneBy).toHaveBeenCalledWith({ id: 'renote-author' });
		expect(deliverManager.addDirectRecipe).toHaveBeenCalledWith(expect.objectContaining({ id: 'reply-author' }));
		expect(deliverManager.addDirectRecipe).toHaveBeenCalledWith(expect.objectContaining({ id: 'renote-author' }));
	});

	test('delivers the update to remote users whose mention the edit removed', async () => {
		const mentioningNote = {
			...note,
			localOnly: false,
			text: 'Hello @alice@remote.example',
			mentions: ['removed-remote-user'],
		} as MiNote;
		const { service, userEntityService, deliverManager, usersRepository } = createService(mentioningNote);
		userEntityService.isLocalUser.mockReturnValue(true);
		Object.assign(userEntityService, { isRemoteUser: vi.fn((u: { host: string | null }) => u.host != null) });
		Object.assign(usersRepository, {
			findBy: vi.fn().mockResolvedValue([{ id: 'removed-remote-user', host: 'remote.example' }]),
		});

		await service.update(user, mentioningNote, {
			text: 'Hello everyone',
			cw: null,
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		});

		await vi.waitFor(() => expect(deliverManager.execute).toHaveBeenCalled());
		expect(deliverManager.addDirectRecipe).toHaveBeenCalledWith(expect.objectContaining({ id: 'removed-remote-user' }));
	});

	test.each(['text', 'cw'] as const)('keeps delivering later edits after removing a remote mention added in %s', async (field) => {
		let storedNote = { ...note, localOnly: false, text: 'Initial text', cw: null } as MiNote;
		const { service, lockedNotesRepository, notesRepository, userEntityService, deliverManager, remoteUserResolveService, usersRepository } = createService(storedNote);
		lockedNotesRepository.findOne.mockImplementation(async () => storedNote);
		notesRepository.update.mockImplementation(async (_where, changes) => {
			storedNote = { ...storedNote, ...changes };
		});
		userEntityService.isLocalUser.mockReturnValue(true);
		Object.assign(userEntityService, { isRemoteUser: vi.fn((u: { host: string | null }) => u.host != null) });
		const recipient = { id: 'added-remote-user', host: 'remote.example' };
		remoteUserResolveService.resolveUser.mockResolvedValue(recipient);
		usersRepository.findBy.mockResolvedValue([recipient]);

		for (let edit = 1; edit <= 4; edit++) {
			deliverManager.addDirectRecipe.mockClear();
			deliverManager.execute.mockClear();
			remoteUserResolveService.resolveUser.mockClear();
			await service.update(user, storedNote, {
				text: `Edit ${edit}`,
				cw: null,
				...(edit <= 2 ? { [field]: 'Hello @bob@remote.example' } : {}),
				updatedAt: new Date(`2025-02-0${edit}T00:00:00.000Z`),
			});

			await vi.waitFor(() => expect(deliverManager.execute).toHaveBeenCalledOnce());
			expect(deliverManager.addDirectRecipe).toHaveBeenCalledWith(recipient);
			if (edit <= 2) expect(remoteUserResolveService.resolveUser).toHaveBeenCalledExactlyOnceWith('bob', 'remote.example');
			else expect(remoteUserResolveService.resolveUser).not.toHaveBeenCalled();
		}
	});

	test('does not deliver followers-only edits to removed historical mentions', async () => {
		const followersNote = {
			...note,
			visibility: 'followers' as const,
			localOnly: false,
			text: 'Hello @alice@remote.example',
			mentions: ['removed-remote-user'],
		} as MiNote;
		const { service, userEntityService, deliverManager, usersRepository } = createService(followersNote);
		userEntityService.isLocalUser.mockReturnValue(true);
		Object.assign(userEntityService, { isRemoteUser: vi.fn((u: { host: string | null }) => u.host != null) });
		usersRepository.findBy.mockResolvedValue([{ id: 'removed-remote-user', host: 'remote.example' }]);

		await service.update(user, followersNote, {
			text: 'Updated private followers note',
			cw: null,
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		});

		await vi.waitFor(() => expect(deliverManager.execute).toHaveBeenCalledOnce());
		expect(deliverManager.addDirectRecipe).not.toHaveBeenCalled();
		expect(deliverManager.addFollowersRecipe).toHaveBeenCalledOnce();
	});

	test('updates visibility and visibleUserIds when remote audience narrows', async () => {
		const remoteUser = { id: 'remote-author', uri: 'https://remote.example/users/alice', host: 'remote.example', isBot: false };
		const remoteNote = { ...note, userId: remoteUser.id, userHost: remoteUser.host, visibility: 'public' as const } as MiNote;
		const { service, notesRepository } = createService(remoteNote);

		const updated = await service.update(remoteUser, remoteNote, {
			text: 'Now followers only',
			cw: null,
			apMentions: [],
			visibility: 'followers',
			visibleUserIds: [],
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		});

		expect(updated.visibility).toBe('followers');
		expect(notesRepository.update).toHaveBeenCalledWith(
			{ id: remoteNote.id },
			expect.objectContaining({ visibility: 'followers', visibleUserIds: [] }),
		);
	});

	test('updates attached fileComments atomically after prepareUpdate and leaves drive files untouched on history limit error', async () => {
		const mediaNote = { ...note, fileIds: ['old-file'] } as MiNote;
		const ok = createService(mediaNote);
		await ok.service.update(user, mediaNote, {
			text: mediaNote.text,
			cw: null,
			fileComments: [{ fileId: 'old-file', comment: 'new alt' }],
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		});
		expect(ok.notesRepository.update).toHaveBeenCalledOnce();
		expect(ok.transactionalDriveFilesRepository.update).toHaveBeenCalledWith(
			{ id: 'old-file', userId: 'user-id' },
			{ comment: 'new alt' },
		);

		const maxedNote = {
			...mediaNote,
			history: Array.from({ length: MAX_NOTE_HISTORY_REVISIONS }, (_, i) => ({
				createdAt: new Date(Date.UTC(2025, 0, 1, 0, i)).toISOString(),
				text: `rev-${i}`,
				cw: null,
			})),
		} as MiNote;
		const full = createService(maxedNote);
		await expect(full.service.update(user, maxedNote, {
			text: maxedNote.text,
			cw: null,
			fileComments: [{ fileId: 'old-file', comment: 'should not save' }],
			updatedAt: new Date('2025-02-02T00:00:00.000Z'),
		})).rejects.toMatchObject({ id: NOTE_HISTORY_LIMIT_ERROR_ID });
		expect(full.transactionalDriveFilesRepository.update).not.toHaveBeenCalled();

		const detachedLockedNote = { ...mediaNote, fileIds: [] } as MiNote;
		const concurrent = createService(detachedLockedNote);
		await expect(concurrent.service.update(user, mediaNote, {
			text: 'edited text after concurrent detach',
			cw: null,
			fileComments: [{ fileId: 'old-file', comment: 'new alt' }],
			updatedAt: new Date('2025-02-03T00:00:00.000Z'),
		})).rejects.toMatchObject({ id: NOTE_FILE_NOT_FOUND_ERROR_ID });
		expect(concurrent.notesRepository.update).not.toHaveBeenCalled();
		expect(concurrent.transactionalDriveFilesRepository.update).not.toHaveBeenCalled();
	});

	test('clamps remote AP visibility updates in quiet channels to home and blocks private channel visibilities', async () => {
		const remoteUser = { id: 'remote-author', uri: 'https://remote.example/users/alice', host: 'remote.example', isBot: false };
		const quietChannelNote = {
			...note,
			userId: remoteUser.id,
			userHost: remoteUser.host,
			channelId: 'ch-quiet',
			visibility: 'home' as const,
			visibleUserIds: [],
		} as MiNote;

		const pubAttempt = createService(quietChannelNote);
		const updatedPub = await pubAttempt.service.update(remoteUser, quietChannelNote, {
			text: 'Remote edit carrying AS_PUBLIC',
			cw: null,
			apMentions: [],
			visibility: 'public',
			visibleUserIds: [],
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		});
		expect(updatedPub.visibility).toBe('home');
		expect(pubAttempt.notesRepository.update).toHaveBeenCalledWith(
			{ id: quietChannelNote.id },
			expect.objectContaining({ visibility: 'home', visibleUserIds: [] }),
		);

		const specAttempt = createService(quietChannelNote);
		const updatedSpec = await specAttempt.service.update(remoteUser, quietChannelNote, {
			text: 'Remote edit attempting specified',
			cw: null,
			apMentions: [],
			visibility: 'specified',
			visibleUserIds: ['victim-user'],
			updatedAt: new Date('2025-02-02T00:00:00.000Z'),
		});
		expect(updatedSpec.visibility).toBe('home');
		expect(specAttempt.notesRepository.update).toHaveBeenCalledWith(
			{ id: quietChannelNote.id },
			expect.objectContaining({ visibility: 'home', visibleUserIds: [] }),
		);
	});

	test('delivers local channel home note edits to federated channel followers without author followers or relays', async () => {
		const channelHomeNote = {
			...note,
			channelId: 'ch-quiet',
			visibility: 'home' as const,
			localOnly: false,
		} as MiNote;
		const fixture = createService(channelHomeNote);
		fixture.userEntityService.isLocalUser.mockReturnValue(true);

		await fixture.service.update(user, channelHomeNote, {
			text: 'Edited quiet channel post',
			cw: null,
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		});
		await new Promise(resolve => setTimeout(resolve, 0));

		expect(fixture.deliverManager.addFollowersRecipe).not.toHaveBeenCalled();
		expect(fixture.relayService.deliverToRelays).not.toHaveBeenCalled();
		expect(fixture.channelFederationService.collectFederatedChannelInboxes).toHaveBeenCalledWith('ch-quiet');
		expect(fixture.deliverManager.addInboxes).toHaveBeenCalledWith(new Map([['https://remote.example/inbox', true]]));
	});

	test('preserves legacy specified and followers channel note audiences across remote edits and blocks widening', async () => {
		const remoteUser = { id: 'remote-author', uri: 'https://remote.example/users/alice', host: 'remote.example', isBot: false };

		const legacySpecified = {
			...note,
			userId: remoteUser.id,
			userHost: remoteUser.host,
			channelId: 'ch-broadcast',
			visibility: 'specified' as const,
			visibleUserIds: ['recipient-1', 'recipient-2'],
		} as MiNote;
		const specFixture = createService(legacySpecified);
		specFixture.channelsRepository.findOne.mockResolvedValue({ id: 'ch-broadcast', broadcastToPublicTimeline: true });

		const updatedSpecSame = await specFixture.service.update(remoteUser, legacySpecified, {
			text: 'Edited legacy DM in channel',
			cw: null,
			apMentions: [],
			visibility: 'specified',
			visibleUserIds: ['recipient-1', 'recipient-2'],
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		});
		expect(updatedSpecSame.visibility).toBe('specified');
		expect(updatedSpecSame.visibleUserIds).toEqual(['recipient-1', 'recipient-2']);
		expect(specFixture.notesRepository.update).toHaveBeenCalledWith(
			{ id: legacySpecified.id },
			expect.objectContaining({ visibility: 'specified', visibleUserIds: ['recipient-1', 'recipient-2'] }),
		);

		const specWidenFixture = createService(legacySpecified);
		specWidenFixture.channelsRepository.findOne.mockResolvedValue({ id: 'ch-broadcast', broadcastToPublicTimeline: true });
		const updatedSpecWiden = await specWidenFixture.service.update(remoteUser, legacySpecified, {
			text: 'Attempt to widen to public',
			cw: null,
			apMentions: [],
			visibility: 'public',
			visibleUserIds: [],
			updatedAt: new Date('2025-02-02T00:00:00.000Z'),
		});
		expect(updatedSpecWiden.visibility).toBe('specified');
		expect(updatedSpecWiden.visibleUserIds).toEqual(['recipient-1', 'recipient-2']);

		const legacyFollowers = {
			...note,
			userId: remoteUser.id,
			userHost: remoteUser.host,
			channelId: 'ch-broadcast',
			visibility: 'followers' as const,
			visibleUserIds: [],
		} as MiNote;
		const followersFixture = createService(legacyFollowers);
		followersFixture.channelsRepository.findOne.mockResolvedValue({ id: 'ch-broadcast', broadcastToPublicTimeline: true });

		const updatedFollowersSame = await followersFixture.service.update(remoteUser, legacyFollowers, {
			text: 'Edited legacy followers channel note',
			cw: null,
			apMentions: [],
			visibility: 'followers',
			visibleUserIds: [],
			updatedAt: new Date('2025-02-03T00:00:00.000Z'),
		});
		expect(updatedFollowersSame.visibility).toBe('followers');
		expect(updatedFollowersSame.visibleUserIds).toEqual([]);
		expect(followersFixture.notesRepository.update).toHaveBeenCalledWith(
			{ id: legacyFollowers.id },
			expect.objectContaining({ visibility: 'followers', visibleUserIds: [] }),
		);

		const followersWidenFixture = createService(legacyFollowers);
		followersWidenFixture.channelsRepository.findOne.mockResolvedValue({ id: 'ch-broadcast', broadcastToPublicTimeline: true });
		const updatedFollowersWiden = await followersWidenFixture.service.update(remoteUser, legacyFollowers, {
			text: 'Attempt to widen followers note to home',
			cw: null,
			apMentions: [],
			visibility: 'home',
			visibleUserIds: [],
			updatedAt: new Date('2025-02-04T00:00:00.000Z'),
		});
		expect(updatedFollowersWiden.visibility).toBe('followers');
		expect(updatedFollowersWiden.visibleUserIds).toEqual([]);

		// Narrowing specified recipients removes dropped users while rejecting newly added outsiders.
		const specNarrowFixture = createService(legacySpecified);
		specNarrowFixture.channelsRepository.findOne.mockResolvedValue({ id: 'ch-broadcast', broadcastToPublicTimeline: true });
		const updatedSpecNarrow = await specNarrowFixture.service.update(remoteUser, legacySpecified, {
			text: 'Narrowed to recipient-1 only',
			cw: null,
			apMentions: [],
			visibility: 'specified',
			visibleUserIds: ['recipient-1', 'outsider-3'],
			updatedAt: new Date('2025-02-05T00:00:00.000Z'),
		});
		expect(updatedSpecNarrow.visibility).toBe('specified');
		expect(updatedSpecNarrow.visibleUserIds).toEqual(['recipient-1']);
		expect(specNarrowFixture.notesRepository.update).toHaveBeenCalledWith(
			{ id: legacySpecified.id },
			expect.objectContaining({ visibility: 'specified', visibleUserIds: ['recipient-1'] }),
		);

		// Narrowing legacy followers channel note to specified removes original followers.
		const followersNarrowFixture = createService(legacyFollowers);
		followersNarrowFixture.channelsRepository.findOne.mockResolvedValue({ id: 'ch-broadcast', broadcastToPublicTimeline: true });
		const updatedFollowersNarrow = await followersNarrowFixture.service.update(remoteUser, legacyFollowers, {
			text: 'Narrowed to bob only',
			cw: null,
			apMentions: [],
			visibility: 'specified',
			visibleUserIds: ['bob'],
			updatedAt: new Date('2025-02-06T00:00:00.000Z'),
		});
		expect(updatedFollowersNarrow.visibility).toBe('specified');
		expect(updatedFollowersNarrow.visibleUserIds).toEqual(['bob']);
		expect(followersNarrowFixture.notesRepository.update).toHaveBeenCalledWith(
			{ id: legacyFollowers.id },
			expect.objectContaining({ visibility: 'specified', visibleUserIds: ['bob'] }),
		);
	});

	test('syncs WithFiles fanout timelines when top-level note edits add or remove files', async () => {
		const metaOpts = {
			enableFanoutTimeline: true,
			perLocalUserUserTimelineCacheMax: 300,
			perUserHomeTimelineCacheMax: 300,
		};

		const removeNote = { ...note, id: 'note-remove-files', fileIds: ['old-file'], replyId: null, channelId: null, visibility: 'public' } as MiNote;
		const removeFixture = createService(removeNote, metaOpts);
		removeFixture.userEntityService.isLocalUser.mockReturnValue(true);
		await removeFixture.service.update(user, removeNote, {
			text: 'Now text only',
			cw: null,
			files: [],
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		}, true);
		expect(removeFixture.fanoutTimelineService.remove).toHaveBeenCalledWith('userTimelineWithFiles:user-id', 'note-remove-files');
		expect(removeFixture.fanoutTimelineService.remove).toHaveBeenCalledWith('homeTimelineWithFiles:user-id', 'note-remove-files');
		expect(removeFixture.fanoutTimelineService.remove).toHaveBeenCalledWith('localTimelineWithFiles', 'note-remove-files');

		const addNote = { ...note, id: 'note-add-files', fileIds: [], replyId: null, channelId: null, visibility: 'public' } as MiNote;
		const addFixture = createService(addNote, metaOpts);
		addFixture.userEntityService.isLocalUser.mockReturnValue(true);
		await addFixture.service.update(user, addNote, {
			text: 'Now with image',
			cw: null,
			files: [{ id: 'new-file', isSensitive: false } as never],
			updatedAt: new Date('2025-02-02T00:00:00.000Z'),
		}, true);
		expect(addFixture.fanoutTimelineService.upsert).toHaveBeenCalledWith('userTimelineWithFiles:user-id', 'note-add-files', 150);
		expect(addFixture.fanoutTimelineService.upsert).toHaveBeenCalledWith('homeTimelineWithFiles:user-id', 'note-add-files', 150);
		expect(addFixture.fanoutTimelineService.upsert).toHaveBeenCalledWith('localTimelineWithFiles', 'note-add-files', 500);

		const fanoutGraphFixture = createService(addNote, { ...metaOpts, perUserListTimelineCacheMax: 200 } as never);
		Object.assign(fanoutGraphFixture.service, {
			followingsRepository: {
				find: vi.fn().mockResolvedValue([{ followerId: 'follower-1', withReplies: true }]),
			},
			userListMembershipsRepository: {
				find: vi.fn().mockResolvedValue([{ userListId: 'list-1', userListUserId: 'follower-1', withReplies: true }]),
			},
		});
		await fanoutGraphFixture.service.update(user, addNote, {
			text: 'Now with image for followers and lists',
			cw: null,
			files: [{ id: 'new-file', isSensitive: false } as never],
			updatedAt: new Date('2025-02-02T12:00:00.000Z'),
		}, true);
		expect(fanoutGraphFixture.fanoutTimelineService.upsert).toHaveBeenCalledWith('homeTimelineWithFiles:follower-1', 'note-add-files', 150);
		expect(fanoutGraphFixture.fanoutTimelineService.upsert).toHaveBeenCalledWith('userListTimelineWithFiles:list-1', 'note-add-files', 100);

		const dmNote = { ...note, id: 'note-dm-files', fileIds: [], replyId: null, channelId: null, visibility: 'specified', visibleUserIds: ['bob'] } as MiNote;
		const dmFixture = createService(dmNote, metaOpts);
		dmFixture.userEntityService.isLocalUser.mockReturnValue(true);
		await dmFixture.service.update(user, dmNote, {
			text: 'DM with image',
			cw: null,
			files: [{ id: 'new-file', isSensitive: false } as never],
			updatedAt: new Date('2025-02-03T00:00:00.000Z'),
		}, true);
		expect(dmFixture.fanoutTimelineService.upsert).not.toHaveBeenCalled();
		expect(dmFixture.fanoutTimelineService.remove).not.toHaveBeenCalled();
	});

	test('updates fileSensitives atomically after snapshotting previous revision and skips drive writes on history limit failure', async () => {
		const targetNote = { ...note, fileIds: ['old-file'] } as MiNote;
		const fixture = createService(targetNote);
		fixture.noteEntityService.pack.mockResolvedValueOnce({
			files: [{ ...oldFile, isSensitive: false }],
			emojis: { party: 'https://cdn.example/party.webp' },
			channel: { isSensitive: false },
		});
		await fixture.service.update(user, targetNote, {
			text: 'Marked image sensitive',
			cw: null,
			fileSensitives: [{ fileId: 'old-file', isSensitive: true }],
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		});
		expect(fixture.notesRepository.update.mock.calls[0]?.[1].history[0].sensitive).toBe(false);
		expect(fixture.notesRepository.update.mock.calls[0]?.[1].history[0].files[0].isSensitive).toBe(false);
		expect(fixture.transactionalDriveFilesRepository.update).toHaveBeenCalledWith(
			{ id: 'old-file', userId: 'user-id' },
			{ isSensitive: true },
		);

		const fullHistory = Array.from({ length: MAX_NOTE_HISTORY_REVISIONS }, (_, i) => ({
			createdAt: `2025-01-${String((i % 28) + 1).padStart(2, '0')}T00:00:00.000Z`,
			text: `rev-${i}`,
		}));
		const fullFixture = createService({ ...targetNote, history: fullHistory } as MiNote);
		await expect(fullFixture.service.update(user, { ...targetNote, history: fullHistory } as MiNote, {
			text: 'Exceeds limit',
			cw: null,
			fileSensitives: [{ fileId: 'old-file', isSensitive: true }],
			updatedAt: new Date('2025-02-02T00:00:00.000Z'),
		})).rejects.toMatchObject({ id: NOTE_HISTORY_LIMIT_ERROR_ID });
		expect(fullFixture.transactionalDriveFilesRepository.update).not.toHaveBeenCalled();
	});

	test('does not deliver followers-only quote edits directly to an unfollowed remote quoted author', async () => {
		const followersQuote = {
			...note,
			visibility: 'followers' as const,
			localOnly: false,
			replyId: 'reply-target',
			replyUserId: 'reply-author',
			replyUserHost: 'remote.example',
			renoteId: 'quoted-note',
			renoteUserId: 'quoted-author',
			renoteUserHost: 'other.example',
			channelId: null,
		} as MiNote;
		const fixture = createService(followersQuote);
		fixture.userEntityService.isLocalUser.mockReturnValue(true);
		Object.assign(fixture.userEntityService, { isRemoteUser: vi.fn().mockReturnValue(true) });

		await fixture.service.update(user, followersQuote, {
			text: 'Followers-only commentary',
			cw: null,
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		});
		await vi.waitFor(() => expect(fixture.deliverManager.execute).toHaveBeenCalled());

		expect(fixture.deliverManager.addDirectRecipe).toHaveBeenCalledWith(expect.objectContaining({ id: 'reply-author' }));
		expect(fixture.deliverManager.addDirectRecipe).not.toHaveBeenCalledWith(expect.objectContaining({ id: 'quoted-author' }));
		expect(fixture.deliverManager.addFollowersRecipe).toHaveBeenCalled();
	});

	test('clamps remote public edits against local silencedHosts/sensitiveWords, unindexes narrowed notes, and registers newly added hashtags', async () => {
		const remoteUser = { id: 'remote-author', uri: 'https://silenced.example/users/bob', host: 'silenced.example', isBot: false };
		const remoteNote = {
			...note,
			userId: remoteUser.id,
			userHost: remoteUser.host,
			channelId: null,
			visibility: 'home' as const,
			tags: ['existing'],
		} as MiNote;
		const silencedFixture = createService(remoteNote, { silencedHosts: ['silenced.example'] } as never);
		const updatedRemote = await silencedFixture.service.update(remoteUser, remoteNote, {
			text: 'Trying to widen #existing #BrandNew',
			cw: null,
			apMentions: [],
			visibility: 'public',
			updatedAt: new Date('2025-02-01T00:00:00.000Z'),
		});
		expect(updatedRemote.visibility).toBe('home');
		expect(silencedFixture.hashtagService.updateHashtags).toHaveBeenCalledWith(remoteUser, ['brandnew']);

		const roleAndSilencedFixture = createService({ ...remoteNote, visibility: 'followers' as const }, { silencedHosts: ['silenced.example'] } as never);
		roleAndSilencedFixture.roleService.getUserPolicies.mockResolvedValue({ canPublicNote: false, mentionLimit: 20 });
		const clampedRoleRemote = await roleAndSilencedFixture.service.update(remoteUser, { ...remoteNote, visibility: 'followers' as const }, {
			text: 'Role restricted on silenced host',
			cw: null,
			apMentions: [],
			visibility: 'public',
			updatedAt: new Date('2025-02-01T06:00:00.000Z'),
		});
		expect(clampedRoleRemote.visibility).toBe('followers');

		const undefUserNote = { ...note, user: undefined } as unknown as MiNote;
		const streamFixture = createService(undefUserNote);
		await streamFixture.service.update(
			{ id: 'user-id', uri: null, host: null, isBot: false, requireSigninToViewContents: true },
			undefUserNote,
			{
				text: 'Stream author policy preserved',
				cw: null,
				updatedAt: new Date('2025-02-01T12:00:00.000Z'),
			},
		);
		expect(streamFixture.globalEventService.publishNoteStream.mock.calls[0]?.[0].user).toMatchObject({
			requireSigninToViewContents: true,
		});

		const narrowedFixture = createService({ ...remoteNote, visibility: 'public' as const });
		await narrowedFixture.service.update(remoteUser, { ...remoteNote, visibility: 'public' as const }, {
			text: 'Now followers only',
			cw: null,
			apMentions: [],
			visibility: 'followers',
			updatedAt: new Date('2025-02-02T00:00:00.000Z'),
		});
		expect(narrowedFixture.searchService.unindexNote).toHaveBeenCalledOnce();
		expect(narrowedFixture.searchService.indexNote).not.toHaveBeenCalled();
	});

	test('allows local unidirectional visibility narrowing, prunes fanout and unauthorized pure renotes, and rejects widening', async () => {
		const publicNote = {
			...note,
			id: 'note-local-narrow',
			visibility: 'public' as const,
			localOnly: false,
			channelId: null,
			replyId: null,
		} as MiNote;
		const fixture = createService(publicNote, { enableFanoutTimeline: true });
		fixture.userEntityService.isLocalUser.mockReturnValue(true);
		const deleteSpy = vi.fn().mockResolvedValue(undefined);
		Object.assign(fixture.notesRepository, {
			find: vi.fn().mockResolvedValue([
				{ id: 'pure-renote-1', userId: 'stranger-1', renoteId: publicNote.id, fileIds: [], visibility: 'public', channelId: null },
			]),
		});
		fixture.usersRepository.findBy.mockResolvedValue([{ id: 'stranger-1', host: null }] as never);
		Object.assign(fixture.service, {
			noteDeleteService: { delete: deleteSpy },
			followingsRepository: {
				find: vi.fn().mockResolvedValue([{ followerId: 'follower-1' }]),
			},
			userListMembershipsRepository: {
				find: vi.fn().mockResolvedValue([
					{ userListId: 'list-follower', userListUserId: 'follower-1' },
					{ userListId: 'list-stranger', userListUserId: 'stranger-1' },
				]),
			},
		});

		const narrowed = await fixture.service.update(user, publicNote, {
			text: 'Narrowed to followers',
			cw: null,
			visibility: 'followers',
			updatedAt: new Date('2025-02-05T00:00:00.000Z'),
		});
		await vi.waitFor(() => expect(fixture.deliverManager.execute).toHaveBeenCalled());

		expect(narrowed.visibility).toBe('followers');
		expect(fixture.fanoutTimelineService.remove).toHaveBeenCalledWith('localTimeline', publicNote.id);
		expect(fixture.fanoutTimelineService.remove).toHaveBeenCalledWith('localTimelineWithFiles', publicNote.id);
		expect(fixture.fanoutTimelineService.remove).toHaveBeenCalledWith('userListTimeline:list-stranger', publicNote.id);
		expect(fixture.fanoutTimelineService.remove).not.toHaveBeenCalledWith('userListTimeline:list-follower', publicNote.id);
		expect(deleteSpy).toHaveBeenCalledOnce();
		expect(fixture.relayService.deliverToRelays).not.toHaveBeenCalled();

		const publicToHomeNote = {
			...note,
			id: 'note-public-to-home',
			visibility: 'public' as const,
			localOnly: false,
			channelId: null,
			replyId: null,
		} as MiNote;
		const homeFixture = createService(publicToHomeNote, { enableFanoutTimeline: true });
		homeFixture.userEntityService.isLocalUser.mockReturnValue(true);
		Object.assign(homeFixture.notesRepository, {
			find: vi.fn().mockResolvedValue([
				{ id: 'public-pure-renote', userId: 'stranger-1', renoteId: publicToHomeNote.id, fileIds: [], visibility: 'public', channelId: null },
			]),
		});
		await homeFixture.service.update(user, publicToHomeNote, {
			text: 'Unlisted to home',
			cw: null,
			visibility: 'home',
			updatedAt: new Date('2025-02-05T12:00:00.000Z'),
		});
		await vi.waitFor(() => expect(homeFixture.deliverManager.execute).toHaveBeenCalled());
		expect(homeFixture.relayService.deliverToRelays).toHaveBeenCalledOnce();
		expect(homeFixture.notesRepository.update).toHaveBeenCalledWith(
			expect.objectContaining({ id: expect.anything() }),
			{ visibility: 'home' },
		);
		expect(homeFixture.fanoutTimelineService.remove).toHaveBeenCalledWith('localTimeline', 'public-pure-renote');

		const followersNote = { ...publicNote, visibility: 'followers' as const } as MiNote;
		const widenFixture = createService(followersNote);
		await expect(widenFixture.service.update(user, followersNote, {
			text: 'Try to widen',
			cw: null,
			visibility: 'home',
			updatedAt: new Date('2025-02-06T00:00:00.000Z'),
		})).rejects.toMatchObject({ id: NOTE_CANNOT_CHANGE_VISIBILITY_ERROR_ID });
	});

	test('snapshots prior poll tallies before resetting votes on choice/multiple edits and preserves votes on deadline-only edits', async () => {
		const pollNote = {
			...note,
			id: 'note-id',
			hasPoll: true,
		} as MiNote;
		const resetFixture = createService(pollNote);
		const futureDeadline = new Date(Date.now() + 3600 * 1000);

		const resetResult = await resetFixture.service.update(user, pollNote, {
			text: 'Poll options updated',
			cw: null,
			poll: {
				choices: ['new A', 'new B', 'new C'],
				multiple: false,
				expiresAt: futureDeadline,
			},
			updatedAt: new Date('2025-02-07T00:00:00.000Z'),
		});

		expect(resetResult.history?.at(-1)).toMatchObject({
			pollVotersCount: 4,
			poll: {
				multiple: true,
				expiresAt: null,
				choices: [
					{ text: 'old A', votes: 3, isVoted: false },
					{ text: 'old B', votes: 2, isVoted: false },
				],
			},
		});
		expect(resetFixture.pollVotesRepository.delete).toHaveBeenCalledWith({ noteId: 'note-id' });
		expect(resetFixture.pollsRepository.update).toHaveBeenCalledWith(
			{ noteId: 'note-id' },
			{
				choices: ['new A', 'new B', 'new C'],
				multiple: false,
				expiresAt: futureDeadline,
				votes: [0, 0, 0],
			},
		);
		expect(resetFixture.globalEventService.publishNoteStream).toHaveBeenCalledWith(
			expect.anything(),
			'updated',
			expect.objectContaining({
				pollVotesReset: true,
				poll: {
					multiple: false,
					expiresAt: futureDeadline.toISOString(),
					choices: [
						{ text: 'new A', votes: 0, isVoted: false },
						{ text: 'new B', votes: 0, isVoted: false },
						{ text: 'new C', votes: 0, isVoted: false },
					],
				},
			}),
		);

		const deadlineFixture = createService(pollNote);
		await deadlineFixture.service.update(user, pollNote, {
			text: 'Only deadline extended',
			cw: null,
			poll: {
				choices: ['old A', 'old B'],
				multiple: true,
				expiresAt: futureDeadline,
			},
			updatedAt: new Date('2025-02-07T01:00:00.000Z'),
		});
		expect(deadlineFixture.pollVotesRepository.delete).not.toHaveBeenCalled();
		expect(deadlineFixture.pollsRepository.update).toHaveBeenCalledWith(
			{ noteId: 'note-id' },
			{ expiresAt: futureDeadline },
		);
		expect(deadlineFixture.globalEventService.publishNoteStream).toHaveBeenCalledWith(
			expect.anything(),
			'updated',
			expect.objectContaining({
				pollVotesReset: false,
				poll: {
					multiple: true,
					expiresAt: futureDeadline.toISOString(),
					choices: [
						{ text: 'old A', votes: 3, isVoted: false },
						{ text: 'old B', votes: 2, isVoted: false },
					],
				},
			}),
		);

		const nonPollNote = { ...note, id: 'plain-note', hasPoll: false } as MiNote;
		const nonPollFixture = createService(nonPollNote);
		await expect(nonPollFixture.service.update(user, nonPollNote, {
			text: 'Cannot add poll',
			cw: null,
			poll: { choices: ['A', 'B'], multiple: false, expiresAt: null },
			updatedAt: new Date('2025-02-07T02:00:00.000Z'),
		})).rejects.toMatchObject({ id: NOTE_CANNOT_EDIT_POLL_ERROR_ID });

		const expiredFixture = createService(pollNote);
		await expect(expiredFixture.service.update(user, pollNote, {
			text: 'Expired deadline',
			cw: null,
			poll: {
				choices: ['new A', 'new B'],
				multiple: true,
				expiresAt: new Date(Date.now() - 1000),
			},
			updatedAt: new Date('2025-02-07T03:00:00.000Z'),
		})).rejects.toMatchObject({ id: NOTE_POLL_ALREADY_EXPIRED_ERROR_ID });
	});

	test('removes narrowed note from global and per-user featured rankings when visibility leaves public', async () => {
		const publicNote = { ...note, id: 'feat-note-1', visibility: 'public' } as MiNote;
		const fixture = createService(publicNote);
		const featuredService = {
			removeGlobalNoteFromRanking: vi.fn().mockResolvedValue(undefined),
			removePerUserNoteFromRanking: vi.fn().mockResolvedValue(undefined),
			removeInChannelNoteFromRanking: vi.fn().mockResolvedValue(undefined),
		};
		Object.assign(fixture.service, { featuredService });

		await fixture.service.update(user, publicNote, {
			text: 'Narrowed to followers',
			cw: null,
			visibility: 'followers',
			updatedAt: new Date('2025-02-08T00:00:00.000Z'),
		});

		expect(featuredService.removeGlobalNoteFromRanking).toHaveBeenCalledWith('feat-note-1');
		expect(featuredService.removePerUserNoteFromRanking).toHaveBeenCalledWith(publicNote.userId, 'feat-note-1');
	});
});
