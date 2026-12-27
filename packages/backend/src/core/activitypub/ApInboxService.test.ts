/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import * as Bull from 'bullmq';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { StatusError } from '@/misc/status-error.js';
import { NOTE_HISTORY_LIMIT_ERROR_ID, NOTE_NO_CONTENT_ERROR_ID, NOTE_NOT_FOUND_ERROR_ID } from '@/core/NoteUpdateService.js';
import { ApInboxService } from './ApInboxService.js';
import { ApDbResolverService } from './ApDbResolverService.js';
import { ApQuestionService } from './models/ApQuestionService.js';
import type { MiRemoteUser } from '@/models/User.js';

describe(ApInboxService, () => {
	test('keeps a successful activity independent of a rejected background actor refresh', async () => {
		const refresh = Promise.withResolvers<void>();
		const updatePerson = vi.fn().mockReturnValue(refresh.promise);
		const warn = vi.fn();
		const service = Object.create(ApInboxService.prototype) as ApInboxService;
		Object.assign(service, { staleActorRefreshes: new Set<string>(), apPersonService: { updatePerson }, logger: { warn } });
		Object.defineProperty(service, 'performOneActivity', { value: vi.fn().mockResolvedValue('ok') });
		const actor = { uri: 'https://remote.example/users/alice', lastFetchedAt: null } as MiRemoteUser;

		await expect(service.performActivity(actor, { type: 'Create' })).resolves.toBe('ok');
		await new Promise<void>(resolve => setImmediate(resolve));
		expect(updatePerson).toHaveBeenCalledWith(actor.uri);

		refresh.reject(new StatusError('410 Gone', 410));
		await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining('410')));
		expect(warn).toHaveBeenCalledTimes(1);
	});

	test('rejects a Post update whose attributed author differs from the signed activity actor', async () => {
		const apNoteService = {
			updateNote: vi.fn(),
		};
		const service = Object.create(ApInboxService.prototype) as ApInboxService;
		Object.assign(service, {
			apResolverService: {
				createResolver: vi.fn().mockResolvedValue({
					resolve: vi.fn().mockResolvedValue({
						id: 'https://remote.example/notes/1',
						type: 'Note',
						attributedTo: 'https://remote.example/users/bob',
						updated: '2025-02-01T00:00:00.000Z',
						content: '<p>edited</p>',
					}),
				}),
			},
			apNoteService,
			logger: {
				debug: vi.fn(),
				error: vi.fn(),
			},
		});

		const result = await (service as unknown as {
			update: (
				actor: { uri: string },
				activity: { actor: string; object: string },
			) => Promise<string>;
		}).update(
			{ uri: 'https://remote.example/users/alice' },
			{
				actor: 'https://remote.example/users/alice',
				object: 'https://remote.example/notes/1',
			},
		);

		expect(result).toBe('skip: actor does not match object author');
		expect(apNoteService.updateNote).not.toHaveBeenCalled();
	});

	test('dispatches a Post update when the canonical object author matches the signed activity actor', async () => {
		const object = {
			id: 'https://remote.example/notes/1',
			type: 'Note',
			attributedTo: 'https://remote.example/users/alice',
			updated: '2025-02-01T00:00:00.000Z',
			content: '<p>edited</p>',
		};
		const apNoteService = {
			updateNote: vi.fn(),
		};
		const service = Object.create(ApInboxService.prototype) as ApInboxService;
		Object.assign(service, {
			apResolverService: {
				createResolver: vi.fn().mockResolvedValue({
					resolve: vi.fn().mockResolvedValue(object),
				}),
			},
			apNoteService,
			logger: {
				debug: vi.fn(),
				error: vi.fn(),
			},
		});

		const result = await (service as unknown as {
			update: (
				actor: { uri: string },
				activity: { actor: string; object: string },
			) => Promise<string>;
		}).update(
			{ uri: 'https://remote.example/users/alice' },
			{
				actor: 'https://remote.example/users/alice',
				object: 'https://remote.example/notes/1',
			},
		);

		expect(result).toBe('ok: Post updated');
		expect(apNoteService.updateNote).toHaveBeenCalledWith(object, expect.anything());
	});

	test('rejects a Question update whose attributed author differs from the signed activity actor', async () => {
		const apQuestionService = {
			updateQuestion: vi.fn().mockResolvedValue(undefined),
		};
		const service = Object.create(ApInboxService.prototype) as ApInboxService;
		Object.assign(service, {
			apResolverService: {
				createResolver: vi.fn().mockResolvedValue({
					resolve: vi.fn().mockResolvedValue({
						id: 'https://remote.example/notes/poll',
						type: 'Question',
						attributedTo: 'https://remote.example/users/bob',
						updated: '2025-02-01T00:00:00.000Z',
					}),
				}),
			},
			apQuestionService,
			logger: {
				debug: vi.fn(),
				error: vi.fn(),
			},
		});

		const result = await (service as unknown as {
			update: (
				actor: { uri: string },
				activity: { actor: string; object: string },
			) => Promise<string>;
		}).update(
			{ uri: 'https://remote.example/users/alice' },
			{
				actor: 'https://remote.example/users/alice',
				object: 'https://remote.example/notes/poll',
			},
		);

		expect(result).toBe('skip: actor does not match object author');
		expect(apQuestionService.updateQuestion).not.toHaveBeenCalled();
	});

	test('synchronizes both poll tallies and edited note content when a Question update carries an updated timestamp', async () => {
		const questionObject = {
			id: 'https://remote.example/notes/poll',
			type: 'Question',
			attributedTo: 'https://remote.example/users/alice',
			updated: '2025-02-01T00:00:00.000Z',
			content: '<p>Edited poll body</p>',
		};
		const callOrder: string[] = [];
		const apQuestionService = { updateQuestion: vi.fn(async () => { callOrder.push('updateQuestion'); return true; }) };
		const apNoteService = { updateNote: vi.fn(async () => { callOrder.push('updateNote'); return undefined; }) };
		const service = Object.create(ApInboxService.prototype) as ApInboxService;
		Object.assign(service, {
			apResolverService: {
				createResolver: vi.fn().mockResolvedValue({
					resolve: vi.fn().mockResolvedValue(questionObject),
				}),
			},
			apQuestionService,
			apNoteService,
			logger: { debug: vi.fn(), error: vi.fn() },
		});

		const result = await (service as unknown as {
			update: (actor: { uri: string }, activity: { actor: string; object: string }) => Promise<string>;
		}).update(
			{ uri: 'https://remote.example/users/alice' },
			{ actor: 'https://remote.example/users/alice', object: questionObject.id },
		);

		expect(result).toBe('ok: Question updated');
		expect(apNoteService.updateNote).toHaveBeenCalledWith(questionObject, expect.anything());
		expect(apQuestionService.updateQuestion).toHaveBeenCalledOnce();
		expect(callOrder).toEqual(['updateNote', 'updateQuestion']);
	});

	function createPostUpdate(object: Record<string, unknown>, updateNote: ReturnType<typeof vi.fn>, resolve = vi.fn().mockResolvedValue(object)) {
		const service = Object.create(ApInboxService.prototype) as ApInboxService;
		const warn = vi.fn();
		const error = vi.fn();
		Object.assign(service, {
			apResolverService: {
				createResolver: vi.fn().mockResolvedValue({
					resolve,
				}),
			},
			apNoteService: { updateNote },
			logger: {
				debug: vi.fn(),
				warn,
				error,
			},
		});

		const run = () => (service as unknown as {
			update: (
				actor: { uri: string },
				activity: { actor: string; object: string },
			) => Promise<string>;
		}).update(
			{ uri: 'https://remote.example/users/alice' },
			{
				actor: 'https://remote.example/users/alice',
				object: 'https://remote.example/notes/1',
			},
		);
		return Object.assign(run, { warn, error });
	}

	const post = {
		id: 'https://remote.example/notes/1',
		type: 'Note',
		attributedTo: 'https://remote.example/users/alice',
		updated: '2025-02-01T00:00:00.000Z',
		content: '<p>edited</p>',
	};

	test.each([404, 410])('skips an Update whose object URI resolves to HTTP %s', async (status) => {
		const updateNote = vi.fn();
		const resolve = vi.fn().mockRejectedValue(new StatusError('Not available', status));

		await expect(createPostUpdate(post, updateNote, resolve)()).resolves.toBe(`skip: ${status}`);
		expect(resolve).toHaveBeenCalledWith(post.id);
		expect(updateNote).not.toHaveBeenCalled();
	});

	test.each([
		['HTTP 429', new StatusError('Too Many Requests', 429)],
		['HTTP 503', new StatusError('Service Unavailable', 503)],
		['an unknown error', new Error('connection failed')],
	])('keeps an Update retryable when object resolution fails with %s', async (_label, error) => {
		const updateNote = vi.fn();
		const resolve = vi.fn().mockRejectedValue(error);

		await expect(createPostUpdate(post, updateNote, resolve)()).rejects.toBe(error);
		expect(updateNote).not.toHaveBeenCalled();
	});

	test('skips a Post update whose attributedTo has no author id', async () => {
		const updateNote = vi.fn();

		await expect(createPostUpdate({ ...post, attributedTo: [] }, updateNote)()).resolves.toBe('skip: actor does not match object author');
		expect(updateNote).not.toHaveBeenCalled();
	});

	test('returns the skip reason of a Post update that applies to no stored note', async () => {
		const updateNote = vi.fn().mockResolvedValue('skip: note is not registered');

		await expect(createPostUpdate(post, updateNote)()).resolves.toBe('skip: note is not registered');
	});

	test.each([
		NOTE_NOT_FOUND_ERROR_ID,
		NOTE_NO_CONTENT_ERROR_ID,
		NOTE_HISTORY_LIMIT_ERROR_ID,
	])('skips a Post update rejected with the permanent edit error %s', async (id) => {
		const updateNote = vi.fn().mockRejectedValue(new IdentifiableError(id, 'cannot apply'));

		await expect(createPostUpdate(post, updateNote)()).resolves.toBe('skip: cannot apply');
	});

	test('skips a Post update whose author cannot be fetched permanently', async () => {
		const updateNote = vi.fn().mockRejectedValue(new StatusError('Gone', 410));

		await expect(createPostUpdate(post, updateNote)()).resolves.toBe('skip: 410');
	});

	test.each([
		['a retryable HTTP error', new StatusError('Too Many Requests', 429)],
		['an unknown error', new Error('database is unavailable')],
	])('keeps a Post update retryable after %s', async (_label, error) => {
		const updateNote = vi.fn().mockRejectedValue(error);

		await expect(createPostUpdate(post, updateNote)()).rejects.toBe(error);
	});

	test('rethrows unexpected database errors from updateQuestion instead of reporting ok', async () => {
		const questionObject = {
			id: 'https://remote.example/notes/poll',
			type: 'Question',
			attributedTo: 'https://remote.example/users/alice',
		};
		const dbErr = new Error('connection terminated unexpectedly');
		const service = Object.create(ApInboxService.prototype) as ApInboxService;
		Object.assign(service, {
			apResolverService: {
				createResolver: vi.fn().mockResolvedValue({
					resolve: vi.fn().mockResolvedValue(questionObject),
				}),
			},
			apQuestionService: { updateQuestion: vi.fn().mockRejectedValue(dbErr) },
			apNoteService: { updateNote: vi.fn() },
			logger: { debug: vi.fn(), error: vi.fn() },
		});

		await expect((service as unknown as {
			update: (actor: { uri: string }, activity: { actor: string; object: string }) => Promise<string>;
		}).update(
			{ uri: 'https://remote.example/users/alice' },
			{ actor: 'https://remote.example/users/alice', object: questionObject.id },
		)).rejects.toBe(dbErr);

		const collectionService = Object.create(ApInboxService.prototype) as ApInboxService;
		const updateItem = {
			id: 'https://remote.example/activities/update-poll-1',
			type: 'Update',
			actor: 'https://remote.example/users/alice',
			object: questionObject.id,
		};
		Object.assign(collectionService, {
			staleActorRefreshes: new Set<string>(),
			utilityService: { extractDbHost: (uri: string) => new URL(uri).hostname },
			apResolverService: {
				createResolver: vi.fn().mockResolvedValue({
					getRecursionLimit: () => 16,
					resolve: vi.fn(async (target: unknown) => (target === questionObject.id ? questionObject : target)),
				}),
			},
			apQuestionService: { updateQuestion: vi.fn().mockRejectedValue(dbErr) },
			apNoteService: { updateNote: vi.fn() },
			logger: { debug: vi.fn(), warn: vi.fn(), error: vi.fn() },
		});
		await expect(collectionService.performActivity(
			{ uri: 'https://remote.example/users/alice', lastFetchedAt: new Date() } as MiRemoteUser,
			{ type: 'OrderedCollection', orderedItems: [updateItem] } as never,
		)).rejects.toBe(dbErr);
	});
});

