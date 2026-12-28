/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, Optional } from '@nestjs/common';
import type * as Redis from 'ioredis';
import { DI } from '@/di-symbols.js';
import type { UsersRepository, NotesRepository, PollsRepository } from '@/models/_.js';
import type { Config } from '@/config.js';
import { MiNote } from '@/models/Note.js';
import { MiPoll } from '@/models/content-models.js';
import type { MiRemoteUser } from '@/models/User.js';
import type Logger from '@/logger.js';
import { bindThis } from '@/decorators.js';
import { getOneApId, isQuestion } from '../type.js';
import { IdService } from '@/core/IdService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { ApLoggerService } from '../ApLoggerService.js';
import { ApResolverService } from '../ApResolverService.js';
import type { Resolver } from '../ApResolverService.js';
import type { IObject } from '../type.js';

const QUESTION_WATERMARK_TTL_SEC = 90 * 24 * 60 * 60;
const ADVANCE_QUESTION_WATERMARK_LUA = `
local cur = tonumber(redis.call('GET', KEYS[1]))
local nextVal = tonumber(ARGV[1])
if (not cur) or (nextVal > cur) then
  redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
  return ARGV[1]
end
return tostring(cur)
`;

@Injectable()
export class ApQuestionService {
	private logger: Logger;

	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.notesRepository) private notesRepository: NotesRepository,
		@Inject(DI.pollsRepository) private pollsRepository: PollsRepository,
		private apResolverService: ApResolverService,
		private apLoggerService: ApLoggerService,
		private utilityService: UtilityService,
		@Optional() private idService?: IdService,
		@Optional() @Inject(DI.redis) private redisClient?: Redis.Redis,
	) {
		this.logger = this.apLoggerService.logger;
	}

	private questionWatermarkKey(noteId: MiNote['id']): string {
		return `ap:question:updatedAt:${noteId}`;
	}

	public async getQuestionWatermarkMs(noteId: MiNote['id']): Promise<number | null> {
		if (typeof this.redisClient?.get !== 'function') return null;
		const raw = await this.redisClient.get(this.questionWatermarkKey(noteId));
		if (raw == null) return null;
		const parsed = Number(raw);
		return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
	}

	public async advanceQuestionWatermarkMs(noteId: MiNote['id'], updatedAtMs: number): Promise<void> {
		if (!Number.isFinite(updatedAtMs) || updatedAtMs <= 0 || this.redisClient == null) return;
		const key = this.questionWatermarkKey(noteId);
		const nextRaw = String(Math.floor(updatedAtMs));
		if (typeof this.redisClient.eval === 'function') {
			await this.redisClient.eval(ADVANCE_QUESTION_WATERMARK_LUA, 1, key, nextRaw, String(QUESTION_WATERMARK_TTL_SEC));
			return;
		}
		if (typeof this.redisClient.get === 'function' && typeof this.redisClient.set === 'function') {
			const curRaw = await this.redisClient.get(key);
			const cur = curRaw != null ? Number(curRaw) : NaN;
			if (!Number.isFinite(cur) || Number(nextRaw) > cur) {
				await this.redisClient.set(key, nextRaw, 'EX', QUESTION_WATERMARK_TTL_SEC);
			}
		}
	}

	@bindThis
	public async extractPollFromQuestion(source: string | IObject, resolver?: Resolver): Promise<{ choices: string[]; votes: number[]; multiple: boolean; expiresAt: Date | null }> {
		// eslint-disable-next-line no-param-reassign
		resolver ??= await this.apResolverService.createResolver();
		const question = await resolver.resolve(source);
		if (!isQuestion(question)) throw new Error('invalid type');

		const multiple = question.oneOf === undefined;
		if (multiple && question.anyOf === undefined) throw new Error('invalid question');

		const rawExpires = question.endTime ? new Date(question.endTime) : question.closed ? new Date(question.closed) : null;
		const expiresAt = rawExpires != null && !Number.isNaN(rawExpires.getTime()) ? rawExpires : null;
		const rawChoices = question[multiple ? 'anyOf' : 'oneOf'];
		if (rawChoices != null && !Array.isArray(rawChoices)) throw new Error('invalid apChoices: not an array');
		const validItems = (rawChoices ?? []).filter(x => x != null && typeof x.name === 'string' && x.name.length > 0);
		const choices = validItems.map(x => x.name!.slice(0, 256));
		const votes = validItems.map(x => {
			const count = x.replies?.totalItems ?? x._misskey_votes ?? 0;
			return Number.isInteger(count) && count >= 0 ? count : 0;
		});
		return { choices, votes, multiple, expiresAt };
	}

	@bindThis
	public async updateQuestion(value: string | IObject, actor?: MiRemoteUser, resolver?: Resolver): Promise<boolean> {
		const uri = typeof value === 'string' ? value : value.id;
		if (uri == null) throw new Error('uri is null');
		if (this.utilityService.isUriLocal(uri)) throw new Error('uri points local');

		const note = await this.notesRepository.findOneBy({ uri });
		const poll = note ? await this.pollsRepository.findOneBy({ noteId: note.id }) : null;
		const user = poll ? await this.usersRepository.findOneBy({ id: poll.userId }) : null;
		if (note == null || poll == null || user == null) throw new Error('Question is not registered');

		// eslint-disable-next-line no-param-reassign
		resolver ??= await this.apResolverService.createResolver();
		const question = await resolver.resolve(value);
		this.logger.debug(`fetched question: ${JSON.stringify(question, null, 2)}`);
		if (!isQuestion(question)) throw new Error('object is not a Question');

		const attribution = question.attributedTo ? getOneApId(question.attributedTo) : user.uri;
		if (attribution !== user.uri || (actor && attribution !== actor.uri)) {
			throw new Error('Refusing to ingest update for poll by different user');
		}

		const multiple = question.oneOf === undefined;
		const apChoices = multiple ? question.anyOf : question.oneOf;
		if (!Array.isArray(apChoices)) throw new Error('invalid apChoices: ' + apChoices);
		const validItems = apChoices.filter(x => x != null && typeof x.name === 'string' && x.name.length > 0);
		if (validItems.length === 0) throw new Error('invalid apChoices: empty');
		const nextChoices = validItems.map(x => x.name!.slice(0, 256));
		const questionUpdated = typeof question.updated === 'string' ? new Date(question.updated) : null;
		const hasValidQuestionUpdated = questionUpdated != null && !Number.isNaN(questionUpdated.getTime());
		const questionPublished = typeof question.published === 'string' ? new Date(question.published) : null;
		const hasValidQuestionPublished = questionPublished != null && !Number.isNaN(questionPublished.getTime());

		const redisWatermarkMs = await this.getQuestionWatermarkMs(note.id);
		const resolveBaselineMs = (targetNote: Pick<MiNote, 'id' | 'updatedAt'>): number | null => {
			let dbMs: number | null = null;
			if (targetNote.updatedAt != null) {
				dbMs = targetNote.updatedAt.getTime();
			} else if (typeof targetNote.id === 'string' && typeof this.idService?.parse === 'function') {
				try {
					const parsedMs = this.idService.parse(targetNote.id).date.getTime();
					if (Number.isFinite(parsedMs) && parsedMs > 0) dbMs = parsedMs;
				} catch {
				}
			}
			if (dbMs == null && hasValidQuestionPublished) dbMs = questionPublished.getTime();
			if (dbMs != null && redisWatermarkMs != null) return Math.max(dbMs, redisWatermarkMs);
			return dbMs ?? redisWatermarkMs;
		};

		const txOutcome = await this.pollsRepository.manager.transaction(async em => {
			const noteRepo = em.getRepository(MiNote);
			const pollRepo = em.getRepository(MiPoll);
			const latestNote = await noteRepo.findOne({ where: { id: note.id }, lock: { mode: 'pessimistic_write' } });
			if (latestNote == null) return { accepted: false, changed: false };
			const lockedPoll = await pollRepo.findOne({ where: { noteId: note.id }, lock: { mode: 'pessimistic_write' } });
			if (lockedPoll == null) return { accepted: false, changed: false };
			const baselineMs = resolveBaselineMs(latestNote);
			if (hasValidQuestionUpdated && baselineMs != null && questionUpdated.getTime() < baselineMs) {
				return { accepted: false, changed: false };
			}
			const choicesChanged = lockedPoll.choices.length !== nextChoices.length
				|| lockedPoll.choices.some((choice, idx) => choice !== nextChoices[idx]);
			const multipleChanged = lockedPoll.multiple !== multiple;
			if (choicesChanged || multipleChanged) {
				return { accepted: false, changed: false };
			}
			const nextVotes = lockedPoll.choices.map((choice, idx) => {
				const matched = validItems[idx]?.name === choice ? validItems[idx] : validItems.find(ap => ap.name === choice);
				const newCount = matched?.replies?.totalItems ?? matched?._misskey_votes;
				if (newCount == null || !(Number.isInteger(newCount) && newCount >= 0)) throw new Error('invalid newCount: ' + newCount);
				return newCount;
			});
			const votesChanged = lockedPoll.votes.length !== nextVotes.length
				|| lockedPoll.votes.some((v, idx) => v !== nextVotes[idx]);
			if (!votesChanged) return { accepted: true, changed: false };
			await pollRepo.update({ noteId: note.id }, { votes: nextVotes });
			return { accepted: true, changed: true };
		});
		if (txOutcome.accepted && hasValidQuestionUpdated) {
			await this.advanceQuestionWatermarkMs(note.id, questionUpdated.getTime());
		}
		return txOutcome.changed;
	}
}
