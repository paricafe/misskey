/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Bull from 'bullmq';
import { describe, expect, test, vi } from 'vitest';
import { ApiError } from '@/server/api/error.js';
import { pollVoteErrors } from '@/core/PollVoteService.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import {
	MAX_NOTE_HISTORY_BYTES,
	MAX_NOTE_HISTORY_REVISIONS,
	NOTE_HISTORY_LIMIT_ERROR_ID,
	NoteUpdateService,
} from '@/core/NoteUpdateService.js';
import { ApInboxService } from '../ApInboxService.js';
import { MiNote } from '@/models/Note.js';
import { MiPoll } from '@/models/content-models.js';
import { ApNoteService } from './ApNoteService.js';
import { ApQuestionService } from './ApQuestionService.js';

function createService(originNoteOverrides: Record<string, unknown> = {}) {
	const noteUpdateService = {
		isUpdateAlreadyApplied: vi.fn((
			note: { updatedAt?: Date | null; history?: Array<{ createdAt: string }> | null },
			updatedAt: Date,
		) => NoteUpdateService.prototype.isUpdateAlreadyApplied(note as never, updatedAt)),
		assertHistoryLimit: vi.fn(),
		assertMentionLimit: vi.fn().mockResolvedValue(undefined),
		update: vi.fn().mockResolvedValue(undefined),
		withHistory: vi.fn(async (note: unknown) => note),
	};
	const apImageService = { resolveImage: vi.fn() };
	const apPersonService = {
		resolvePerson: vi.fn().mockResolvedValue({
			id: 'remote-user',
			host: 'remote.example',
		}),
	};
	const extractEmojis = vi.fn().mockResolvedValue([]);
	const originNote = {
		id: 'origin-note',
		uri: 'https://remote.example/notes/1',
		userId: 'remote-user',
		fileIds: ['existing-file'],
		...originNoteOverrides,
	};
	let lockOwner: string | null = null;
	const redisClient = {
		set: vi.fn(async (_key: string, identifier: string) => {
			if (lockOwner != null) return null;
			lockOwner = identifier;
			return 'OK';
		}),
		get: vi.fn(async () => lockOwner),
		del: vi.fn(async () => {
			lockOwner = null;
			return 1;
		}),
		eval: vi.fn(async (script: string, _keyCount: number, _key: string, identifier: string) => {
			if (lockOwner !== identifier) return 0;
			if (script.includes('del')) lockOwner = null;
			return 1;
		}),
	};
	const notesRepository = {
		findOneBy: vi.fn().mockResolvedValue(originNote),
	};
	const apMfmService = { htmlToMfm: vi.fn().mockReturnValue('edited text') };
	const apAudienceService = {
		parseAudience: vi.fn().mockResolvedValue({ visibility: 'public', visibleUsers: [] }),
	};
	const apMentionService = {
		extractApMentionObjects: vi.fn().mockReturnValue([]),
		extractApMentions: vi.fn().mockResolvedValue([]),
	};
	const service = Object.create(ApNoteService.prototype) as ApNoteService;
	Object.assign(service, {
		config: { url: 'https://local.example' },
		redisClient,
		notesRepository,
		apMfmService,
		apAudienceService,
		apPersonService,
		apResolverService: { createResolver: vi.fn().mockResolvedValue({ resolve: vi.fn(async (v: unknown) => v) }) },
		apMentionService,
		apImageService,
		noteUpdateService,
		utilityService: { isMediaSilencedHost: () => false },
		meta: { mediaSilencedHosts: [] },
		logger: { info: vi.fn() },
	});
	Object.defineProperty(service, 'extractEmojis', {
		value: extractEmojis,
	});

	return {
		service,
		noteUpdateService,
		apImageService,
		apPersonService,
		apAudienceService,
		apMentionService,
		apMfmService,
		extractEmojis,
		originNote,
		redisClient,
		notesRepository,
	};
}

const update = {
	id: 'https://remote.example/notes/1',
	type: 'Note',
	attributedTo: 'https://remote.example/users/alice',
	updated: '2025-02-01T00:00:00.000Z',
	content: '<p>edited text</p>',
};