describe('remote account deletion recovery', () => {
	function createDeletionService() {
		let exists = true;
		let isDeleted = false;
		const update = vi.fn(async (where: { id: string; isDeleted?: boolean }) => {
			if (!exists || (where.isDeleted != null && where.isDeleted !== isDeleted)) return { affected: 0 };
			isDeleted = true;
			return { affected: 1 };
		});
		const createDeleteAccountJob = vi.fn().mockResolvedValue({ name: 'deleteAccount', id: 'job' });
		const service = Object.create(ApInboxService.prototype) as ApInboxService;
		Object.assign(service, {
			logger: { info: vi.fn() },
			usersRepository: { update, existsBy: vi.fn(async () => exists) },
			queueService: { createDeleteAccountJob },
			globalEventService: { publishInternalEvent: vi.fn() },
		});
		const actor = { id: 'remote-user', uri: 'https://remote.example/users/alice' };
		const remove = () => (service as unknown as { deleteActor(actor: unknown, uri: string): Promise<string> }).deleteActor(actor, actor.uri);
		return { remove, createDeleteAccountJob, actor, deleted: () => isDeleted, finish: () => { exists = false; } };
	}

	test('keeps the actor authenticatable when enqueue fails and retries deletion', async () => {
		const { remove, createDeleteAccountJob, actor, deleted } = createDeletionService();
		const resolver = Object.create(ApDbResolverService.prototype) as ApDbResolverService;
		Object.assign(resolver, {
			publicKeyCache: { fetchMaybe: vi.fn().mockResolvedValue({ userId: actor.id, keyPem: 'public-key' }) },
			cacheService: { findUserById: vi.fn(async () => ({ ...actor, isDeleted: deleted() })) },
		});
		createDeleteAccountJob.mockRejectedValueOnce(new Error('Redis unavailable'));
		await expect(remove()).rejects.toThrow('Redis unavailable');
		expect(deleted()).toBe(false);
		await expect(resolver.getAuthUserFromKeyId(`${actor.uri}#key`)).resolves.toMatchObject({ user: { id: actor.id } });
		await expect(remove()).resolves.toBe('ok: queued deleteAccount job');
		expect(deleted()).toBe(true);
		await expect(resolver.getAuthUserFromKeyId(`${actor.uri}#key`)).resolves.toBeNull();
		expect(createDeleteAccountJob).toHaveBeenCalledTimes(2);
	});

	test('does not recreate work once the account was physically deleted', async () => {
		const { remove, createDeleteAccountJob, finish } = createDeletionService();
		finish();
		await expect(remove()).resolves.toBe('skip: actor not found');
		expect(createDeleteAccountJob).not.toHaveBeenCalled();
	});
});

