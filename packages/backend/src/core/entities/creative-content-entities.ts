/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { In } from 'typeorm';
import { MAX_PAGE_BLOCK_DEPTH, MAX_PAGE_BLOCKS } from '@/const.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { IdService } from '@/core/IdService.js';
import { awaitAll } from '@/misc/prelude/await-all.js';
import type { Packed } from '@/misc/json-schema.js';
import type {
	DriveFilesRepository,
	FlashLikesRepository,
	FlashsRepository,
	GalleryLikesRepository,
	GalleryPostsRepository,
	MiDriveFile,
	PageLikesRepository,
	PagesRepository,
	ReversiGamesRepository,
} from '@/models/_.js';
import type { MiFlash, MiFlashLike, MiGalleryLike, MiGalleryPost, MiPage, MiPageLike } from '@/models/content-models.js';
import type { MiReversiGame } from '@/models/chat-game-models.js';
import type { MiUser } from '@/models/User.js';
import { DriveFileEntityService } from './DriveFileEntityService.js';
import { UserEntityService } from './UserEntityService.js';
import { isoIdDate, loadEntity, packUsersToMap } from './entity-helpers.js';

@Injectable()
export class FlashEntityService {
	constructor(
		@Inject(DI.flashsRepository)
		private flashsRepository: FlashsRepository,
		@Inject(DI.flashLikesRepository)
		private flashLikesRepository: FlashLikesRepository,
		private userEntityService: UserEntityService,
		private idService: IdService,
	) {}

	@bindThis
	public async pack(
		src: MiFlash['id'] | MiFlash,
		me?: { id: MiUser['id'] } | null,
		hint?: { packedUser?: Packed<'UserLite'>; likedFlashIds?: MiFlash['id'][] },
	): Promise<Packed<'Flash'>> {
		const meId = me ? me.id : null;
		const flash = await loadEntity(this.flashsRepository, src);
		const user = hint?.packedUser ?? await this.userEntityService.pack(flash.user ?? flash.userId, me);
		const isLiked = meId
			? (hint?.likedFlashIds ? hint.likedFlashIds.includes(flash.id) : await this.flashLikesRepository.exists({ where: { flashId: flash.id, userId: meId } }))
			: undefined;

		return {
			id: flash.id,
			createdAt: isoIdDate(this.idService, flash.id),
			updatedAt: flash.updatedAt.toISOString(),
			userId: flash.userId,
			user,
			title: flash.title,
			summary: flash.summary,
			script: flash.script,
			visibility: flash.visibility,
			likedCount: flash.likedCount,
			isLiked,
		};
	}

	@bindThis
	public async packMany(flashes: MiFlash[], me?: { id: MiUser['id'] } | null) {
		const [userMap, likedFlashIds] = await Promise.all([
			packUsersToMap(this.userEntityService, flashes.map(f => f.user ?? f.userId), me),
			me
				? this.flashLikesRepository.createQueryBuilder('flashLike')
					.select('flashLike.flashId')
					.where('flashLike.userId = :userId', { userId: me.id })
					.getRawMany<{ flashLike_flashId: string }>()
					.then(likes => [...new Set(likes.map(like => like.flashLike_flashId))])
				: Promise.resolve([] as string[]),
		]);
		return Promise.all(flashes.map(f => this.pack(f, me, { packedUser: userMap.get(f.userId), likedFlashIds })));
	}
}

@Injectable()
export class FlashLikeEntityService {
	constructor(
		@Inject(DI.flashLikesRepository)
		private flashLikesRepository: FlashLikesRepository,
		private flashEntityService: FlashEntityService,
	) {}

	@bindThis
	public async pack(src: MiFlashLike['id'] | MiFlashLike, me?: { id: MiUser['id'] } | null) {
		const like = await loadEntity(this.flashLikesRepository, src);
		return { id: like.id, flash: await this.flashEntityService.pack(like.flash ?? like.flashId, me) };
	}