describe(ApNoteService, () => {
	test('rejects an ActivityPub update whose resolved author does not own the cached note before preparing or resolving content', async () => {
		const {
			service,
			noteUpdateService,
			apImageService,
			extractEmojis,
		} = createService({ userId: 'different-remote-user' });

		await expect(service.updateNote({
			...update,
			attachment: [{ type: 'Document', url: 'https://remote.example/files/new.png' }],
		} as never)).rejects.toThrow('note author does not match');

		expect(noteUpdateService.assertHistoryLimit).not.toHaveBeenCalled();
		expect(apImageService.resolveImage).not.toHaveBeenCalled();
		expect(extractEmojis).not.toHaveBeenCalled();
		expect(noteUpdateService.update).not.toHaveBeenCalled();
	});

	test('skips an ActivityPub update for a note that is not stored before resolving its author', async () => {
		const { service, notesRepository, apPersonService, noteUpdateService } = createService();
		notesRepository.findOneBy.mockResolvedValueOnce(null);

		await expect(service.updateNote(update as never)).resolves.toBe('skip: note is not registered');

		expect(apPersonService.resolvePerson).not.toHaveBeenCalled();
		expect(noteUpdateService.update).not.toHaveBeenCalled();
	});

	test.each([
		['missing', undefined],
		['malformed', 'not a date'],
	])('rejects an ActivityPub update with a %s updated timestamp as an invalid Note', async (_label, updated) => {
		const { service, apPersonService, noteUpdateService } = createService();

		await expect(service.updateNote({ ...update, updated } as never)).rejects.toMatchObject({
			id: 'd450b8a9-48e4-4dab-ae36-f4db763fda7c',
		});

		expect(apPersonService.resolvePerson).not.toHaveBeenCalled();
		expect(noteUpdateService.update).not.toHaveBeenCalled();
	});

	test('preserves attachments when an ActivityPub update omits attachment', async () => {
		const { service, noteUpdateService, apImageService, originNote } = createService();

		await service.updateNote(update as never);

		const option = noteUpdateService.update.mock.calls[0]?.[2];
		expect(option.files).toBeUndefined();
		expect(apImageService.resolveImage).not.toHaveBeenCalled();
		expect(noteUpdateService.assertHistoryLimit).toHaveBeenCalledWith(expect.objectContaining({ id: 'remote-user' }), originNote);
		expect(noteUpdateService.update.mock.calls[0]).toHaveLength(4);
	});

	test('removes attachments when an ActivityPub update explicitly sends an empty attachment array', async () => {
		const { service, noteUpdateService, apImageService } = createService();

		await service.updateNote({ ...update, attachment: [] } as never);

		const option = noteUpdateService.update.mock.calls[0]?.[2];
		expect(option.files).toEqual([]);
		expect(apImageService.resolveImage).not.toHaveBeenCalled();
	});

	test('passes resolved ActivityPub Mention tags to the update service', async () => {
		const { service, noteUpdateService, apMentionService } = createService();
		const mentioned = { id: 'mentioned-user', username: 'bob', host: 'other.example' };
		const tag = [{ type: 'Mention', href: 'https://other.example/users/bob', name: '@bob@other.example' }];
		apMentionService.extractApMentions.mockResolvedValue([mentioned]);

		await service.updateNote({ ...update, tag } as never);

		expect(apMentionService.extractApMentions).toHaveBeenCalledWith(tag, expect.anything());
		expect(noteUpdateService.update.mock.calls[0]?.[2]).toMatchObject({ apMentions: [mentioned] });
	});

	test('passes hashtag and quote options when converting an edited ActivityPub note', async () => {
		const { service, apMfmService } = createService();
		const tag = [{ type: 'Hashtag', name: '#example' }];
		await service.updateNote({ ...update, tag, quoteUrl: 'https://other.example/notes/quoted' } as never);
		expect(apMfmService.htmlToMfm).toHaveBeenCalledWith(update.content, { tag, hasQuote: true });
	});

	test.each([
		['revision count', {
			history: Array.from({ length: MAX_NOTE_HISTORY_REVISIONS }, (_, index) => ({
				createdAt: new Date(index).toISOString(),
				text: `revision-${index}`,
			})),
		}],
		['byte size', {
			history: [{
				createdAt: '2024-01-01T00:00:00.000Z',
				text: 'x'.repeat(MAX_NOTE_HISTORY_BYTES),
			}],
		}],
	])('rejects a %s overflow before resolving incoming attachments', async (_label, originNoteOverrides) => {
		const { service, noteUpdateService, apImageService } = createService(originNoteOverrides);
		noteUpdateService.assertHistoryLimit.mockImplementationOnce(() => {
			throw new IdentifiableError(NOTE_HISTORY_LIMIT_ERROR_ID, 'Note edit history limit exceeded.');
		});

		await expect(service.updateNote({
			...update,
			attachment: [{ type: 'Document', url: 'https://remote.example/files/new.png' }],
		} as never)).rejects.toMatchObject({
			id: NOTE_HISTORY_LIMIT_ERROR_ID,
		});

		expect(noteUpdateService.assertHistoryLimit).toHaveBeenCalledOnce();
		expect(apImageService.resolveImage).not.toHaveBeenCalled();
		expect(noteUpdateService.update).not.toHaveBeenCalled();
	});

	test('treats an already-seen update as a no-op before a full-history preflight or attachment resolution', async () => {
		const history = Array.from({ length: MAX_NOTE_HISTORY_REVISIONS }, (_, index) => ({
			createdAt: index === 0 ? update.updated : new Date(index).toISOString(),
			text: `revision-${index}`,
		}));
		const {
			service,
			noteUpdateService,
			apImageService,
			apPersonService,
			extractEmojis,
			originNote,
		} = createService({ history });
		noteUpdateService.assertHistoryLimit.mockImplementationOnce(() => {
			throw new IdentifiableError(NOTE_HISTORY_LIMIT_ERROR_ID, 'Note edit history limit exceeded.');
		});

		await expect(service.updateNote({
			...update,
			attachment: [{ type: 'Document', url: 'https://remote.example/files/new.png' }],
		} as never)).resolves.toBeUndefined();

		expect(noteUpdateService.isUpdateAlreadyApplied).toHaveBeenCalledWith(
			originNote,
			new Date(update.updated),
		);
		expect(apPersonService.resolvePerson).toHaveBeenCalledOnce();
		expect(noteUpdateService.assertHistoryLimit).not.toHaveBeenCalled();
		expect(apImageService.resolveImage).not.toHaveBeenCalled();
		expect(extractEmojis).not.toHaveBeenCalled();
		expect(noteUpdateService.update).not.toHaveBeenCalled();
	});

	test('treats a replay of the current version as a no-op before resolving any side effects', async () => {
		const history = Array.from({ length: MAX_NOTE_HISTORY_REVISIONS }, (_, index) => ({
			createdAt: new Date(index).toISOString(),
			text: `revision-${index}`,
		}));
		const {
			service,
			noteUpdateService,
			apImageService,
			apPersonService,
			extractEmojis,
		} = createService({
			updatedAt: new Date(update.updated),
			history,
		});
		noteUpdateService.assertHistoryLimit.mockImplementationOnce(() => {
			throw new IdentifiableError(NOTE_HISTORY_LIMIT_ERROR_ID, 'Note edit history limit exceeded.');
		});

		await expect(service.updateNote({
			...update,
			attachment: [{ type: 'Document', url: 'https://remote.example/files/new.png' }],
		} as never)).resolves.toBeUndefined();

		expect(apPersonService.resolvePerson).toHaveBeenCalledOnce();
		expect(noteUpdateService.assertHistoryLimit).not.toHaveBeenCalled();
		expect(apImageService.resolveImage).not.toHaveBeenCalled();
		expect(extractEmojis).not.toHaveBeenCalled();
		expect(noteUpdateService.update).not.toHaveBeenCalled();
	});

	test('treats a stale update absent from history as a repeatable no-op before resolving any side effects', async () => {
		const {
			service,
			noteUpdateService,
			apImageService,
			apPersonService,
			extractEmojis,
		} = createService({
			updatedAt: new Date('2025-03-01T00:00:00.000Z'),
			history: [],
		});
		const staleUpdate = {
			...update,
			updated: '2025-01-01T00:00:00.000Z',
			attachment: [{ type: 'Document', url: 'https://remote.example/files/new.png' }],
		};

		await expect(service.updateNote(staleUpdate as never)).resolves.toBeUndefined();
		await expect(service.updateNote(staleUpdate as never)).resolves.toBeUndefined();

		expect(noteUpdateService.isUpdateAlreadyApplied).toHaveBeenCalledTimes(2);
		expect(apPersonService.resolvePerson).toHaveBeenCalledTimes(2);
		expect(noteUpdateService.assertHistoryLimit).not.toHaveBeenCalled();
		expect(apImageService.resolveImage).not.toHaveBeenCalled();
		expect(extractEmojis).not.toHaveBeenCalled();
		expect(noteUpdateService.update).not.toHaveBeenCalled();
	});

	test('rejects a stale update whose resolved author does not own the cached note', async () => {
		const {
			service,
			noteUpdateService,
			apImageService,
			extractEmojis,
		} = createService({
			userId: 'different-remote-user',
			updatedAt: new Date('2025-03-01T00:00:00.000Z'),
		});

		await expect(service.updateNote({
			...update,
			updated: '2025-01-01T00:00:00.000Z',
			attachment: [{ type: 'Document', url: 'https://remote.example/files/new.png' }],
		} as never)).rejects.toThrow('note author does not match');

		expect(noteUpdateService.assertHistoryLimit).not.toHaveBeenCalled();
		expect(apImageService.resolveImage).not.toHaveBeenCalled();
		expect(extractEmojis).not.toHaveBeenCalled();
		expect(noteUpdateService.update).not.toHaveBeenCalled();
	});

	test('retries a concurrent AP update within the acquisition budget and re-reads committed state before resolving its attachment', async () => {
		const {
			service,
			noteUpdateService,
			apImageService,
			notesRepository,
		} = createService({ history: [] });
		let currentNote = {
			id: 'origin-note',
			uri: 'https://remote.example/notes/1',
			userId: 'remote-user',
			fileIds: ['existing-file'],
			updatedAt: null as Date | null,
			history: [] as Array<{ createdAt: string; text: string }>,
		};
		notesRepository.findOneBy.mockImplementation(async () => ({ ...currentNote }));

		let lockOwner: string | null = null;
		const redisClient = {
			set: vi.fn(async (_key: string, identifier: string) => {
				if (lockOwner == null) {
					lockOwner = identifier;
					return 'OK';
				}
				return null;
			}),
			get: vi.fn(async () => lockOwner),
			del: vi.fn(async () => {
				lockOwner = null;
				return 1;
			}),
			eval: vi.fn(async (script: string, _keyCount: number, _key: string, identifier: string) => {
				if (lockOwner !== identifier) return 0;
				if (script.includes('del')) {
					lockOwner = null;
				}
				return 1;
			}),
		};
		Object.assign(service, { redisClient });

		let releaseFirstAttachment!: () => void;
		const firstAttachmentMayFinish = new Promise<void>(resolve => {
			releaseFirstAttachment = resolve;
		});
		apImageService.resolveImage.mockImplementationOnce(async () => {
			await firstAttachmentMayFinish;
			return { id: 'new-file' };
		});
		noteUpdateService.update.mockImplementationOnce(async (_actor, lockedNote, data) => {
			currentNote = {
				...currentNote,
				...lockedNote,
				updatedAt: data.updatedAt,
				history: [{
					createdAt: '2025-01-01T00:00:00.000Z',
					text: 'Old text',
				}],
			};
		});
		const concurrentUpdate = {
			...update,
			attachment: [{ type: 'Document', url: 'https://remote.example/files/new.png' }],
		};

		const first = service.updateNote(concurrentUpdate as never);
		await vi.waitFor(() => {
			expect(apImageService.resolveImage).toHaveBeenCalledOnce();
		});

		const second = service.updateNote(concurrentUpdate as never);
		await vi.waitFor(() => {
			expect(redisClient.set).toHaveBeenCalledTimes(2);
		});
		expect(notesRepository.findOneBy).toHaveBeenCalledOnce();
		expect(noteUpdateService.update).not.toHaveBeenCalled();

		releaseFirstAttachment();
		await Promise.all([first, second]);

		expect(notesRepository.findOneBy).toHaveBeenCalledTimes(2);
		expect(noteUpdateService.update).toHaveBeenCalledOnce();
		expect(noteUpdateService.assertHistoryLimit).toHaveBeenCalledOnce();
		expect(apImageService.resolveImage).toHaveBeenCalledOnce();
	});

	test('does not resolve resolveNote before async lock release completes', async () => {
		const {
			service,
			redisClient,
		} = createService();
		const existingNote = { id: 'existing-note' };
		let finishRelease!: () => void;
		const releaseMayFinish = new Promise<void>(resolve => {
			finishRelease = resolve;
		});
		redisClient.eval.mockImplementationOnce(async () => {
			await releaseMayFinish;
			return 1;
		});
		Object.assign(service, {
			utilityService: {
				isFederationAllowedUri: vi.fn().mockReturnValue(true),
			},
			apDbResolverService: {
				getNoteFromApId: vi.fn().mockResolvedValue(existingNote),
			},
		});

		let resolved = false;
		const resolving = service.resolveNote('https://remote.example/notes/existing').then(result => {
			resolved = true;
			return result;
		});
		await vi.waitFor(() => {
			expect(redisClient.eval).toHaveBeenCalledOnce();
		});

		expect(resolved).toBe(false);
		finishRelease();
		await expect(resolving).resolves.toBe(existingNote);
	});

	test('surfaces an async resolveNote lock release failure', async () => {
		const {
			service,
			redisClient,
		} = createService();
		const releaseError = new Error('release failed');
		redisClient.eval.mockRejectedValueOnce(releaseError);
		Object.assign(service, {
			utilityService: {
				isFederationAllowedUri: vi.fn().mockReturnValue(true),
			},
			apDbResolverService: {
				getNoteFromApId: vi.fn().mockResolvedValue({ id: 'existing-note' }),
			},
		});

		await expect(service.resolveNote('https://remote.example/notes/existing')).rejects.toBe(releaseError);
	});

	test('aborts before the Note transaction when the AP object lock is lost during attachment resolution', async () => {
		const {
			service,
			noteUpdateService,
			apImageService,
			redisClient,
		} = createService();
		apImageService.resolveImage.mockResolvedValueOnce({ id: 'new-file' });
		redisClient.eval.mockResolvedValueOnce(0);

		await expect(service.updateNote({
			...update,
			attachment: [{ type: 'Document', url: 'https://remote.example/files/new.png' }],
		} as never)).rejects.toThrow('Lost distributed lock');

		expect(apImageService.resolveImage).toHaveBeenCalledOnce();
		expect(noteUpdateService.update).not.toHaveBeenCalled();
	});

	test('parses updated audience fields and forwards them to NoteUpdateService', async () => {
		const { service, noteUpdateService, apAudienceService } = createService();
		apAudienceService.parseAudience.mockResolvedValueOnce({
			visibility: 'followers',
			visibleUsers: [{ id: 'visible-user' }],
		});

		await service.updateNote({
			...update,
			to: ['https://remote.example/users/alice/followers'],
		} as never);

		expect(apAudienceService.parseAudience).toHaveBeenCalledOnce();
		expect(noteUpdateService.update).toHaveBeenCalledWith(
			expect.objectContaining({ id: 'remote-user' }),
			expect.anything(),
			expect.objectContaining({ visibility: 'followers', visibleUserIds: ['visible-user'], apMentionRawCount: 0 }),
			false,
		);
	});

	test('rejects updates exceeding raw mention limit before resolving attachments or mentions', async () => {
		const { service, noteUpdateService, apMentionService, apImageService } = createService();
		apMentionService.extractApMentionObjects.mockReturnValueOnce([
			{ href: 'https://remote.example/users/a' },
			{ href: 'https://remote.example/users/b' },
		]);
		noteUpdateService.assertMentionLimit.mockRejectedValueOnce(new Error('Too many mentions'));

		await expect(service.updateNote({
			...update,
			attachment: [{ type: 'Document', url: 'https://remote.example/files/new.png' }],
		} as never)).rejects.toThrow('Too many mentions');

		expect(apImageService.resolveImage).not.toHaveBeenCalled();
		expect(apMentionService.extractApMentions).not.toHaveBeenCalled();
		expect(noteUpdateService.update).not.toHaveBeenCalled();
	});

	test('preserves existing attachments when an inline attachment URL exceeds 1024 characters', async () => {
		const { service, noteUpdateService, apImageService, originNote } = createService({ fileIds: ['existing-file'] });
		const overlongUrl = 'https://remote.example/' + 'x'.repeat(1025 - 'https://remote.example/'.length);

		await expect(service.updateNote({
			...update,
			attachment: [
				{ type: 'Document', url: 'https://remote.example/files/valid.png' },
				{ type: 'Document', url: overlongUrl },
			],
		} as never)).rejects.toBeInstanceOf(Bull.UnrecoverableError);

		expect(apImageService.resolveImage).not.toHaveBeenCalled();
		expect(noteUpdateService.update).not.toHaveBeenCalled();
		expect(originNote.fileIds).toEqual(['existing-file']);
	});

	test('preserves existing attachments when resolveImage throws UnrecoverableError for an overlong attachment', async () => {
		const { service, noteUpdateService, apImageService, originNote } = createService({ fileIds: ['existing-file'] });
		apImageService.resolveImage.mockRejectedValueOnce(new Bull.UnrecoverableError('skip: remote image URL exceeds 1024 characters'));

		await expect(service.updateNote({
			...update,
			attachment: ['https://remote.example/objects/media-1'],
		} as never)).rejects.toBeInstanceOf(Bull.UnrecoverableError);

		expect(apImageService.resolveImage).toHaveBeenCalledOnce();
		expect(noteUpdateService.update).not.toHaveBeenCalled();
		expect(originNote.fileIds).toEqual(['existing-file']);
	});

	test('updates attachments normally when attachment URL length is exactly 1024 characters', async () => {
		const { service, noteUpdateService, apImageService } = createService({ fileIds: ['existing-file'] });
		const exactUrl = 'https://remote.example/' + 'x'.repeat(1024 - 'https://remote.example/'.length);
		const resolvedFile = { id: 'exact-file', name: 'exact.png', comment: null, isSensitive: false };
		apImageService.resolveImage.mockResolvedValueOnce(resolvedFile);

		await expect(service.updateNote({
			...update,
			attachment: [{ type: 'Document', url: exactUrl }],
		} as never)).resolves.toBeUndefined();

		expect(apImageService.resolveImage).toHaveBeenCalledOnce();
		expect(noteUpdateService.update).toHaveBeenCalledWith(
			expect.objectContaining({ id: 'remote-user' }),
			expect.anything(),
			expect.objectContaining({ files: [resolvedFile] }),
			false,
		);
	});
});