describe('announce target retry classification', () => {
	function createAnnounceService(error: Error) {
		const service = Object.create(ApInboxService.prototype) as ApInboxService;
		Object.assign(service, {
			relayService: { isRelayActor: vi.fn().mockResolvedValue(false) },
			utilityService: { isFederationAllowedUri: () => true },
			redisClient: { set: vi.fn().mockResolvedValue('OK'), eval: vi.fn().mockResolvedValue(1) },
			apNoteService: { fetchNote: vi.fn().mockResolvedValue(null), resolveNote: vi.fn().mockRejectedValue(error) },
		});
		return () => (service as unknown as { announceNote(actor: unknown, activity: unknown, target: unknown): Promise<string> }).announceNote(
			{ id: 'actor', uri: 'https://remote.example/users/alice' },
			{ id: 'https://remote.example/activities/1' },
			{ id: 'https://target.example/notes/1' },
		);
	}

	test.each([429, 503])('preserves retryable target HTTP %s failures', async (status) => {
		const error = new StatusError('Temporary failure', status);
		await expect(createAnnounceService(error)()).rejects.toBe(error);
	});

	test.each([404, 410])('skips permanently unavailable target HTTP %s', async (status) => {
		await expect(createAnnounceService(new StatusError('Gone', status))()).resolves.toContain(`- ${status}`);
	});
});