	@bindThis
	public packMany(likes: (MiFlashLike['id'] | MiFlashLike)[], me: { id: MiUser['id'] }) {
		return Promise.all(likes.map(x => this.pack(x, me)));
	}
}

@Injectable()
export class GalleryPostEntityService {
	constructor(
		@Inject(DI.galleryPostsRepository)
		private galleryPostsRepository: GalleryPostsRepository,
		@Inject(DI.galleryLikesRepository)
		private galleryLikesRepository: GalleryLikesRepository,
		private userEntityService: UserEntityService,
		private driveFileEntityService: DriveFileEntityService,
		private idService: IdService,
	) {}

	@bindThis
	public async pack(
		src: MiGalleryPost['id'] | MiGalleryPost,
		me?: { id: MiUser['id'] } | null,
		hint?: { packedUser?: Packed<'UserLite'> },
	): Promise<Packed<'GalleryPost'>> {
		const meId = me ? me.id : null;
		const post = await loadEntity(this.galleryPostsRepository, src);
		return awaitAll({
			id: post.id,
			createdAt: isoIdDate(this.idService, post.id),
			updatedAt: post.updatedAt.toISOString(),
			userId: post.userId,
			user: hint?.packedUser ?? this.userEntityService.pack(post.user ?? post.userId, me),
			title: post.title,
			description: post.description,
			fileIds: post.fileIds,
			files: this.driveFileEntityService.packManyByIds(post.fileIds),
			tags: post.tags.length > 0 ? post.tags : undefined,
			isSensitive: post.isSensitive,
			likedCount: post.likedCount,
			isLiked: meId ? await this.galleryLikesRepository.exists({ where: { postId: post.id, userId: meId } }) : undefined,
		});
	}

	@bindThis
	public async packMany(posts: MiGalleryPost[], me?: { id: MiUser['id'] } | null) {
		const userMap = await packUsersToMap(this.userEntityService, posts.map(p => p.user ?? p.userId), me);
		return Promise.all(posts.map(p => this.pack(p, me, { packedUser: userMap.get(p.userId) })));
	}
}

@Injectable()
export class GalleryLikeEntityService {
	constructor(
		@Inject(DI.galleryLikesRepository)
		private galleryLikesRepository: GalleryLikesRepository,
		private galleryPostEntityService: GalleryPostEntityService,
	) {}

	@bindThis
	public async pack(src: MiGalleryLike['id'] | MiGalleryLike, me?: { id: MiUser['id'] } | null) {
		const like = await loadEntity(this.galleryLikesRepository, src);
		return { id: like.id, post: await this.galleryPostEntityService.pack(like.post ?? like.postId, me) };
	}

	@bindThis
	public packMany(likes: (MiGalleryLike['id'] | MiGalleryLike)[], me?: { id: MiUser['id'] } | null) {
		return Promise.all(likes.map(x => this.pack(x, me)));
	}
}

@Injectable()
export class PageEntityService {
	constructor(
		@Inject(DI.pagesRepository)
		private pagesRepository: PagesRepository,
		@Inject(DI.pageLikesRepository)
		private pageLikesRepository: PageLikesRepository,
		@Inject(DI.driveFilesRepository)
		private driveFilesRepository: DriveFilesRepository,
		private userEntityService: UserEntityService,
		private driveFileEntityService: DriveFileEntityService,
		private idService: IdService,
	) {}