describe('ActivityPub poll vote dispatch', () => {
	test('routes a remote vote through the shared transactional vote service', async () => {
		const actor = { id: 'remote-voter', host: 'remote.example', uri: 'https://remote.example/users/alice' };
		const vote = {
			id: 'https://remote.example/votes/1', type: 'Note', attributedTo: actor.uri,
			name: 'green', inReplyTo: 'https://local.example/notes/poll',
		};
		const pollVoteService = { vote: vi.fn().mockResolvedValue(undefined) };
		const service = Object.create(ApNoteService.prototype) as ApNoteService;
		Object.assign(service, {
			logger: { debug: vi.fn(), info: vi.fn() },
			apMentionService: { extractApMentionObjects: () => [], extractApMentions: vi.fn().mockResolvedValue([]) },
			apQuestionService: { extractPollFromQuestion: vi.fn().mockResolvedValue(undefined) },
			noteCreateService: { checkProhibitedWordsContain: () => false },
			apAudienceService: { parseAudience: vi.fn().mockResolvedValue({ visibility: 'public', visibleUsers: [] }) },
			pollsRepository: { findOneByOrFail: vi.fn().mockResolvedValue({ choices: ['red', 'green'], expiresAt: null }) },
			pollVoteService,
		});
		Object.defineProperty(service, 'validateNote', { value: () => null });
		Object.defineProperty(service, 'resolveNote', { value: vi.fn().mockResolvedValue({ id: 'poll', hasPoll: true }) });
		const resolver = { resolve: vi.fn().mockResolvedValue(vote) };

		await expect(service.createNote(vote, actor as never, resolver as never)).resolves.toBeNull();
		expect(pollVoteService.vote).toHaveBeenCalledExactlyOnceWith('poll', [1], actor, ['green']);

		pollVoteService.vote.mockRejectedValueOnce(new ApiError(pollVoteErrors.alreadyVoted));
		await expect(service.createNote(vote, actor as never, resolver as never)).resolves.toBeNull();

		const dbErr = new Error('db connection lost');
		pollVoteService.vote.mockRejectedValueOnce(dbErr);
		await expect(service.createNote(vote, actor as never, resolver as never)).rejects.toBe(dbErr);
	});

	test('does not upgrade a URI-fetched zero-recipient specified note to public when it targets a local channel via Mention tag or reply', async () => {
		const actor = { id: 'remote-author', host: 'remote.example', uri: 'https://remote.example/users/alice', isSuspended: false };
		const remoteNote = {
			id: 'https://remote.example/notes/private-reply',
			type: 'Note',
			attributedTo: actor.uri,
			content: '<p>secret</p>',
			to: ['https://remote.example/users/ghost'],
			tag: [{ type: 'Mention', href: 'https://local.example/channels/ch1', name: '@ch_test@local.example' }],
		};
		const noteCreateService = {
			checkProhibitedWordsContain: () => false,
			create: vi.fn().mockResolvedValue({ id: 'created-note' }),
		};
		const channelFederationService = {
			parseLocalChannelIdFromUri: vi.fn((uri: string) => (uri === 'https://local.example/channels/ch1' ? 'ch1' : null)),
			resolveTargetChannelForInboundNote: vi.fn().mockResolvedValue(null),
		};
		const service = Object.create(ApNoteService.prototype) as ApNoteService;
		Object.assign(service, {
			logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn() },
			apMentionService: { extractApMentionObjects: () => [], extractApMentions: vi.fn().mockResolvedValue([]) },
			apQuestionService: { extractPollFromQuestion: vi.fn().mockResolvedValue(undefined) },
			apMfmService: { htmlToMfm: vi.fn().mockReturnValue('secret') },
			apPersonService: { resolvePerson: vi.fn().mockResolvedValue(actor) },
			apAudienceService: { parseAudience: vi.fn().mockResolvedValue({ visibility: 'specified', visibleUsers: [] }) },
			noteCreateService,
			channelFederationService,
		});
		Object.defineProperty(service, 'validateNote', { value: () => null });
		Object.defineProperty(service, 'resolveAttachments', { value: vi.fn().mockResolvedValue([]) });
		Object.defineProperty(service, 'extractEmojiNames', { value: vi.fn().mockResolvedValue([]) });
		const resolver = { resolve: vi.fn().mockResolvedValue(remoteNote) };

		await service.createNote(remoteNote.id, actor as never, resolver as never);

		expect(channelFederationService.resolveTargetChannelForInboundNote).toHaveBeenCalledWith(actor, remoteNote, null, 'specified');
		expect(noteCreateService.create).toHaveBeenCalledWith(
			actor,
			expect.objectContaining({ visibility: 'specified', channel: null }),
			false,
		);
	});

	test('preserves remote updatedAt on initial fetch and forwards deduplicated attachment caption/sensitive edits', async () => {
		const actor = { id: 'remote-user', host: 'remote.example', uri: 'https://remote.example/users/alice', isSuspended: false };
		const noteCreateService = {
			checkProhibitedWordsContain: () => false,
			create: vi.fn().mockResolvedValue({ id: 'created-edited-note' }),
		};
		const createSvc = Object.create(ApNoteService.prototype) as ApNoteService;
		Object.assign(createSvc, {
			logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn() },
			apMentionService: { extractApMentionObjects: () => [], extractApMentions: vi.fn().mockResolvedValue([]) },
			apQuestionService: { extractPollFromQuestion: vi.fn().mockResolvedValue(undefined) },
			apMfmService: { htmlToMfm: vi.fn().mockReturnValue('already edited') },
			apPersonService: { resolvePerson: vi.fn().mockResolvedValue(actor) },
			apAudienceService: { parseAudience: vi.fn().mockResolvedValue({ visibility: 'public', visibleUsers: [] }) },
			noteCreateService,
		});
		Object.defineProperty(createSvc, 'validateNote', { value: () => null });
		Object.defineProperty(createSvc, 'resolveAttachments', { value: vi.fn().mockResolvedValue([]) });
		Object.defineProperty(createSvc, 'extractEmojiNames', { value: vi.fn().mockResolvedValue([]) });
		const resolver = {
			resolve: vi.fn().mockResolvedValue({
				id: 'https://remote.example/notes/edited-before-fetch',
				type: 'Note',
				attributedTo: actor.uri,
				published: '2025-01-01T00:00:00.000Z',
				updated: '2025-01-02T00:00:00.000Z',
				content: '<p>already edited</p>',
			}),
		};
		await createSvc.createNote('https://remote.example/notes/edited-before-fetch', actor as never, resolver as never);
		expect(noteCreateService.create).toHaveBeenCalledWith(
			actor,
			expect.objectContaining({
				createdAt: new Date('2025-01-01T00:00:00.000Z'),
				updatedAt: new Date('2025-01-02T00:00:00.000Z'),
			}),
			false,
		);

		const { service, apImageService, noteUpdateService } = createService();
		apImageService.resolveImage.mockResolvedValueOnce({
			id: 'dedup-file',
			name: 'photo.png',
			comment: 'Old remote alt',
			isSensitive: true,
		});
		await service.updateNote({
			...update,
			sensitive: false,
			attachment: [{ type: 'Document', url: 'https://remote.example/files/photo.png', name: 'Updated remote alt', sensitive: false }],
		} as never);
		expect(noteUpdateService.update).toHaveBeenCalledWith(
			expect.anything(),
			expect.anything(),
			expect.objectContaining({
				fileComments: [{ fileId: 'dedup-file', comment: 'Updated remote alt' }],
				fileSensitives: [{ fileId: 'dedup-file', isSensitive: false }],
			}),
			false,
		);

		const { service: omittedSvc, apImageService: omittedImg, noteUpdateService: omittedUpdate } = createService();
		omittedImg.resolveImage.mockResolvedValueOnce({
			id: 'dedup-sensitive',
			name: 'nsfw.png',
			comment: null,
			isSensitive: true,
		});
		const updateWithoutSensitive = { ...update } as Record<string, unknown>;
		delete updateWithoutSensitive.sensitive;
		await omittedSvc.updateNote({
			...updateWithoutSensitive,
			attachment: [{ type: 'Document', url: 'https://remote.example/files/nsfw.png' }],
		} as never);
		expect(omittedUpdate.update.mock.calls[0]?.[2].fileSensitives).toBeUndefined();
	});

	test('forwards remote Question poll choice/mode/deadline edits to NoteUpdateService and cleans up stale local votes in ApQuestionService', async () => {
		const { service, noteUpdateService } = createService({ hasPoll: true });
		const apQuestionService = Object.create(ApQuestionService.prototype) as ApQuestionService;
		const notesRepositoryForQuestion = {
			findOneBy: vi.fn().mockResolvedValue({ id: 'origin-note', uri: 'https://remote.example/notes/1' }),
			findOne: vi.fn(async () => notesRepositoryForQuestion.findOneBy()),
		};
		let currentPoll = {
			noteId: 'origin-note',
			userId: 'remote-user',
			choices: ['Old 1', 'Old 2'],
			votes: [5, 2],
			multiple: false,
			expiresAt: null as Date | null,
		};
		const pollsRepository = {
			findOneBy: vi.fn(async () => currentPoll),
			findOne: vi.fn(async () => currentPoll),
			update: vi.fn(async (_criteria: unknown, patch: Partial<typeof currentPoll>) => {
				currentPoll = { ...currentPoll, ...patch };
			}),
			manager: {
				transaction: vi.fn(async (cb: (em: { getRepository: (entity: unknown) => unknown }) => Promise<unknown>) =>
					cb({
						getRepository: (entity: unknown) => {
							if (entity === MiNote) return { findOne: () => (apQuestionService as unknown as { notesRepository: { findOneBy: () => Promise<unknown> } }).notesRepository.findOneBy() };
							if (entity === MiPoll) return pollsRepository;
							return pollVotesRepository;
						},
					})),
			},
		};
		const pollVotesRepository = {
			delete: vi.fn().mockResolvedValue(undefined),
		};
		const editedQuestion = {
			id: 'https://remote.example/notes/1',
			type: 'Question',
			attributedTo: 'https://remote.example/users/alice',
			updated: '2025-02-02T00:00:00.000Z',
			endTime: '2026-12-31T00:00:00.000Z',
			content: '<p>Updated remote poll</p>',
			anyOf: [
				{ type: 'Note', name: 'New 1', replies: { type: 'Collection', totalItems: 0 } },
				{ type: 'Note', name: 'New 2', replies: { type: 'Collection', totalItems: 0 } },
				{ type: 'Note', name: 'New 3', replies: { type: 'Collection', totalItems: 0 } },
			],
		};
		Object.assign(apQuestionService, {
			notesRepository: { findOneBy: vi.fn().mockResolvedValue({ id: 'origin-note', uri: editedQuestion.id }) },
			pollsRepository,
			pollVotesRepository,
			usersRepository: { findOneBy: vi.fn().mockResolvedValue({ id: 'remote-user', uri: editedQuestion.attributedTo }) },
			apResolverService: { createResolver: vi.fn().mockResolvedValue({ resolve: vi.fn(async (v: unknown) => v) }) },
			utilityService: { isUriLocal: () => false },
			logger: { debug: vi.fn() },
		});
		Object.assign(service, { apQuestionService });

		await service.updateNote(editedQuestion as never);
		expect(noteUpdateService.update).toHaveBeenCalledWith(
			expect.anything(),
			expect.anything(),
			expect.objectContaining({
				poll: {
					choices: ['New 1', 'New 2', 'New 3'],
					multiple: true,
					expiresAt: new Date('2026-12-31T00:00:00.000Z'),
					votes: [0, 0, 0],
				},
			}),
			false,
		);

		const changed = await apQuestionService.updateQuestion(editedQuestion as never, { uri: editedQuestion.attributedTo } as never);
		expect(changed).toBe(false);
		expect(pollVotesRepository.delete).not.toHaveBeenCalled();
		expect(pollsRepository.update).not.toHaveBeenCalled();

		pollVotesRepository.delete.mockClear();
		pollsRepository.update.mockClear();
		Object.assign(apQuestionService, {
			notesRepository: {
				findOneBy: vi.fn().mockResolvedValue({
					id: 'origin-note',
					uri: editedQuestion.id,
					updatedAt: new Date('2025-02-05T00:00:00.000Z'),
				}),
			},
		});
		const staleChanged = await apQuestionService.updateQuestion(editedQuestion as never, { uri: editedQuestion.attributedTo } as never);
		expect(staleChanged).toBe(false);
		expect(pollVotesRepository.delete).not.toHaveBeenCalled();
		expect(pollsRepository.update).not.toHaveBeenCalled();

		pollsRepository.findOneBy.mockImplementationOnce(async () => ({
			noteId: 'origin-note',
			userId: 'remote-user',
			choices: ['New 1', 'New 2', 'New 3'],
			votes: [0, 0, 0],
			multiple: true,
			expiresAt: new Date('2027-01-15T00:00:00.000Z'),
		}));
		pollsRepository.findOne.mockImplementationOnce(async () => ({
			noteId: 'origin-note',
			userId: 'remote-user',
			choices: ['New 1', 'New 2', 'New 3'],
			votes: [0, 0, 0],
			multiple: true,
			expiresAt: new Date('2027-01-15T00:00:00.000Z'),
		}));
		const untimestampedTally = {
			id: editedQuestion.id,
			type: 'Question',
			attributedTo: editedQuestion.attributedTo,
			endTime: '2026-12-31T00:00:00.000Z',
			anyOf: [
				{ type: 'Note', name: 'New 1', replies: { type: 'Collection', totalItems: 4 } },
				{ type: 'Note', name: 'New 2', replies: { type: 'Collection', totalItems: 1 } },
				{ type: 'Note', name: 'New 3', replies: { type: 'Collection', totalItems: 0 } },
			],
		};
		const tallyChanged = await apQuestionService.updateQuestion(untimestampedTally as never, { uri: editedQuestion.attributedTo } as never);
		expect(tallyChanged).toBe(true);
		expect(pollsRepository.update).toHaveBeenCalledWith(
			{ noteId: 'origin-note' },
			{ votes: [4, 1, 0] },
		);

		pollVotesRepository.delete.mockClear();
		pollsRepository.update.mockClear();
		Object.assign(apQuestionService, {
			notesRepository: {
				findOneBy: vi.fn().mockResolvedValue({
					id: 'origin-note',
					uri: editedQuestion.id,
					updatedAt: null,
				}),
			},
		});
		pollsRepository.findOneBy.mockImplementationOnce(async () => ({
			noteId: 'origin-note',
			userId: 'remote-user',
			choices: ['Orig 1', 'Orig 2'],
			votes: [3, 2],
			multiple: false,
			expiresAt: null,
		}));
		pollsRepository.findOne.mockImplementationOnce(async () => ({
			noteId: 'origin-note',
			userId: 'remote-user',
			choices: ['Orig 1', 'Orig 2'],
			votes: [3, 2],
			multiple: false,
			expiresAt: null,
		}));
		const untimestampedTamper = {
			id: editedQuestion.id,
			type: 'Question',
			attributedTo: editedQuestion.attributedTo,
			anyOf: [
				{ type: 'Note', name: 'Tampered 1', replies: { type: 'Collection', totalItems: 99 } },
				{ type: 'Note', name: 'Tampered 2', replies: { type: 'Collection', totalItems: 0 } },
			],
		};
		const tamperChanged = await apQuestionService.updateQuestion(untimestampedTamper as never, { uri: editedQuestion.attributedTo } as never);
		expect(tamperChanged).toBe(false);
		expect(pollVotesRepository.delete).not.toHaveBeenCalled();
		expect(pollsRepository.update).not.toHaveBeenCalled();

		Object.assign(apQuestionService, {
			idService: { parse: () => ({ date: new Date('2025-02-02T10:00:00.000Z') }) },
		});
		pollsRepository.findOneBy.mockImplementationOnce(async () => ({
			noteId: 'origin-note',
			userId: 'remote-user',
			choices: ['Orig 1', 'Orig 2'],
			votes: [3, 2],
			multiple: false,
			expiresAt: null,
		}));
		pollsRepository.findOne.mockImplementationOnce(async () => ({
			noteId: 'origin-note',
			userId: 'remote-user',
			choices: ['Orig 1', 'Orig 2'],
			votes: [3, 2],
			multiple: false,
			expiresAt: null,
		}));
		const prePublishTamper = {
			...untimestampedTamper,
			updated: '2025-02-02T10:00:00.000Z',
		};
		const prePublishChanged = await apQuestionService.updateQuestion(prePublishTamper as never, { uri: editedQuestion.attributedTo } as never);
		expect(prePublishChanged).toBe(false);
		expect(pollVotesRepository.delete).not.toHaveBeenCalled();
		expect(pollsRepository.update).not.toHaveBeenCalled();

		const inbox = Object.create(ApInboxService.prototype) as ApInboxService;
		const updateQuestionSpy = vi.fn().mockResolvedValue(true);
		Object.assign(inbox, {
			logger: { debug: vi.fn(), warn: vi.fn(), error: vi.fn() },
			apResolverService: { createResolver: vi.fn().mockResolvedValue({ resolve: vi.fn(async (v: unknown) => v) }) },
			apNoteService: {
				updateNote: vi.fn().mockRejectedValue(new IdentifiableError(NOTE_HISTORY_LIMIT_ERROR_ID, 'Too many edits')),
			},
			apQuestionService: { updateQuestion: updateQuestionSpy },
		});
		const inboxRes = await inbox['update'](
			{ id: 'remote-user', uri: editedQuestion.attributedTo } as never,
			{ type: 'Update', actor: editedQuestion.attributedTo, object: editedQuestion } as never,
		);
		expect(inboxRes).toContain('skip:');
		expect(updateQuestionSpy).not.toHaveBeenCalled();
	});

	test('delegates unchanged timestamped Question vote-tally updates to apQuestionService without calling NoteUpdateService.update', async () => {
		const { service, noteUpdateService, apMfmService, apMentionService, apAudienceService } = createService({
			hasPoll: true,
			text: 'Original poll',
			cw: null,
			tags: ['poll'],
			emojis: [],
			mentions: [],
			visibility: 'public',
			visibleUserIds: [],
		});
		apMfmService.htmlToMfm.mockReturnValue('Original poll');
		apAudienceService.parseAudience.mockResolvedValue({ visibility: 'public', visibleUsers: [] });
		apMentionService.extractApMentions.mockResolvedValue([]);
		const updateQuestion = vi.fn().mockResolvedValue(true);
		const extractPollFromQuestion = vi.fn().mockResolvedValue({
			choices: ['A', 'B'],
			multiple: false,
			expiresAt: new Date('2026-12-31T00:00:00.000Z'),
			votes: [5, 2],
		});
		Object.assign(service, {
			apQuestionService: { updateQuestion, extractPollFromQuestion },
			utilityService: { isMediaSilencedHost: () => false },
			meta: { mediaSilencedHosts: [] },
			pollsRepository: {
				findOneBy: vi.fn().mockResolvedValue({
					noteId: 'origin-note',
					choices: ['A', 'B'],
					multiple: false,
					expiresAt: new Date('2026-12-31T00:00:00.000Z'),
					votes: [1, 0],
				}),
			},
		});
		const tallyOnly = {
			id: 'https://remote.example/notes/1',
			type: 'Question',
			attributedTo: 'https://remote.example/users/alice',
			updated: '2025-02-02T00:00:00.000Z',
			content: '<p>Original poll</p>',
			tag: [{ type: 'Hashtag', name: '#poll' }],
			to: ['https://www.w3.org/ns/activitystreams#Public'],
			oneOf: [
				{ type: 'Note', name: 'A', replies: { type: 'Collection', totalItems: 5 } },
				{ type: 'Note', name: 'B', replies: { type: 'Collection', totalItems: 2 } },
			],
		};

		await service.updateNote(tallyOnly as never);

		expect(updateQuestion).toHaveBeenCalledOnce();
		expect(noteUpdateService.assertHistoryLimit).not.toHaveBeenCalled();
		expect(noteUpdateService.update).not.toHaveBeenCalled();
	});

	test('blocks out-of-order Question tallies/edits after a newer pure tally, honors silenced-host clamping, enforces near-limit history bytes, and reads _misskey_votes', async () => {
		const watermarkStore = new Map<string, string>();
		const watermarkRedis = {
			get: vi.fn(async (key: string) => watermarkStore.get(key) ?? null),
			set: vi.fn(async (key: string, val: string) => {
				watermarkStore.set(key, val);
				return 'OK';
			}),
		};
		let currentPoll = {
			noteId: 'origin-note',
			userId: 'remote-user',
			choices: ['A', 'B'],
			multiple: false,
			expiresAt: new Date('2026-12-31T00:00:00.000Z'),
			votes: [1, 0],
		};
		const noteRecord = {
			id: 'origin-note',
			uri: 'https://remote.example/notes/1',
			userId: 'remote-user',
			fileIds: [],
			hasPoll: true,
			text: 'Original poll',
			cw: null,
			tags: ['poll'],
			emojis: [],
			mentions: [],
			visibility: 'public',
			visibleUserIds: [],
			channelId: null,
			updatedAt: null as Date | null,
		};
		const pollsRepo = {
			findOneBy: vi.fn(async () => ({ ...currentPoll })),
			findOne: vi.fn(async () => ({ ...currentPoll })),
			update: vi.fn(async (_w: unknown, patch: Partial<typeof currentPoll>) => {
				currentPoll = { ...currentPoll, ...patch };
			}),
			manager: {
				transaction: vi.fn(async (cb: (em: { getRepository: (entity: unknown) => unknown }) => Promise<unknown>) =>
					cb({
						getRepository: (entity: unknown) => {
							if (entity === MiNote) return { findOne: vi.fn(async () => ({ ...noteRecord })) };
							return pollsRepo;
						},
					})),
			},
		};
		const questionService = Object.create(ApQuestionService.prototype) as ApQuestionService;
		Object.assign(questionService, {
			redisClient: watermarkRedis,
			notesRepository: { findOneBy: vi.fn(async () => ({ ...noteRecord })) },
			pollsRepository: pollsRepo,
			usersRepository: { findOneBy: vi.fn(async () => ({ id: 'remote-user', uri: 'https://remote.example/users/alice' })) },
			apResolverService: { createResolver: vi.fn(async () => ({ resolve: async (v: unknown) => v })) },
			utilityService: { isUriLocal: () => false },
			idService: { parse: () => ({ date: new Date('2025-01-01T00:00:00.000Z') }) },
			logger: { debug: vi.fn() },
		});

		const { service, noteUpdateService, apMfmService, apMentionService, apAudienceService, apImageService, apPersonService, notesRepository } = createService(noteRecord);
		apPersonService.resolvePerson.mockResolvedValue({
			id: 'remote-user',
			host: 'remote.example',
			uri: 'https://remote.example/users/alice',
		});
		notesRepository.findOneBy.mockImplementation(async () => ({ ...noteRecord }));
		apMfmService.htmlToMfm.mockReturnValue('Original poll');
		apAudienceService.parseAudience.mockResolvedValue({ visibility: 'public', visibleUsers: [] });
		apMentionService.extractApMentions.mockResolvedValue([]);
		Object.assign(service, {
			apQuestionService: questionService,
			pollsRepository: pollsRepo,
		});

		const makeQuestion = (updated: string, votes: [number, number], content = '<p>Original poll</p>', useExtOnly = false) => ({
			id: noteRecord.uri,
			type: 'Question',
			attributedTo: 'https://remote.example/users/alice',
			updated,
			endTime: '2026-12-31T00:00:00.000Z',
			content,
			tag: [{ type: 'Hashtag', name: '#poll' }],
			to: ['https://www.w3.org/ns/activitystreams#Public'],
			oneOf: [
				useExtOnly
					? { type: 'Note', name: 'A', _misskey_votes: votes[0] }
					: { type: 'Note', name: 'A', replies: { type: 'Collection', totalItems: votes[0] } },
				useExtOnly
					? { type: 'Note', name: 'B', _misskey_votes: votes[1] }
					: { type: 'Note', name: 'B', replies: { type: 'Collection', totalItems: votes[1] } },
			],
		});

		await service.updateNote(makeQuestion('2025-01-03T00:00:00.000Z', [5, 0], '<p>Original poll</p>', true) as never);
		expect(currentPoll.votes).toEqual([5, 0]);
		expect(noteRecord.updatedAt).toBeNull();
		expect(noteUpdateService.update).not.toHaveBeenCalled();

		await service.updateNote(makeQuestion('2025-01-02T00:00:00.000Z', [2, 0]) as never);
		expect(currentPoll.votes).toEqual([5, 0]);

		apMfmService.htmlToMfm.mockReturnValue('Stale reverted text');
		await service.updateNote(makeQuestion('2025-01-02T00:00:00.000Z', [2, 0], '<p>Stale reverted text</p>') as never);
		expect(noteUpdateService.update).not.toHaveBeenCalled();

		apMfmService.htmlToMfm.mockReturnValue('Original poll');
		Object.assign(noteUpdateService, {
			resolveEffectiveRemoteAudience: vi.fn().mockResolvedValue({ visibility: 'home', visibleUserIds: [], mediaSilenced: false }),
		});
		await service.updateNote(makeQuestion('2025-01-04T00:00:00.000Z', [6, 0]) as never);
		expect(noteUpdateService.update).toHaveBeenCalledOnce();

		const padHistory = [{ createdAt: '2024-01-01T00:00:00.000Z', text: 'x'.repeat(MAX_NOTE_HISTORY_BYTES - 1024) }];
		const realNoteUpdate = Object.create(NoteUpdateService.prototype) as NoteUpdateService;
		await expect(realNoteUpdate.assertHistoryLimit(
			{ id: 'remote-user' },
			{ ...noteRecord, text: 'y'.repeat(2048), history: padHistory, hasPoll: false } as never,
		)).rejects.toMatchObject({ id: NOTE_HISTORY_LIMIT_ERROR_ID });
		expect(apImageService.resolveImage).not.toHaveBeenCalled();

		const channelAudienceNoteUpdate = Object.create(NoteUpdateService.prototype) as NoteUpdateService;
		Object.assign(channelAudienceNoteUpdate, {
			metaService: { fetch: vi.fn().mockResolvedValue({ sensitiveWords: [], silencedHosts: [], mediaSilencedHosts: [] }) },
			utilityService: {
				isKeyWordIncluded: () => false,
				isSilencedHost: () => false,
				isMediaSilencedHost: () => false,
			},
			roleService: { getUserPolicies: vi.fn().mockResolvedValue({ canPublicNote: true }) },
			channelsRepository: { findOne: vi.fn().mockResolvedValue({ id: 'ch-1', broadcastToPublicTimeline: false }) },
		});
		await expect(channelAudienceNoteUpdate.resolveEffectiveRemoteAudience(
			{ id: 'remote-user', host: 'remote.example' },
			{ channelId: 'ch-1', visibility: 'home', visibleUserIds: [] },
			{ visibility: 'public', visibleUserIds: [] },
			null,
			'Original poll',
		)).resolves.toEqual({ visibility: 'home', visibleUserIds: [], mediaSilenced: false });

		const replaceCtx = createService({
			...noteRecord,
			fileIds: ['old-file-1'],
			history: Array.from({ length: MAX_NOTE_HISTORY_REVISIONS }, (_, i) => ({ createdAt: `2024-01-01T00:00:${String(i % 60).padStart(2, '0')}.000Z` })),
		});
		Object.assign(replaceCtx.notesRepository, {
			manager: {
				getRepository: () => ({
					findBy: vi.fn().mockResolvedValue([{
						id: 'old-file-1',
						uri: 'https://remote.example/old.png',
						url: 'https://remote.example/old.png',
						name: 'old.png',
						comment: null,
						isSensitive: false,
					}]),
				}),
			},
		});
		replaceCtx.apPersonService.resolvePerson.mockResolvedValue({ id: 'remote-user', host: 'remote.example', uri: 'https://remote.example/users/alice' });
		replaceCtx.apMfmService.htmlToMfm.mockReturnValue('Original poll');
		const realReplaceNoteUpdate = Object.create(NoteUpdateService.prototype) as NoteUpdateService;
		replaceCtx.noteUpdateService.assertHistoryLimit.mockImplementation(
			(user: { id: string }, note: never) => realReplaceNoteUpdate.assertHistoryLimit(user, note),
		);
		Object.assign(replaceCtx.service, { apQuestionService: questionService, pollsRepository: pollsRepo });
		await expect(replaceCtx.service.updateNote({
			...makeQuestion('2025-01-05T00:00:00.000Z', [5, 0]),
			attachment: [{ type: 'Image', url: 'https://remote.example/new.png' }],
		} as never)).rejects.toMatchObject({ id: NOTE_HISTORY_LIMIT_ERROR_ID });
		expect(replaceCtx.apImageService.resolveImage).not.toHaveBeenCalled();

		const ordinaryHistory = [{ createdAt: '2024-01-01T00:00:00.000Z', text: 'a'.repeat(MAX_NOTE_HISTORY_BYTES - 1000) }];
		const ordinaryNoteUpdate = Object.create(NoteUpdateService.prototype) as NoteUpdateService;
		const prepareSpy = vi.spyOn(ordinaryNoteUpdate, 'prepareUpdate').mockRejectedValue(
			new IdentifiableError(NOTE_HISTORY_LIMIT_ERROR_ID, 'Note edit history limit exceeded.'),
		);
		await expect(ordinaryNoteUpdate.assertHistoryLimit(
			{ id: 'remote-user' },
			{
				...noteRecord,
				text: 'short',
				fileIds: ['file-with-metadata'],
				hasPoll: false,
				history: ordinaryHistory,
			} as never,
		)).rejects.toMatchObject({ id: NOTE_HISTORY_LIMIT_ERROR_ID });
		expect(prepareSpy).toHaveBeenCalledOnce();
		expect(apImageService.resolveImage).not.toHaveBeenCalled();
	});
});
