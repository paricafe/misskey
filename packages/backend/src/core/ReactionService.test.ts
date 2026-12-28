/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { ReactionService } from './ReactionService.js';

const actor = { id: 'actor', host: null, isBot: false };
const note = {
	id: 'note', userId: 'author', userHost: null, localOnly: false, visibility: 'public',
	reactionAcceptance: null, reactionAndUserPairCache: [], renoteId: null, replyId: null,
} as never;

function createService(reaction = '👍', hasExisting = false) {
	const record = { id: 'original-reaction', noteId: 'note', userId: 'actor', reaction };
	const repository = {
		insert: vi.fn().mockResolvedValue({}),
		findOneByOrFail: vi.fn().mockResolvedValue(record),
		findOneBy: vi.fn().mockResolvedValue(hasExisting ? record : null),
		delete: vi.fn().mockResolvedValue({ affected: 1 }),
		query: vi.fn().mockResolvedValue([]),
		manager: {
			transaction: vi.fn(async (cb: (em: { getRepository: () => unknown }) => Promise<unknown>) => cb({
				getRepository: () => repository,
			})),
		},
	};
	const buffering = { create: vi.fn(), delete: vi.fn() };
	const events = { publishNoteStream: vi.fn() };
	const notification = { createNotification: vi.fn() };
	const renderer = {
		renderLike: vi.fn().mockResolvedValue({ type: 'Like' }),
		renderUndo: vi.fn().mockReturnValue({ type: 'Undo' }),
		addContext: vi.fn(content => content),
	};
	const manager = { addFollowersRecipe: vi.fn(), execute: vi.fn().mockResolvedValue(undefined) };
	const service = new ReactionService(
		{ enableReactionsBuffering: true } as never,
		{} as never,
		{} as never,
		repository as never,
		{ exists: vi.fn().mockResolvedValue(false) } as never,
		{} as never,
		{} as never,
		{} as never,
		{} as never,
		{ isLocalUser: vi.fn().mockReturnValue(true) } as never,
		{ isVisibleForMe: vi.fn().mockResolvedValue(true) } as never,
		{ checkBlocked: vi.fn().mockResolvedValue(false) } as never,
		buffering as never,
		{ gen: vi.fn().mockReturnValue('new-reaction'), parse: vi.fn().mockReturnValue({ date: new Date(0) }) } as never,
		{} as never,
		events as never,
		renderer as never,
		{ createDeliverManager: vi.fn().mockReturnValue(manager) } as never,
		notification as never,
		{ update: vi.fn() } as never,
	);
	return { service, repository, buffering, events, notification, renderer, manager };
}

