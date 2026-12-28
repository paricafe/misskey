/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { MiPoll, MiPollVote } from '@/models/content-models.js';
import { MiNote } from '@/models/Note.js';
import { MiFollowing } from '@/models/social-models.js';
import { PollVoteService } from './PollVoteService.js';

type FailurePoint = 'insert' | 'firstUpdate' | 'secondUpdate';

function createService(options: {
	multiple?: boolean;
	choices?: string[];
	expiresAt?: Date | null;
	existingChoices?: number[];
	blocked?: boolean;
	failurePoint?: FailurePoint;
	remote?: boolean;
	voterHost?: string;
	hasPoll?: boolean;
	noteMissing?: boolean;
	visible?: boolean;
	advisoryLockWait?: () => Promise<void>;
} = {}) {
	const me = { id: 'voter-id', host: options.voterHost ?? null };
	const note = {
		id: 'note-id',
		userId: 'poll-owner-id',
		userHost: options.remote === true ? 'remote.example' : null,
		hasPoll: options.hasPoll ?? true,
	};
	let persistedPoll = {
		noteId: note.id,
		expiresAt: options.expiresAt ?? null,
		multiple: options.multiple ?? true,
		choices: options.choices ?? ['red', 'green', 'blue'],
		votes: (options.choices ?? ['red', 'green', 'blue']).map(() => 0),
	};
	let persistedVotes = (options.existingChoices ?? []).map((choice, index) => ({
		id: `existing-${index}`,
		noteId: note.id,
		userId: me.id,
		choice,
	}));
	let transactionPoll = persistedPoll;
	let transactionVotes = persistedVotes;
	let updateCount = 0;
	let id = 0;
	const order: string[] = [];

	const pollsRepository = {
		findOne: vi.fn(async () => {
			order.push('poll:read');
			return { ...transactionPoll, choices: [...transactionPoll.choices], votes: [...transactionPoll.votes] };
		}),
		findOneByOrFail: vi.fn(async () => {
			order.push('poll:read');
			return { ...transactionPoll, choices: [...transactionPoll.choices], votes: [...transactionPoll.votes] };
		}),
		query: vi.fn(async (sql: string, parameters: unknown[]) => {
			if (sql.includes('pg_advisory_xact_lock')) {
				order.push('lock');
				await options.advisoryLockWait?.();
				return [];
			}

			order.push('poll:update');
			updateCount++;
			const [index, noteId] = parameters as [number, string];
			if (noteId !== note.id) throw new Error('unexpected note');
			transactionPoll.votes[index - 1]++;
			if (
				(options.failurePoint === 'firstUpdate' && updateCount === 1) ||
				(options.failurePoint === 'secondUpdate' && updateCount === 2)
			) {
				throw new Error('forced update failure');
			}
			return [];
		}),
	};
	const pollVotesRepository = {
		findBy: vi.fn(async () => {
			order.push('votes:read');
			return transactionVotes.map(vote => ({ ...vote }));
		}),
		insert: vi.fn(async (rows: Array<{ id: string; noteId: string; userId: string; choice: number }>) => {
			order.push('votes:insert');
			transactionVotes.push(...rows.map(row => ({ ...row })));
			if (options.failurePoint === 'insert') throw new Error('forced insert failure');
			return {};
		}),
		manager: {
			transaction: vi.fn(async (callback: (manager: { getRepository: (entity: unknown) => unknown }) => Promise<unknown>) => {
				transactionPoll = { ...persistedPoll, choices: [...persistedPoll.choices], votes: [...persistedPoll.votes] };
				transactionVotes = persistedVotes.map(vote => ({ ...vote }));
				updateCount = 0;
				order.push('transaction:start');
				try {
					const result = await callback({
						getRepository: entity => {
							if (entity === MiNote) return notesRepository;
							if (entity === MiPoll) return pollsRepository;
							if (entity === MiPollVote) return pollVotesRepository;
							throw new Error('unexpected repository');
						},
					});
					persistedPoll = transactionPoll;
					persistedVotes = transactionVotes;
					order.push('commit');
					return result;
				} catch (error) {
					order.push('rollback');
					throw error;
				}
			}),
		},
	};
	const usersRepository = {
		findOneByOrFail: vi.fn().mockResolvedValue({
			id: note.userId,
			host: 'remote.example',
			inbox: 'https://remote.example/inbox',
		}),
	};
	const notesRepository = {
		findOne: options.noteMissing === true
			? vi.fn().mockResolvedValue(null)
			: vi.fn().mockResolvedValue(note),
		findOneBy: options.noteMissing === true
			? vi.fn().mockResolvedValue(null)
			: vi.fn().mockResolvedValue(note),
	};
	const userBlockingService = {
		checkBlocked: vi.fn().mockResolvedValue(options.blocked ?? false),
	};
	const noteEntityService = {
		isVisibleForMe: vi.fn().mockResolvedValue(options.visible ?? true),
	};
	const globalEventService = {
		publishNoteStream: vi.fn(() => order.push('event')),
	};
	const queueService = {
		deliver: vi.fn(() => {
			order.push('deliver');
			return Promise.resolve();
		}),
	};
	const apRendererService = {
		renderVote: vi.fn(async (_user, vote: { id: string }) => ({ id: `activity-${vote.id}` })),
		addContext: vi.fn(value => value),
	};
	const pollService = {
		deliverQuestionUpdate: vi.fn(() => {
			order.push('question:update');
			return Promise.resolve();
		}),
	};
	const idService = {
		gen: vi.fn(() => `vote-${++id}`),
	};
	const service = new PollVoteService(
		usersRepository as never,
		notesRepository as never,
		pollVotesRepository as never,
		idService as never,
		queueService as never,
		pollService as never,
		apRendererService as never,
		globalEventService as never,
		userBlockingService as never,
		noteEntityService as never,
	);

	return {
		service,
		me,
		note,
		pollsRepository,
		pollVotesRepository,
		usersRepository,
		notesRepository,
		userBlockingService,
		noteEntityService,
		globalEventService,
		queueService,
		apRendererService,
		pollService,
		idService,
		order,
		persisted: () => ({
			poll: persistedPoll,
			votes: persistedVotes,
		}),
	};
}

