/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Bull from 'bullmq';
import { QueryFailedError } from 'typeorm';
import { describe, expect, test, vi } from 'vitest';
import { MiUser } from '@/models/User.js';
import { MiUserNotePining } from '@/models/user-models.js';
import { ApPersonService, sanitizeCodePointBound, sanitizeRemoteTags } from './ApPersonService.js';

function createService(noteIds = ['first', 'second']) {
	const user = { id: 'remote-user', uri: 'https://remote.example/users/alice', featured: 'https://remote.example/featured' };
	const manager = {
		findOneOrFail: vi.fn().mockResolvedValue(user),
		delete: vi.fn().mockResolvedValue(undefined),
		insert: vi.fn().mockResolvedValue(undefined),
	};
	const committed = vi.fn();
	const rolledBack = vi.fn();
	const transaction = vi.fn(async (work: (value: typeof manager) => Promise<void>) => {
		try {
			await work(manager);
			committed();
		} catch (error) {
			rolledBack(error);
			throw error;
		}
	});
	const resolver = {
		resolveCollection: vi.fn().mockResolvedValue({
			type: 'OrderedCollection',
			orderedItems: noteIds.map(id => ({ type: 'Note', id: `https://remote.example/notes/${id}` })),
		}),
		resolve: vi.fn(async (object: unknown) => object),
	};
	const service = Object.create(ApPersonService.prototype) as ApPersonService;
	Object.assign(service, {
		usersRepository: { findOneByOrFail: vi.fn().mockResolvedValue(user) },
		userEntityService: { isRemoteUser: () => true },
		utilityService: { punyHost: (uri: string) => new URL(uri).hostname },
		logger: { info: vi.fn(), warn: vi.fn() },
		apResolverService: { createResolver: vi.fn().mockResolvedValue(resolver) },
		apNoteService: { resolveNote: vi.fn(async (note: { id: string }) => ({ id: note.id.split('/').at(-1)! })) },
		idService: { gen: vi.fn((time: number) => String(time)) },
		db: { transaction },
	});
	return { service, manager, user, committed, rolledBack };
}

describe('remote featured notes', () => {
	test('preserves order and stores each resolved note only once', async () => {
		const { service, manager } = createService(['first', 'first', 'second']);
		let time = 10_000;
		vi.spyOn(Date, 'now').mockImplementation(() => time += 2000);
		await service.updateFeatured('remote-user');

		expect(manager.insert.mock.calls.map(call => call[1].noteId)).toEqual(['first', 'second']);
		expect(Number(manager.insert.mock.calls[1][1].id)).toBeLessThan(Number(manager.insert.mock.calls[0][1].id));
		expect(manager.insert).toHaveBeenCalledWith(MiUserNotePining, expect.objectContaining({ userId: 'remote-user' }));
	});

	test('waits for the cross-worker user lock before replacing pins', async () => {
		const { service, manager, user, committed } = createService();
		const locked = Promise.withResolvers<unknown>();
		manager.findOneOrFail.mockReturnValueOnce(locked.promise);
		const pending = service.updateFeatured(user.id);
		await vi.waitFor(() => expect(manager.findOneOrFail).toHaveBeenCalledWith(MiUser, {
			where: { id: user.id, isDeleted: false }, lock: { mode: 'pessimistic_write' },
		}));
		expect(manager.delete).not.toHaveBeenCalled();
		expect(committed).not.toHaveBeenCalled();
		locked.resolve(user);
		await pending;
	});

	test('does not commit or start the next insertion while an insertion is pending', async () => {
		const { service, manager, committed } = createService();
		const inserted = Promise.withResolvers<void>();
		manager.insert.mockReturnValueOnce(inserted.promise);
		const pending = service.updateFeatured('remote-user');
		await vi.waitFor(() => expect(manager.insert).toHaveBeenCalledTimes(1));
		expect(committed).not.toHaveBeenCalled();
		inserted.resolve();
		await pending;
		expect(manager.insert).toHaveBeenCalledTimes(2);
		expect(committed).toHaveBeenCalledOnce();
	});

	test('propagates an insertion failure through the transaction and stops subsequent writes', async () => {
		const { service, manager, committed, rolledBack } = createService();
		const error = new Error('insert failed');
		manager.insert.mockRejectedValueOnce(error);

		await expect(service.updateFeatured('remote-user')).rejects.toBe(error);
		expect(manager.insert).toHaveBeenCalledTimes(1);
		expect(committed).not.toHaveBeenCalled();
		expect(rolledBack).toHaveBeenCalledWith(error);
	});
});