describe('collection item isolation and malformed Question validation', () => {
	test('continues processing subsequent collection items when an earlier item fails with Bull.UnrecoverableError or permanent resolve StatusError', async () => {
		const item1 = 'https://remote.example/activities/gone-1';
		const item2 = {
			id: 'https://remote.example/activities/collision-2',
			type: 'Announce',
			actor: 'https://remote.example/users/alice',
			object: 'https://other.example/notes/2',
		};
		const item3 = {
			id: 'https://remote.example/activities/delete-3',
			type: 'Delete',
			actor: 'https://remote.example/users/alice',
			object: 'https://remote.example/notes/3',
		};
		const executedIds: string[] = [];
		const collectionService = Object.create(ApInboxService.prototype) as ApInboxService;
		Object.assign(collectionService, {
			staleActorRefreshes: new Set<string>(),
			utilityService: { extractDbHost: (uri: string) => new URL(uri).hostname },
			apResolverService: {
				createResolver: vi.fn().mockResolvedValue({
					getRecursionLimit: () => 16,
					resolve: vi.fn(async (target: unknown) => {
						if (target === item1) throw new StatusError('410 Gone', 410);
						return target;
					}),
				}),
			},
			logger: { debug: vi.fn(), warn: vi.fn(), error: vi.fn() },
		});
		Object.defineProperty(collectionService, 'performOneActivity', {
			value: vi.fn(async (_actor: unknown, act: { id: string }) => {
				executedIds.push(act.id);
				if (act.id === item2.id) {
					throw new Bull.UnrecoverableError('duplicate remote username collision');
				}
				return 'ok';
			}),
		});

		const outcome = await collectionService.performActivity(
			{ uri: 'https://remote.example/users/alice', lastFetchedAt: new Date() } as MiRemoteUser,
			{ type: 'OrderedCollection', orderedItems: [item1, item2, item3] } as never,
		);

		expect(executedIds).toEqual([item2.id, item3.id]);
		expect(outcome).toContain(`${item1}: skip: 410`);
		expect(outcome).toContain(`${item2.id}: skip: duplicate remote username collision`);
		expect(outcome).toContain(`${item3.id}: ok`);
	});

	test('skips non-array Question oneOf/anyOf updates without retrying and handles sparse null elements in array choices', async () => {
		const pollUri = 'https://remote.example/notes/poll-1';
		const actorUri = 'https://remote.example/users/alice';
		const storedPoll = {
			noteId: 'n-poll-1',
			userId: 'u-alice',
			choices: ['Option A'],
			votes: [1],
			multiple: false,
			expiresAt: null,
		};
		let remoteQuestion: Record<string, unknown> = {
			id: pollUri,
			type: 'Question',
			attributedTo: actorUri,
			oneOf: { type: 'Note', name: 'Single Non-Array Option', replies: { totalItems: 2 } },
		};
		const updatePoll = vi.fn().mockResolvedValue({ affected: 1 });
		const questionSvc = new ApQuestionService(
			{ url: 'https://local.example' } as never,
			{ findOneBy: vi.fn().mockResolvedValue({ id: 'u-alice', uri: actorUri }) } as never,
			{ findOneBy: vi.fn().mockResolvedValue({ id: 'n-poll-1', uri: pollUri, updatedAt: null }) } as never,
			{
				findOneBy: vi.fn().mockResolvedValue(storedPoll),
				update: updatePoll,
				manager: {
					transaction: vi.fn(async (cb: (mgr: { getRepository: () => unknown }) => Promise<unknown>) =>
						cb({
							getRepository: () => ({
								findOne: vi.fn().mockResolvedValue(storedPoll),
								findOneBy: vi.fn().mockResolvedValue({ id: 'n-poll-1', uri: pollUri, updatedAt: null }),
								update: updatePoll,
							}),
						})),
				},
			} as never,
			{ createResolver: vi.fn().mockResolvedValue({ resolve: vi.fn(async () => remoteQuestion) }) } as never,
			{ logger: { debug: vi.fn(), warn: vi.fn(), error: vi.fn() } } as never,
			{ isUriLocal: () => false } as never,
		);

		const inboxSvc = Object.create(ApInboxService.prototype) as ApInboxService;
		Object.assign(inboxSvc, {
			apResolverService: {
				createResolver: vi.fn().mockResolvedValue({
					resolve: vi.fn(async () => remoteQuestion),
				}),
			},
			apQuestionService: questionSvc,
			apNoteService: { updateNote: vi.fn() },
			logger: { debug: vi.fn(), warn: vi.fn(), error: vi.fn() },
		});

		const malformedOutcome = await (inboxSvc as unknown as {
			update: (actor: { uri: string }, activity: { actor: string; object: string }) => Promise<string>;
		}).update({ uri: actorUri }, { actor: actorUri, object: pollUri });
		expect(malformedOutcome).toContain('skip: invalid apChoices:');
		expect(updatePoll).not.toHaveBeenCalled();

		remoteQuestion = {
			id: pollUri,
			type: 'Question',
			attributedTo: actorUri,
			oneOf: [null, { type: 'Note', name: 'Option A', replies: { totalItems: 5 } }],
		};
		const sparseOutcome = await (inboxSvc as unknown as {
			update: (actor: { uri: string }, activity: { actor: string; object: string }) => Promise<string>;
		}).update({ uri: actorUri }, { actor: actorUri, object: pollUri });
		expect(sparseOutcome).toBe('ok: Question updated');
		expect(updatePoll).toHaveBeenCalledWith({ noteId: 'n-poll-1' }, expect.objectContaining({ votes: [5] }));
	});

	test('skips anonymous inline items and Bull.UnrecoverableError items in a collection without dropping subsequent activities', async () => {
		const actor = { uri: 'https://remote.example/users/alice', lastFetchedAt: new Date() } as MiRemoteUser;
		const validDelete = {
			id: 'https://remote.example/activities/delete-2',
			type: 'Delete',
			actor: actor.uri,
			object: 'https://remote.example/notes/2',
		};
		const performOneActivity = vi.fn().mockResolvedValue('ok');
		const service = Object.create(ApInboxService.prototype) as ApInboxService;
		Object.assign(service, {
			staleActorRefreshes: new Set<string>(),
			utilityService: {
				extractDbHost: (uri: string) => new URL(uri).hostname,
			},
			logger: { debug: vi.fn(), warn: vi.fn(), error: vi.fn() },
			logWarn: vi.fn(),
		});
		Object.defineProperty(service, 'performOneActivity', { value: performOneActivity });
		const resolver = {
			getRecursionLimit: () => 256,
			resolve: vi.fn(async (item: unknown) => {
				if (item === 'https://remote.example/activities/conflict-1') {
					throw new Bull.UnrecoverableError('duplicate actor uri registration');
				}
				return item;
			}),
		};

		const outcome = await service.performActivity(
			actor,
			{
				type: 'OrderedCollection',
				orderedItems: [
					{ type: 'Create', actor: actor.uri, object: { type: 'Note', content: 'missing id' } },
					'https://remote.example/activities/conflict-1',
					validDelete,
				],
			} as never,
			resolver as never,
		);

		expect(performOneActivity).toHaveBeenCalledTimes(1);
		expect(performOneActivity).toHaveBeenCalledWith(actor, validDelete, resolver);
		expect(outcome).toContain('https://remote.example/activities/conflict-1: skip: duplicate actor uri registration');
	});
});