describe(PollVoteService, () => {
	test('rejects the complete request when one choice is invalid', async () => {
		const { service, note, me, pollVotesRepository, persisted } = createService();

		await expect(service.vote(note.id, [0, 999], me as never)).rejects.toMatchObject({ code: 'INVALID_CHOICE' });

		expect(pollVotesRepository.insert).not.toHaveBeenCalled();
		expect(persisted().votes).toHaveLength(0);
	});

	test('rejects multiple choices for a single-choice poll', async () => {
		const { service, note, me, pollVotesRepository, persisted } = createService({ multiple: false });

		await expect(service.vote(note.id, [0, 1], me as never)).rejects.toMatchObject({ code: 'INVALID_CHOICE' });

		expect(pollVotesRepository.insert).not.toHaveBeenCalled();
		expect(persisted().votes).toHaveLength(0);
	});

	test('inserts every requested choice in request order for a multiple-choice poll', async () => {
		const { service, note, me, pollsRepository, pollVotesRepository, persisted } = createService();

		await service.vote(note.id, [2, 0], me as never);

		expect(pollVotesRepository.insert).toHaveBeenCalledWith([
			expect.objectContaining({ choice: 2 }),
			expect.objectContaining({ choice: 0 }),
		]);
		expect(pollsRepository.query).toHaveBeenCalledWith(
			expect.stringContaining('votes[$1]'),
			[3, note.id],
		);
		expect(pollsRepository.query).toHaveBeenCalledWith(
			expect.stringContaining('votes[$1]'),
			[1, note.id],
		);
		expect(persisted().votes.map(vote => vote.choice)).toEqual([2, 0]);
		expect(persisted().poll.votes).toEqual([1, 0, 1]);
	});

	test('rejects duplicate choices without writes or side effects', async () => {
		const {
			service,
			note,
			me,
			pollsRepository,
			pollVotesRepository,
			globalEventService,
			queueService,
			pollService,
			persisted,
		} = createService({ remote: true });

		await expect(service.vote(note.id, [0, 0], me as never)).rejects.toMatchObject({ code: 'INVALID_CHOICE' });

		expect(pollVotesRepository.insert).not.toHaveBeenCalled();
		expect(pollsRepository.query.mock.calls.filter(([sql]) => sql.includes('UPDATE poll'))).toHaveLength(0);
		expect(globalEventService.publishNoteStream).not.toHaveBeenCalled();
		expect(queueService.deliver).not.toHaveBeenCalled();
		expect(pollService.deliverQuestionUpdate).not.toHaveBeenCalled();
		expect(persisted().votes).toHaveLength(0);
		expect(persisted().poll.votes).toEqual([0, 0, 0]);
	});

	test('rejects the complete request when one requested choice was already voted', async () => {
		const { service, note, me, pollVotesRepository, persisted } = createService({ existingChoices: [1] });

		await expect(service.vote(note.id, [0, 1], me as never)).rejects.toMatchObject({ code: 'ALREADY_VOTED' });

		expect(pollVotesRepository.insert).not.toHaveBeenCalled();
		expect(persisted().votes.map(vote => vote.choice)).toEqual([1]);
	});

	test('allows a new choice on a multiple-choice poll after a different existing vote', async () => {
		const { service, note, me, persisted } = createService({ existingChoices: [2] });

		await service.vote(note.id, [0, 1], me as never);

		expect(persisted().votes.map(vote => vote.choice)).toEqual([2, 0, 1]);
	});

	test('rejects any additional vote on a single-choice poll', async () => {
		const { service, note, me, pollVotesRepository } = createService({ multiple: false, existingChoices: [2] });

		await expect(service.vote(note.id, [0], me as never)).rejects.toMatchObject({ code: 'ALREADY_VOTED' });

		expect(pollVotesRepository.insert).not.toHaveBeenCalled();
	});

	test('rejects an expired poll without inserting', async () => {
		const { service, note, me, pollVotesRepository } = createService({ expiresAt: new Date(Date.now() - 1000) });

		await expect(service.vote(note.id, [0], me as never)).rejects.toMatchObject({ code: 'ALREADY_EXPIRED' });

		expect(pollVotesRepository.insert).not.toHaveBeenCalled();
	});

	test('rejects a poll at the exact expiry boundary after acquiring the advisory lock', async () => {
		vi.useFakeTimers();
		try {
			const beforeExpiry = new Date('2026-07-23T00:00:00.000Z');
			const atExpiry = new Date('2026-07-23T00:00:01.000Z');
			vi.setSystemTime(beforeExpiry);

			let releaseLock!: () => void;
			const lockGate = new Promise<void>(resolve => {
				releaseLock = resolve;
			});
			let signalLockStarted!: () => void;
			const lockStarted = new Promise<void>(resolve => {
				signalLockStarted = resolve;
			});
			const {
				service,
				note,
				me,
				pollsRepository,
				pollVotesRepository,
				globalEventService,
				queueService,
				pollService,
				persisted,
			} = createService({
				remote: true,
				expiresAt: atExpiry,
				advisoryLockWait: async () => {
					signalLockStarted();
					await lockGate;
				},
			});

			const voting = service.vote(note.id, [0], me as never);
			await lockStarted;
			vi.setSystemTime(atExpiry);
			releaseLock();

			await expect(voting).rejects.toMatchObject({ code: 'ALREADY_EXPIRED' });
			expect(pollVotesRepository.insert).not.toHaveBeenCalled();
			expect(pollsRepository.query.mock.calls.filter(([sql]) => sql.includes('UPDATE poll'))).toHaveLength(0);
			expect(globalEventService.publishNoteStream).not.toHaveBeenCalled();
			expect(queueService.deliver).not.toHaveBeenCalled();
			expect(pollService.deliverQuestionUpdate).not.toHaveBeenCalled();
			expect(persisted().votes).toHaveLength(0);
			expect(persisted().poll.votes).toEqual([0, 0, 0]);
		} finally {
			vi.useRealTimers();
		}
	});

	test('generates vote IDs using the time after the advisory lock is acquired', async () => {
		vi.useFakeTimers();
		try {
			vi.setSystemTime(new Date('2026-07-23T00:00:00.000Z'));

			let releaseLock!: () => void;
			const lockGate = new Promise<void>(resolve => {
				releaseLock = resolve;
			});
			let signalLockStarted!: () => void;
			const lockStarted = new Promise<void>(resolve => {
				signalLockStarted = resolve;
			});
			const {
				service,
				note,
				me,
				idService,
			} = createService({
				expiresAt: new Date('2026-07-23T00:01:00.000Z'),
				advisoryLockWait: async () => {
					signalLockStarted();
					await lockGate;
				},
			});

			const voting = service.vote(note.id, [0], me as never);
			await lockStarted;
			const afterLock = new Date('2026-07-23T00:00:02.000Z');
			vi.setSystemTime(afterLock);
			releaseLock();
			await voting;

			expect(idService.gen).toHaveBeenCalledWith(afterLock.getTime());
		} finally {
			vi.useRealTimers();
		}
	});

	test('rejects a voter blocked by the poll author before starting a transaction', async () => {
		const { service, note, me, pollVotesRepository } = createService({ blocked: true });

		await expect(service.vote(note.id, [0], me as never)).rejects.toMatchObject({ code: 'YOU_HAVE_BEEN_BLOCKED' });

		expect(pollVotesRepository.manager.transaction).not.toHaveBeenCalled();
		expect(pollVotesRepository.insert).not.toHaveBeenCalled();
	});

	test('preserves the native no-such-note error', async () => {
		const { service, note, me, pollVotesRepository } = createService({ noteMissing: true });

		await expect(service.vote(note.id, [0], me as never)).rejects.toMatchObject({
			code: 'NO_SUCH_NOTE',
			id: 'ecafbd2e-c283-4d6d-aecb-1a0a33b75396',
		});
		expect(pollVotesRepository.manager.transaction).not.toHaveBeenCalled();
	});

	test('preserves the native no-poll error', async () => {
		const { service, note, me, pollVotesRepository } = createService({ hasPoll: false });

		await expect(service.vote(note.id, [0], me as never)).rejects.toMatchObject({
			code: 'NO_POLL',
			id: '5f979967-52d9-4314-a911-1c673727f92f',
		});
		expect(pollVotesRepository.manager.transaction).not.toHaveBeenCalled();
	});

	test('rejects an invisible note before starting a transaction or publishing side effects', async () => {
		const { service, note, me, noteEntityService, pollVotesRepository, globalEventService, queueService, pollService } = createService({ visible: false });

		await expect(service.vote(note.id, [0], me as never)).rejects.toMatchObject({
			code: 'NO_SUCH_NOTE',
			id: 'ecafbd2e-c283-4d6d-aecb-1a0a33b75396',
		});
		expect(noteEntityService.isVisibleForMe).toHaveBeenCalledWith(note, me.id);
		expect(pollVotesRepository.manager.transaction).not.toHaveBeenCalled();
		expect(pollVotesRepository.insert).not.toHaveBeenCalled();
		expect(globalEventService.publishNoteStream).not.toHaveBeenCalled();
		expect(queueService.deliver).not.toHaveBeenCalled();
		expect(pollService.deliverQuestionUpdate).not.toHaveBeenCalled();
	});

	test.each([
		['an insert failure', 'insert'],
		['the first counter update failing', 'firstUpdate'],
		['a later counter update failing', 'secondUpdate'],
	] as const)('rolls back all vote rows and counters when %s', async (_label, failurePoint) => {
		const { service, note, me, globalEventService, queueService, pollService, persisted } = createService({ failurePoint });

		await expect(service.vote(note.id, [0, 1], me as never)).rejects.toThrow(/forced (?:insert|update) failure/);

		expect(persisted().votes).toHaveLength(0);
		expect(persisted().poll.votes).toEqual([0, 0, 0]);
		expect(globalEventService.publishNoteStream).not.toHaveBeenCalled();
		expect(queueService.deliver).not.toHaveBeenCalled();
		expect(pollService.deliverQuestionUpdate).not.toHaveBeenCalled();
	});

	test('locks before re-reading poll and votes, then runs every side effect after commit', async () => {
		const {
			service,
			note,
			me,
			pollsRepository,
			globalEventService,
			queueService,
			pollService,
			order,
		} = createService({ remote: true });

		await service.vote(note.id, [0, 2], me as never);

		expect(pollsRepository.query).toHaveBeenCalledWith(
			expect.stringContaining('pg_advisory_xact_lock(hashtextextended($1, 0))'),
			[JSON.stringify([note.id, me.id])],
		);
		const lockKey = pollsRepository.query.mock.calls.find(([sql]) => sql.includes('pg_advisory_xact_lock'))?.[1][0];
		expect(lockKey).not.toContain('\0');
		expect(order.indexOf('lock')).toBeLessThan(order.indexOf('poll:read'));
		expect(order.indexOf('lock')).toBeLessThan(order.indexOf('votes:read'));
		expect(order.indexOf('commit')).toBeLessThan(order.indexOf('event'));
		expect(order.indexOf('commit')).toBeLessThan(order.indexOf('deliver'));
		expect(order.indexOf('commit')).toBeLessThan(order.indexOf('question:update'));
		expect(globalEventService.publishNoteStream).toHaveBeenCalledTimes(2);
		expect(queueService.deliver).toHaveBeenCalledTimes(2);
		expect(pollService.deliverQuestionUpdate).toHaveBeenCalledTimes(1);
	});
});