	@bindThis
	public async pack(
		src: MiPage['id'] | MiPage,
		me?: { id: MiUser['id'] } | null,
		hint?: { packedUser?: Packed<'UserLite'> },
	): Promise<Packed<'Page'>> {
		const meId = me ? me.id : null;
		const page = await loadEntity(this.pagesRepository, src);
		// 上限導入前に保存されたものがあるため、ここでも制限する
		const attachedFileIds = new Set<MiDriveFile['id']>();
		let visitedBlocks = 0;
		let truncated = false;
		const legacyInputs: Record<string, unknown>[] = [];
		const walk = (xs: unknown, depth: number) => {
			if (!Array.isArray(xs) || xs.length === 0) return;
			if (depth > MAX_PAGE_BLOCK_DEPTH) {
				truncated = true;
				return;
			}
			for (const x of xs) {
				if (visitedBlocks >= MAX_PAGE_BLOCKS) {
					truncated = true;
					return;
				}
				visitedBlocks++;
				if (x == null || typeof x !== 'object') continue;
				const rec = x as Record<string, unknown>;
				if (rec.type === 'image' && typeof rec.fileId === 'string') {
					attachedFileIds.add(rec.fileId);
				}
				if (rec.type === 'input' && (rec.inputType === 'text' || rec.inputType === 'number')) {
					legacyInputs.push(rec);
				}
				walk(rec.children, depth + 1);
			}
		};
		walk(page.content, 1);

		// 後方互換性のため。途中で打ち切った場合は、応答と保存されている本文を揃えるため変換しない
		if (legacyInputs.length > 0 && !truncated) {
			for (const x of legacyInputs) {
				if (x.inputType === 'text') x.type = 'textInput';
				if (x.inputType === 'number') {
					x.type = 'numberInput';
					if (x.default) x.default = parseInt(String(x.default), 10);
				}
			}
			void this.pagesRepository.update(page.id, { content: page.content });
		}

		const attachedFiles = attachedFileIds.size > 0
			? this.driveFilesRepository.findBy({
				id: In([...attachedFileIds]),
				userId: page.userId,
			}).then(files => {
				const order = new Map([...attachedFileIds].map((id, i) => [id, i]));
				return files.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
			})
			: Promise.resolve([]);

		return awaitAll({
			id: page.id,
			createdAt: isoIdDate(this.idService, page.id),
			updatedAt: page.updatedAt.toISOString(),
			userId: page.userId,
			user: hint?.packedUser ?? this.userEntityService.pack(page.user ?? page.userId, me),
			content: page.content,
			variables: page.variables,
			title: page.title,
			name: page.name,
			summary: page.summary,
			hideTitleWhenPinned: page.hideTitleWhenPinned,
			alignCenter: page.alignCenter,
			font: page.font,
			script: page.script,
			eyeCatchingImageId: page.eyeCatchingImageId,
			eyeCatchingImage: page.eyeCatchingImageId ? await this.driveFileEntityService.pack(page.eyeCatchingImageId) : null,
			attachedFiles: this.driveFileEntityService.packMany(await attachedFiles),
			likedCount: page.likedCount,
			isLiked: meId ? await this.pageLikesRepository.exists({ where: { pageId: page.id, userId: meId } }) : undefined,
		});
	}

	@bindThis
	public async packMany(pages: MiPage[], me?: { id: MiUser['id'] } | null) {
		const userMap = await packUsersToMap(this.userEntityService, pages.map(p => p.user ?? p.userId), me);
		return Promise.all(pages.map(page => this.pack(page, me, { packedUser: userMap.get(page.userId) })));
	}
}

@Injectable()
export class PageLikeEntityService {
	constructor(
		@Inject(DI.pageLikesRepository)
		private pageLikesRepository: PageLikesRepository,
		private pageEntityService: PageEntityService,
	) {}

	@bindThis
	public async pack(src: MiPageLike['id'] | MiPageLike, me?: { id: MiUser['id'] } | null) {
		const like = await loadEntity(this.pageLikesRepository, src);
		return { id: like.id, page: await this.pageEntityService.pack(like.page ?? like.pageId, me) };
	}

	@bindThis
	public packMany(likes: (MiPageLike['id'] | MiPageLike)[], me: { id: MiUser['id'] }) {
		return Promise.all(likes.map(x => this.pack(x, me)));
	}
}