describe('remote actor field length bounds', () => {
	test('caps ZWJ emoji names and locations to PostgreSQL code-point limits', () => {
		// Each family emoji is 1 grapheme cluster but 7 Unicode code points
		const zwjHeavyName = '👨‍👩‍👧‍👦'.repeat(40);
		const bounded = sanitizeCodePointBound(zwjHeavyName, 128);
		expect(bounded).not.toBeNull();
		expect([...bounded!].length).toBeLessThanOrEqual(128);

		const longLocation = 'A'.repeat(200);
		expect([...sanitizeCodePointBound(longLocation, 128)!].length).toBe(128);
		expect(sanitizeCodePointBound({ street: 'obj' }, 128)).toBeNull();
	});

	test('bounds remote actor hashtags to 128 code points', () => {
		const tags = sanitizeRemoteTags([
			{ type: 'Hashtag', name: `#${'x'.repeat(200)}` },
			{ type: 'Hashtag', name: '#ok' },
		]);
		expect(tags).toHaveLength(2);
		expect([...tags[0]].length).toBe(128);
		expect(tags[1]).toBe('ok');
	});

	test('throws Bull.UnrecoverableError when createPerson hits a non-URI unique key collision', async () => {
		const svc = Object.create(ApPersonService.prototype) as ApPersonService;
		const dupErr = new QueryFailedError('INSERT INTO "user"', [], Object.assign(new Error('duplicate key'), { code: '23505' }));
		Object.assign(svc, {
			config: { host: 'local.example' },
			utilityService: {
				punyHost: () => 'remote.example',
				toPuny: () => 'local.example',
			},
			apResolverService: {
				createResolver: vi.fn().mockResolvedValue({
					resolve: vi.fn().mockResolvedValue({
						id: 'https://remote.example/users/new-uri',
						type: 'Person',
						preferredUsername: 'alice',
						inbox: 'https://remote.example/users/alice/inbox',
					}),
				}),
			},
			apNoteService: { extractEmojis: vi.fn().mockResolvedValue([]) },
			db: {
				transaction: vi.fn().mockRejectedValue(dupErr),
			},
			usersRepository: {
				findOneBy: vi.fn().mockResolvedValue(null),
			},
			logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
		});
		Object.defineProperty(svc, 'validateActor', { value: (obj: unknown) => obj });
		Object.defineProperty(svc, 'analyzeAttachments', { value: () => [] });
		Object.defineProperty(svc, 'resolveCollectionVisibilities', { value: vi.fn().mockResolvedValue(['public', 'public']) });
		Object.defineProperty(svc, 'limitEmojiTags', { value: () => [] });

		await expect(svc.createPerson('https://remote.example/users/new-uri')).rejects.toBeInstanceOf(Bull.UnrecoverableError);
	});

	function createPersonMediaFixture(opts: {
		resolveImage: ReturnType<typeof vi.fn>;
		canUpdateBioMedia: boolean;
		icon?: unknown;
		image?: unknown;
	}) {
		const savedUser = {
			id: 'created-user',
			uri: 'https://remote.example/users/alice',
			host: 'remote.example',
			username: 'alice',
		};
		const em = {
			save: vi.fn().mockImplementation(async (entity: unknown) => {
				if (entity instanceof MiUser) return { ...savedUser };
				return entity;
			}),
		};
		const usersRepository = {
			update: vi.fn().mockResolvedValue({ affected: 1 }),
			findOneBy: vi.fn().mockResolvedValue(null),
		};
		const cacheService = {
			uriPersonCache: { set: vi.fn() },
		};
		const updateFeatured = vi.fn().mockResolvedValue(undefined);
		const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
		const svc = Object.create(ApPersonService.prototype) as ApPersonService;
		Object.assign(svc, {
			config: { host: 'local.example' },
			meta: { enableStatsForFederatedInstances: false, enableChartsForFederatedInstances: false },
			utilityService: {
				punyHost: () => 'remote.example',
				toPuny: () => 'local.example',
			},
			apResolverService: {
				createResolver: vi.fn().mockResolvedValue({
					resolve: vi.fn().mockResolvedValue({
						id: savedUser.uri,
						type: 'Person',
						preferredUsername: 'alice',
						inbox: 'https://remote.example/users/alice/inbox',
						icon: opts.icon,
						image: opts.image,
					}),
				}),
			},
			apNoteService: { extractEmojis: vi.fn().mockResolvedValue([]) },
			apImageService: { resolveImage: opts.resolveImage },
			roleService: {
				getUserPolicies: vi.fn().mockResolvedValue({ canUpdateBioMedia: opts.canUpdateBioMedia }),
			},
			driveFileEntityService: {
				getPublicUrl: vi.fn((file: { url: string }) => file.url),
			},
			idService: { gen: vi.fn().mockReturnValue('created-user') },
			usersChart: { update: vi.fn() },
			hashtagService: { updateUsertags: vi.fn() },
			cacheService,
			usersRepository,
			db: {
				transaction: vi.fn(async (work: (m: typeof em) => Promise<void>) => work(em)),
			},
			logger,
		});
		Object.defineProperty(svc, 'validateActor', { value: (obj: unknown) => obj });
		Object.defineProperty(svc, 'analyzeAttachments', { value: () => [] });
		Object.defineProperty(svc, 'resolveCollectionVisibilities', { value: vi.fn().mockResolvedValue(['public', 'public']) });
		Object.defineProperty(svc, 'limitEmojiTags', { value: () => [] });
		Object.defineProperty(svc, 'updateFeatured', { value: updateFeatured });
		return { svc, savedUser, usersRepository, cacheService, updateFeatured, logger };
	}

	test('skips usersRepository.update when both avatar and banner fail to resolve while keeping cache and featured updates', async () => {
		const { svc, savedUser, usersRepository, cacheService, updateFeatured, logger } = createPersonMediaFixture({
			resolveImage: vi.fn().mockRejectedValue(new Error('media fetch failed')),
			canUpdateBioMedia: true,
			icon: { type: 'Image', url: 'https://remote.example/avatar.png' },
			image: { type: 'Image', url: 'https://remote.example/banner.png' },
		});

		const created = await svc.createPerson(savedUser.uri);

		expect(created).toEqual(savedUser);
		expect(usersRepository.update).not.toHaveBeenCalled();
		expect(logger.error).not.toHaveBeenCalled();
		expect(cacheService.uriPersonCache.set).toHaveBeenCalledTimes(2);
		expect(cacheService.uriPersonCache.set).toHaveBeenLastCalledWith(savedUser.uri, savedUser);
		expect(updateFeatured).toHaveBeenCalledWith(savedUser.id, expect.anything());
	});

	test('skips usersRepository.update when bio media policy disallows updating avatar/banner', async () => {
		const { svc, savedUser, usersRepository, cacheService, updateFeatured } = createPersonMediaFixture({
			resolveImage: vi.fn().mockResolvedValue({ id: 'file-1', url: 'https://remote.example/avatar.png', blurhash: 'bh' }),
			canUpdateBioMedia: false,
			icon: { type: 'Image', url: 'https://remote.example/avatar.png' },
		});

		await svc.createPerson(savedUser.uri);

		expect(usersRepository.update).not.toHaveBeenCalled();
		expect(cacheService.uriPersonCache.set).toHaveBeenCalledTimes(2);
		expect(updateFeatured).toHaveBeenCalledWith(savedUser.id, expect.anything());
	});

	test('updates user and cache with resolved avatar fields when policy allows bio media', async () => {
		const { svc, savedUser, usersRepository, cacheService, updateFeatured } = createPersonMediaFixture({
			resolveImage: vi.fn().mockResolvedValue({ id: 'file-1', url: 'https://remote.example/avatar.png', blurhash: 'bh' }),
			canUpdateBioMedia: true,
			icon: { type: 'Image', url: 'https://remote.example/avatar.png' },
		});

		const created = await svc.createPerson(savedUser.uri);

		const expectedUpdates = {
			avatarId: 'file-1',
			avatarUrl: 'https://remote.example/avatar.png',
			avatarBlurhash: 'bh',
			bannerId: null,
			bannerUrl: null,
			bannerBlurhash: null,
		};
		expect(usersRepository.update).toHaveBeenCalledExactlyOnceWith(savedUser.id, expectedUpdates);
		expect(created).toEqual({ ...savedUser, ...expectedUpdates });
		expect(cacheService.uriPersonCache.set).toHaveBeenLastCalledWith(savedUser.uri, { ...savedUser, ...expectedUpdates });
		expect(updateFeatured).toHaveBeenCalledWith(savedUser.id, expect.anything());
	});
});