describe('federated poll voting', () => {
	test('uses the shared transaction lock for a remote actor without sending a local vote', async () => {
		const { service, note, me, pollsRepository, queueService, pollService, persisted, order } = createService({ voterHost: 'remote.example', remote: true });
		await service.vote(note.id, [0, 1], me as never);
		expect(pollsRepository.query).toHaveBeenCalledWith(expect.stringContaining('pg_advisory_xact_lock'), [JSON.stringify([note.id, me.id])]);
		expect(order.indexOf('lock')).toBeLessThan(order.indexOf('votes:read'));
		expect(persisted().votes).toHaveLength(2);
		expect(persisted().poll.votes).toEqual([1, 1, 0]);
		expect(queueService.deliver).not.toHaveBeenCalled();
		expect(pollService.deliverQuestionUpdate).toHaveBeenCalledOnce();
	});

	test('rejects a second remote choice on a single-choice poll after re-reading votes', async () => {
		const { service, note, me, persisted } = createService({ voterHost: 'remote.example', multiple: false });
		await service.vote(note.id, [0], me as never);
		await expect(service.vote(note.id, [1], me as never)).rejects.toMatchObject({ code: 'ALREADY_VOTED' });
		expect(persisted().votes.map(vote => vote.choice)).toEqual([0]);
	});

	test('rolls back remote votes with their counters on storage failure', async () => {
		const { service, note, me, persisted, globalEventService } = createService({ voterHost: 'remote.example', failurePoint: 'firstUpdate' });
		await expect(service.vote(note.id, [0], me as never)).rejects.toThrow('forced update failure');
		expect(persisted().votes).toHaveLength(0);
		expect(persisted().poll.votes).toEqual([0, 0, 0]);
		expect(globalEventService.publishNoteStream).not.toHaveBeenCalled();
	});

	test.each([
		[{ blocked: true }, 'YOU_HAVE_BEEN_BLOCKED'],
		[{ expiresAt: new Date(0) }, 'ALREADY_EXPIRED'],
	])('applies shared validation to remote votes: %s', async (options, code) => {
		const { service, note, me, persisted } = createService({ ...options, voterHost: 'remote.example' });
		await expect(service.vote(note.id, [0], me as never)).rejects.toMatchObject({ code });
		expect(persisted().votes).toHaveLength(0);
	});

	test('rejects stale choice submissions when expectedChoiceTexts no longer match the locked poll options', async () => {
		const { service, note, me, persisted } = createService({ choices: ['blue', 'red'] });
		await expect(service.vote(note.id, [0], me as never, ['red'])).rejects.toMatchObject({ code: 'INVALID_CHOICE' });
		expect(persisted().votes).toHaveLength(0);
		await service.vote(note.id, [0], me as never, ['blue']);
		expect(persisted().votes.map(vote => vote.choice)).toEqual([0]);
	});

	test('acquires Note pessimistic_write lock before Poll lock and rechecks narrowed visibility in transaction', async () => {
		const lockSequence: string[] = [];
		const me = { id: 'voter-1', host: null };
		const initialNote = { id: 'note-1', userId: 'owner-1', userHost: null, hasPoll: true, visibility: 'public' };
		const narrowedNote = { ...initialNote, visibility: 'followers' };
		const txNotesRepo = {
			findOne: vi.fn(async () => {
				lockSequence.push('note:lock');
				return narrowedNote;
			}),
		};
		const txPollsRepo = {
			query: vi.fn(async () => []),
			findOne: vi.fn(async () => {
				lockSequence.push('poll:lock');
				return { noteId: 'note-1', multiple: false, expiresAt: null, choices: ['A', 'B'], votes: [0, 0] };
			}),
		};
		const txFollowingsRepo = {
			exists: vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true),
		};
		const txPollVotesRepo = {
			findBy: vi.fn(async () => []),
			insert: vi.fn(async () => ({})),
			manager: {
				transaction: vi.fn(async (cb: (em: { getRepository: (e: unknown) => unknown }) => Promise<unknown>) =>
					cb({
						getRepository: (entity: unknown) => {
							if (entity === MiNote) return txNotesRepo;
							if (entity === MiPoll) return txPollsRepo;
							if (entity === MiPollVote) return txPollVotesRepo;
							if (entity === MiFollowing) return txFollowingsRepo;
							throw new Error('unexpected repo');
						},
					})),
			},
		};
		const isVisibleForMe = vi.fn().mockResolvedValue(true);
		const globalUsersRepo = { findOneByOrFail: vi.fn() };
		const svc = new PollVoteService(
			globalUsersRepo as never,
			{ findOne: vi.fn().mockResolvedValue(initialNote), findOneBy: vi.fn().mockResolvedValue(initialNote) } as never,
			txPollVotesRepo as never,
			{ gen: () => 'v1' } as never,
			{} as never,
			{ deliverQuestionUpdate: vi.fn() } as never,
			{} as never,
			{ publishNoteStream: vi.fn() } as never,
			{ checkBlocked: vi.fn().mockResolvedValue(false) } as never,
			{ isVisibleForMe } as never,
		);

		await expect(svc.vote('note-1', [0], me as never)).rejects.toMatchObject({ code: 'NO_SUCH_NOTE' });
		expect(lockSequence).toEqual(['note:lock', 'poll:lock']);
		expect(txFollowingsRepo.exists).toHaveBeenCalledTimes(1);
		expect(isVisibleForMe).toHaveBeenCalledTimes(1);
		expect(globalUsersRepo.findOneByOrFail).not.toHaveBeenCalled();
		expect(txPollVotesRepo.insert).not.toHaveBeenCalled();

		const publishNoteStream = vi.fn();
		const followerVisibilityCheck = vi.fn().mockResolvedValue(true);
		const followerVoteSvc = new PollVoteService(
			globalUsersRepo as never,
			{ findOne: vi.fn().mockResolvedValue(initialNote), findOneBy: vi.fn().mockResolvedValue(initialNote) } as never,
			txPollVotesRepo as never,
			{ gen: () => 'v2' } as never,
			{} as never,
			{ deliverQuestionUpdate: vi.fn() } as never,
			{} as never,
			{ publishNoteStream } as never,
			{ checkBlocked: vi.fn().mockResolvedValue(false) } as never,
			{ isVisibleForMe: followerVisibilityCheck } as never,
		);
		await followerVoteSvc.vote('note-1', [0], me as never);
		expect(txFollowingsRepo.exists).toHaveBeenCalledTimes(2);
		expect(followerVisibilityCheck).toHaveBeenCalledTimes(1);
		expect(globalUsersRepo.findOneByOrFail).not.toHaveBeenCalled();
		expect(publishNoteStream).toHaveBeenCalledWith(
			expect.objectContaining({ id: 'note-1', visibility: 'followers' }),
			'pollVoted',
			expect.objectContaining({ choice: 0, userId: 'voter-1' }),
		);

		const specifiedInitial = { id: 'note-spec', userId: 'owner-1', userHost: null, hasPoll: true, visibility: 'specified', visibleUserIds: ['voter-1'] };
		const specifiedRemoved = { ...specifiedInitial, visibleUserIds: [] as string[] };
		txNotesRepo.findOne.mockResolvedValueOnce(specifiedRemoved as never);
		const specVisible = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
		const specSvc = new PollVoteService(
			{} as never,
			{ findOne: vi.fn().mockResolvedValue(specifiedInitial), findOneBy: vi.fn().mockResolvedValue(specifiedInitial) } as never,
			txPollVotesRepo as never,
			{ gen: () => 'v3' } as never,
			{} as never,
			{ deliverQuestionUpdate: vi.fn() } as never,
			{} as never,
			{ publishNoteStream: vi.fn() } as never,
			{ checkBlocked: vi.fn().mockResolvedValue(false) } as never,
			{ isVisibleForMe: specVisible } as never,
		);
		await expect(specSvc.vote('note-spec', [0], me as never)).rejects.toMatchObject({ code: 'NO_SUCH_NOTE' });
	});

	test('populates author visibility policy and createdAt on pollVoted stream payloads when lockedNote omits user relation', async () => {
		const me = { id: 'voter-1', host: null };
		const authorPolicy = {
			id: 'owner-1',
			requireSigninToViewContents: true,
			makeNotesFollowersOnlyBefore: -3600,
			makeNotesHiddenBefore: null,
		};
		const initialNote = { id: 'note-policy', userId: 'owner-1', userHost: null, hasPoll: true, visibility: 'public', visibleUserIds: [] };
		const lockedNote = { id: 'note-policy', userId: 'owner-1', userHost: null, hasPoll: true, visibility: 'public', visibleUserIds: [] };
		const txPollsRepo = {
			findOne: vi.fn().mockResolvedValue({
				noteId: 'note-policy',
				noteVisibility: 'public',
				expiresAt: null,
				multiple: false,
				choices: ['yes', 'no'],
				votes: [0, 0],
			}),
			query: vi.fn().mockResolvedValue([]),
		};
		const txPollVotesRepo = {
			findBy: vi.fn().mockResolvedValue([]),
			insert: vi.fn().mockResolvedValue({}),
			manager: {
				transaction: vi.fn(async (cb: (mgr: { getRepository: (e: unknown) => unknown }) => Promise<unknown>) =>
					cb({
						getRepository: entity => {
							if (entity === MiNote) return { findOne: vi.fn().mockResolvedValue(lockedNote) };
							if (entity === MiPoll) return txPollsRepo;
							if (entity === MiPollVote) return txPollVotesRepo;
							throw new Error('unexpected repo');
						},
					})),
			},
		};
		const publishNoteStream = vi.fn();
		const findOneUser = vi.fn().mockResolvedValue(authorPolicy);
		const svc = new PollVoteService(
			{ findOne: findOneUser, findOneByOrFail: vi.fn() } as never,
			{ findOne: vi.fn().mockResolvedValue(initialNote), findOneBy: vi.fn().mockResolvedValue(initialNote) } as never,
			txPollVotesRepo as never,
			{
				gen: () => 'v-policy',
				parse: () => ({ date: new Date('2026-12-20T00:00:00.000Z') }),
			} as never,
			{} as never,
			{ deliverQuestionUpdate: vi.fn() } as never,
			{} as never,
			{ publishNoteStream } as never,
			{ checkBlocked: vi.fn().mockResolvedValue(false) } as never,
			{ isVisibleForMe: vi.fn().mockResolvedValue(true) } as never,
		);

		await svc.vote('note-policy', [0], me as never);

		expect(findOneUser).toHaveBeenCalledOnce();
		expect(publishNoteStream).toHaveBeenCalledWith(
			expect.objectContaining({
				id: 'note-policy',
				createdAt: '2026-12-20T00:00:00.000Z',
				user: expect.objectContaining({
					requireSigninToViewContents: true,
					makeNotesFollowersOnlyBefore: -3600,
				}),
			}),
			'pollVoted',
			{ choice: 0, userId: 'voter-1' },
		);
	});
});