describe('ReactionService conditional writes', () => {
	test('preserves a concurrently created emoji when replacement is disabled', async () => {
		const { service, repository, buffering, events, notification } = createService('👍', true);
		await expect(service.create(actor, note, '❤', { replaceExisting: false })).rejects.toMatchObject({ id: '51c42bb4-931a-456b-bff7-e5a8a70dd298' });
		expect(repository.delete).not.toHaveBeenCalled();
		expect(repository.insert).not.toHaveBeenCalled();
		expect(buffering.create).not.toHaveBeenCalled();
		expect(events.publishNoteStream).not.toHaveBeenCalled();
		expect(notification.createNotification).not.toHaveBeenCalled();
	});

	test('keeps native replacement behavior by default', async () => {
		const { service, repository, buffering } = createService('👍', true);
		await service.create(actor, note, '❤');
		expect(repository.delete).toHaveBeenCalledWith('original-reaction');
		expect(buffering.delete).toHaveBeenCalledWith('note', 'actor', '👍');
		expect(repository.insert).toHaveBeenCalledTimes(1);
		expect(buffering.create).toHaveBeenCalledWith('note', 'actor', '❤');
	});

	test('a guarded new favourite still emits the native notification and federated Like', async () => {
		const { service, notification, renderer, manager } = createService();
		await service.create(actor, note, '❤', { replaceExisting: false });
		expect(notification.createNotification).toHaveBeenCalledWith('author', 'reaction', { noteId: 'note', reaction: '❤' }, 'actor');
		expect(renderer.renderLike).toHaveBeenCalledWith(expect.objectContaining({ reaction: '❤' }), note);
		expect(manager.addFollowersRecipe).toHaveBeenCalledOnce();
		expect(manager.execute).toHaveBeenCalledOnce();
	});

	test('conditional removal preserves a replacement emoji read after the favourite precheck', async () => {
		const { service, repository, buffering, events, renderer } = createService();
		await expect(service.delete(actor, note, '❤')).rejects.toMatchObject({ id: '60527ec9-b4cb-4a88-a6bd-32d3ad26817d' });
		expect(repository.delete).not.toHaveBeenCalled();
		expect(buffering.delete).not.toHaveBeenCalled();
		expect(events.publishNoteStream).not.toHaveBeenCalled();
		expect(renderer.renderUndo).not.toHaveBeenCalled();
	});

	test('conditional removal deletes only the selected reaction ID and emits Undo', async () => {
		const { service, repository, buffering, renderer, manager } = createService('❤', true);
		await service.delete(actor, note, '❤');
		expect(repository.delete).toHaveBeenCalledWith('original-reaction');
		expect(buffering.delete).toHaveBeenCalledWith('note', 'actor', '❤');
		expect(renderer.renderUndo).toHaveBeenCalledWith({ type: 'Like' }, actor);
		expect(manager.execute).toHaveBeenCalledOnce();
	});

	test('a concurrent delete and replacement after selection cannot decrement the new reaction', async () => {
		const { service, repository, buffering, events } = createService('❤', true);
		repository.delete.mockResolvedValueOnce({ affected: 0 });
		await expect(service.delete(actor, note, '❤')).rejects.toMatchObject({ id: '60527ec9-b4cb-4a88-a6bd-32d3ad26817d' });
		expect(repository.delete).toHaveBeenCalledWith('original-reaction');
		expect(buffering.delete).not.toHaveBeenCalled();
		expect(events.publishNoteStream).not.toHaveBeenCalled();
	});

	test('account-deletion removal decrements counters without federating an Undo', async () => {
		const { service, repository, buffering, events, renderer, manager } = createService('❤');
		const record = { id: 'original-reaction', noteId: 'note', userId: 'actor', reaction: '❤' } as never;
		await expect(service.removeReaction(record, note)).resolves.toBe(true);
		expect(repository.delete).toHaveBeenCalledWith('original-reaction');
		expect(buffering.delete).toHaveBeenCalledWith('note', 'actor', '❤');
		expect(events.publishNoteStream).toHaveBeenCalledOnce();
		expect(renderer.renderUndo).not.toHaveBeenCalled();
		expect(manager.execute).not.toHaveBeenCalled();
	});

	test('native removal still deletes any reaction when no expected value is provided', async () => {
		const { service, repository, buffering } = createService('👍', true);
		await service.delete(actor, note);
		expect(repository.delete).toHaveBeenCalledWith('original-reaction');
		expect(buffering.delete).toHaveBeenCalledWith('note', 'actor', '👍');
	});

	test('batches visibleUserIds lookup into a single findBy query when federating Like on a specified note', async () => {
		const { service, manager } = createService();
		const usersRepository = {
			findBy: vi.fn().mockResolvedValue([
				{ id: 'local-1', host: null },
				{ id: 'remote-1', host: 'remote.example' },
				{ id: 'remote-2', host: 'other.example' },
			]),
			findOneBy: vi.fn(),
		};
		const addDirectRecipe = vi.fn();
		Object.assign(manager, { addDirectRecipe });
		Object.assign(service, {
			usersRepository,
			userEntityService: {
				isLocalUser: (u: { host: string | null }) => u.host == null,
				isRemoteUser: (u: { host: string | null }) => u.host != null,
			},
		});

		await service.create(actor, {
			...(note as Record<string, unknown>),
			visibility: 'specified',
			visibleUserIds: ['local-1', 'remote-1', 'remote-1', 'remote-2'],
		} as never, '👍');

		expect(usersRepository.findBy).toHaveBeenCalledTimes(1);
		expect(usersRepository.findBy.mock.calls[0][0].id.value).toEqual(['local-1', 'remote-1', 'remote-2']);
		expect(usersRepository.findOneBy).not.toHaveBeenCalled();
		expect(addDirectRecipe).toHaveBeenCalledTimes(2);
	});

	test('creates reaction notification for 1-on-1 federated direct messages while delivering federated Like', async () => {
		const { service, notification, renderer, manager } = createService();
		const usersRepository = {
			findBy: vi.fn().mockResolvedValue([{ id: 'remote-carol', host: 'remote.example' }]),
			findOneBy: vi.fn(),
		};
		const addDirectRecipe = vi.fn();
		Object.assign(manager, { addDirectRecipe });
		Object.assign(service, {
			usersRepository,
			userEntityService: {
				isLocalUser: (u: { host: string | null }) => u.host == null,
				isRemoteUser: (u: { host: string | null }) => u.host != null,
			},
		});

		await service.create(
			{ id: 'remote-carol', host: 'remote.example', isBot: false },
			{
				...(note as Record<string, unknown>),
				userId: 'local-alice',
				userHost: null,
				visibility: 'specified',
				visibleUserIds: ['remote-carol'],
			} as never,
			'❤️',
		);

		expect(notification.createNotification).toHaveBeenCalledWith('local-alice', 'reaction', { noteId: 'note', reaction: '❤' }, 'remote-carol', { isDirectMessage: true });
		expect(renderer.renderLike).not.toHaveBeenCalled();
		expect(manager.execute).not.toHaveBeenCalled();

		const { service: localService, notification: localNotif, manager: localMgr } = createService();
		const localAddDirect = vi.fn();
		Object.assign(localMgr, { addDirectRecipe: localAddDirect });
		Object.assign(localService, {
			usersRepository: {
				findBy: vi.fn().mockResolvedValue([{ id: 'remote-carol', host: 'remote.example' }]),
				findOneBy: vi.fn(),
			},
			userEntityService: {
				isLocalUser: (u: { host: string | null }) => u.host == null,
				isRemoteUser: (u: { host: string | null }) => u.host != null,
			},
		});

		await localService.create(
			{ id: 'local-bob', host: null, isBot: false },
			{
				...(note as Record<string, unknown>),
				userId: 'local-bob',
				userHost: null,
				visibility: 'specified',
				visibleUserIds: ['remote-carol'],
			} as never,
			'❤️',
		);

		expect(localAddDirect).toHaveBeenCalledOnce();
		expect(localMgr.execute).toHaveBeenCalledOnce();
	});

	test('creates standard reaction notification for specified DMs and never sends followers Undo on specified notes', async () => {
		const { service, repository, notification, renderer, manager } = createService();
		const usersRepository = {
			findBy: vi.fn().mockResolvedValue([{ id: 'remote-carol', host: 'remote.example' }]),
			findOneBy: vi.fn().mockResolvedValue({ id: 'remote-carol', host: 'remote.example' }),
		};
		const addDirectRecipe = vi.fn();
		const addFollowersRecipe = vi.fn();
		Object.assign(manager, { addDirectRecipe, addFollowersRecipe });
		repository.findOneBy.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'rx-1', userId: 'local-alice', noteId: 'note-1', reaction: '❤️' });
		Object.assign(service, {
			usersRepository,
			userEntityService: {
				isLocalUser: (u: { host: string | null }) => u.host == null,
				isRemoteUser: (u: { host: string | null }) => u.host != null,
			},
		});

		await service.create(
			{ id: 'local-bob', host: null, isBot: false },
			{
				...(note as Record<string, unknown>),
				userId: 'local-alice',
				userHost: null,
				visibility: 'specified',
				visibleUserIds: ['local-bob', 'remote-carol'],
			} as never,
			'❤️',
		);
		expect(notification.createNotification).toHaveBeenCalledWith('local-alice', 'reaction', { noteId: 'note', reaction: '❤' }, 'local-bob', { isDirectMessage: true });

		await service.delete(
			{ id: 'local-alice', host: null, isBot: false },
			{
				...(note as Record<string, unknown>),
				userId: 'remote-carol',
				userHost: 'remote.example',
				visibility: 'specified',
				visibleUserIds: ['local-alice'],
			} as never,
		);

		expect(renderer.renderUndo).toHaveBeenCalledOnce();
		expect(addFollowersRecipe).not.toHaveBeenCalled();
		expect(addDirectRecipe).toHaveBeenCalled();
	});

	test('attaches createdAt and author visibility policy to reacted and unreacted note stream events', async () => {
		const { service, repository, events } = createService('❤', false);
		const authorPolicy = {
			id: 'author',
			requireSigninToViewContents: true,
			makeNotesFollowersOnlyBefore: null,
			makeNotesHiddenBefore: 1700000000,
		};
		const findOne = vi.fn().mockResolvedValue(authorPolicy);
		Object.assign(service, {
			usersRepository: { findOne },
		});

		await service.create(actor, note, '❤', { replaceExisting: false });
		repository.findOneBy.mockResolvedValueOnce({ id: 'original-reaction', noteId: 'note', userId: 'actor', reaction: '❤' });
		await service.delete(actor, note, '❤');

		expect(findOne).toHaveBeenCalledTimes(2);
		expect(events.publishNoteStream).toHaveBeenNthCalledWith(
			1,
			expect.objectContaining({
				id: 'note',
				createdAt: '1970-01-01T00:00:00.000Z',
				user: expect.objectContaining({
					requireSigninToViewContents: true,
					makeNotesHiddenBefore: 1700000000,
				}),
			}),
			'reacted',
			expect.objectContaining({ userId: 'actor', reaction: '❤' }),
		);
		expect(events.publishNoteStream).toHaveBeenNthCalledWith(
			2,
			expect.objectContaining({
				id: 'note',
				createdAt: '1970-01-01T00:00:00.000Z',
				user: expect.objectContaining({
					requireSigninToViewContents: true,
					makeNotesHiddenBefore: 1700000000,
				}),
			}),
			'unreacted',
			expect.objectContaining({ userId: 'actor', reaction: '❤' }),
		);
	});

	test('resolves author policy once before writes on replacement and skips lookup when note.user is preloaded', async () => {
		const { service, repository, buffering } = createService('👍');
		const txRepo = {
			query: vi.fn().mockResolvedValue(undefined),
			findOneBy: vi.fn().mockResolvedValue({ id: 'original-reaction', noteId: 'note', userId: 'actor', reaction: '👍' }),
			delete: vi.fn().mockResolvedValue({ affected: 1 }),
			insert: vi.fn().mockResolvedValue({}),
		};
		Object.assign(repository, {
			manager: {
				transaction: vi.fn(async (cb: (em: { getRepository: () => typeof txRepo }) => Promise<unknown>) =>
					cb({ getRepository: () => txRepo })),
			},
		});
		const findOne = vi.fn().mockRejectedValueOnce(new Error('transient author lookup failure'));
		Object.assign(service, { usersRepository: { findOne } });

		await expect(service.create(actor, note, '❤')).rejects.toThrow('transient author lookup failure');
		expect(txRepo.delete).not.toHaveBeenCalled();
		expect(txRepo.insert).not.toHaveBeenCalled();
		expect(buffering.delete).not.toHaveBeenCalled();
		expect(buffering.create).not.toHaveBeenCalled();

		findOne.mockResolvedValue({
			id: 'author',
			requireSigninToViewContents: false,
			makeNotesFollowersOnlyBefore: null,
			makeNotesHiddenBefore: null,
		});
		await service.create(actor, note, '❤');
		expect(findOne).toHaveBeenCalledTimes(2);
		expect(txRepo.delete).toHaveBeenCalledWith('original-reaction');
		expect(txRepo.insert).toHaveBeenCalledOnce();
		expect(buffering.delete).toHaveBeenCalledWith('note', 'actor', '👍');
		expect(buffering.create).toHaveBeenCalledWith('note', 'actor', '❤');

		findOne.mockClear();
		await service.removeReaction(
			{ id: 'original-reaction', noteId: 'note', userId: 'actor', reaction: '❤' } as never,
			{
				...(note as Record<string, unknown>),
				user: {
					id: 'author',
					requireSigninToViewContents: true,
					makeNotesFollowersOnlyBefore: null,
					makeNotesHiddenBefore: null,
				},
			} as never,
		);
		expect(findOne).not.toHaveBeenCalled();
	});
});