function assertBw(bw: string): bw is Packed<'ReversiGameDetailed'>['bw'] {
	return bw === 'random' || bw === '1' || bw === '2';
}

@Injectable()
export class ReversiGameEntityService {
	constructor(
		@Inject(DI.reversiGamesRepository)
		private reversiGamesRepository: ReversiGamesRepository,
		private userEntityService: UserEntityService,
		private idService: IdService,
	) {}

	private async packBase(
		src: MiReversiGame['id'] | MiReversiGame,
		hint?: { packedUser1?: Packed<'UserLite'>; packedUser2?: Packed<'UserLite'> },
	) {
		const game = await loadEntity(this.reversiGamesRepository, src);
		const [user1, user2] = await Promise.all([
			hint?.packedUser1 ?? this.userEntityService.pack(game.user1 ?? game.user1Id),
			hint?.packedUser2 ?? this.userEntityService.pack(game.user2 ?? game.user2Id),
		]);
		return {
			game,
			base: {
				id: game.id,
				createdAt: isoIdDate(this.idService, game.id),
				startedAt: game.startedAt && game.startedAt.toISOString(),
				endedAt: game.endedAt && game.endedAt.toISOString(),
				isStarted: game.isStarted,
				isEnded: game.isEnded,
				user1Id: game.user1Id,
				user2Id: game.user2Id,
				user1,
				user2,
				winnerId: game.winnerId,
				winner: game.winnerId ? [user1, user2].find(u => u.id === game.winnerId)! : null,
				surrenderedUserId: game.surrenderedUserId,
				timeoutUserId: game.timeoutUserId,
				black: game.black,
				bw: assertBw(game.bw) ? game.bw : ('random' as const),
				isLlotheo: game.isLlotheo,
				canPutEverywhere: game.canPutEverywhere,
				loopedBoard: game.loopedBoard,
				timeLimitForEachTurn: game.timeLimitForEachTurn,
				noIrregularRules: game.noIrregularRules,
			},
		};
	}

	@bindThis
	public async packDetail(
		src: MiReversiGame['id'] | MiReversiGame,
		hint?: { packedUser1?: Packed<'UserLite'>; packedUser2?: Packed<'UserLite'> },
	): Promise<Packed<'ReversiGameDetailed'>> {
		const { game, base } = await this.packBase(src, hint);
		return { ...base, form1: game.form1, form2: game.form2, user1Ready: game.user1Ready, user2Ready: game.user2Ready, logs: game.logs, map: game.map };
	}

	@bindThis
	public async packLite(
		src: MiReversiGame['id'] | MiReversiGame,
		hint?: { packedUser1?: Packed<'UserLite'>; packedUser2?: Packed<'UserLite'> },
	): Promise<Packed<'ReversiGameLite'>> {
		return (await this.packBase(src, hint)).base;
	}

	private async packManyBy<T>(
		games: MiReversiGame[],
		packer: (game: MiReversiGame, hint: { packedUser1?: Packed<'UserLite'>; packedUser2?: Packed<'UserLite'> }) => Promise<T>,
	): Promise<T[]> {
		const userMap = await packUsersToMap(this.userEntityService, games.flatMap(g => [g.user1 ?? g.user1Id, g.user2 ?? g.user2Id]));
		return Promise.all(games.map(g => packer(g, { packedUser1: userMap.get(g.user1Id), packedUser2: userMap.get(g.user2Id) })));
	}

	@bindThis public packDetailMany(games: MiReversiGame[]) { return this.packManyBy(games, this.packDetail); }
	@bindThis public packLiteMany(games: MiReversiGame[]) { return this.packManyBy(games, this.packLite); }
}

export const CREATIVE_CONTENT_ENTITY_SERVICES = [
	FlashEntityService,
	FlashLikeEntityService,
	GalleryPostEntityService,
	GalleryLikeEntityService,
	PageEntityService,
	PageLikeEntityService,
	ReversiGameEntityService,
] as const;
