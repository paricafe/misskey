/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import type * as Misskey from 'misskey-js';
import { preferState } from '../setup.unit.js';
import MkDriveFileThumbnail from '@/components/MkDriveFileThumbnail.vue';
import MkNoteMediaGrid from '@/components/MkNoteMediaGrid.vue';
import MkUserCardMini from '@/components/MkUserCardMini.vue';
import PublicListPage from '@/pages/list.vue';
import { misskeyApiGet } from '@/utility/misskey-api.js';

function makeDriveFile(id: string): Misskey.entities.DriveFile {
	return {
		id,
		createdAt: '2026-12-01T00:00:00.000Z',
		name: `${id}.jpg`,
		type: 'image/jpeg',
		md5: '00000000000000000000000000000000',
		size: 12345,
		isSensitive: false,
		blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
		properties: { width: 800, height: 600 },
		url: `https://media.example.com/orig/${id}.jpg`,
		thumbnailUrl: `https://media.example.com/thumb/${id}.jpg`,
		comment: null,
		folderId: null,
		folder: null,
		userId: null,
		user: null,
	} as Misskey.entities.DriveFile;
}

function makeUserDetailed(id: string): Misskey.entities.UserDetailed {
	return {
		id,
		name: `User ${id}`,
		username: `user_${id}`,
		host: null,
		avatarUrl: 'https://media.example.com/a.png',
		avatarBlurhash: null,
		avatarDecorations: [],
		isBot: false,
		isCat: false,
		emojis: {},
		onlineStatus: 'online',
		badgeRoles: [],
		createdAt: '2026-01-01T00:00:00.000Z',
		pinnedNotes: [],
		fields: [],
		roles: [],
		verifiedLinks: [],
		notesCount: 1,
		followingCount: 0,
		followersCount: 0,
	} as unknown as Misskey.entities.UserDetailed;
}

describe('media data-saver thumbnails and public list chart requests', () => {
	const origHighQuality = preferState.enableHighQualityImagePlaceholders;
	const origDataSaver = { ...((preferState.dataSaver as Record<string, boolean> | undefined) ?? {}) };

	beforeEach(() => {
		vi.restoreAllMocks();
	});

	afterEach(() => {
		preferState.enableHighQualityImagePlaceholders = origHighQuality;
		preferState.dataSaver = { ...origDataSaver };
		cleanup();
		vi.restoreAllMocks();
	});

	test.each([true, false])('MkDriveFileThumbnail does not set img src while forceBlurhash=true (highQuality=%s)', async (highQuality) => {
		preferState.enableHighQualityImagePlaceholders = highQuality;
		const file = makeDriveFile('saver-1');

		const view = render(MkDriveFileThumbnail, {
			props: {
				file,
				fit: 'cover',
				forceBlurhash: true,
			},
			global: {
				directives: {
					panel: {},
				},
				stubs: {
					MkBlurhash: { template: '<canvas data-testid="blurhash-canvas" />' },
				},
			},
		});

		const imgsWhileSaved = Array.from(view.container.querySelectorAll('img'));
		for (const imgEl of imgsWhileSaved) {
			expect(imgEl.getAttribute('src')).toBeNull();
		}

		await view.rerender({
			file,
			fit: 'cover',
			forceBlurhash: false,
		});
		await nextTick();

		const revealedImg = view.container.querySelector('img');
		expect(revealedImg).not.toBeNull();
		expect(revealedImg?.getAttribute('src')).toBe(file.thumbnailUrl);
	});

	test('misskeyApiGet shares in-flight GET across callers and only aborts fetch when last subscriber aborts', async () => {
		let capturedSignal: AbortSignal | undefined;
		let resolveFetch!: (res: Response) => void;
		const fetchSpy = vi.spyOn(window, 'fetch').mockImplementation((_input, init) => {
			capturedSignal = init?.signal ?? undefined;
			return new Promise<Response>((resolve, reject) => {
				resolveFetch = resolve;
				capturedSignal?.addEventListener('abort', () => {
					reject(capturedSignal?.reason ?? new DOMException('Aborted', 'AbortError'));
				}, { once: true });
			});
		});

		const c1 = new AbortController();
		const c2 = new AbortController();
		const p1 = misskeyApiGet('charts/user/notes', { userId: 'u-shared', limit: 17, span: 'day' }, { signal: c1.signal });
		const p2 = misskeyApiGet('charts/user/notes', { userId: 'u-shared', limit: 17, span: 'day' }, { signal: c2.signal });

		expect(fetchSpy).toHaveBeenCalledTimes(1);
		c1.abort();
		await expect(p1).rejects.toThrow();
		expect(capturedSignal?.aborted).toBe(false);

		resolveFetch(new Response(JSON.stringify({ inc: [0, 1, 2], dec: [], total: [], diffs: { normal: [], reply: [], renote: [], withFile: [] } }), {
			status: 200,
			headers: { 'Content-Type': 'application/json' },
		}));
		await expect(p2).resolves.toMatchObject({ inc: [0, 1, 2] });

		const c3 = new AbortController();
		const p3 = misskeyApiGet('charts/user/notes', { userId: 'u-abort-all', limit: 17, span: 'day' }, { signal: c3.signal });
		expect(fetchSpy).toHaveBeenCalledTimes(2);
		c3.abort();
		await expect(p3).rejects.toThrow();
		expect(capturedSignal?.aborted).toBe(true);
	});

	test('MkUserCardMini aborts in-flight chart request on unmount and public list page disables member charts for 50 members', async () => {
		const fetchUrls: string[] = [];
		const fetchSignals: AbortSignal[] = [];

		vi.spyOn(window, 'fetch').mockImplementation((input, init) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
			fetchUrls.push(url);
			if (init?.signal) fetchSignals.push(init.signal);

			if (url.includes('/charts/user/notes')) {
				return new Promise<Response>((_resolve, reject) => {
					init?.signal?.addEventListener('abort', () => {
						reject(new DOMException('Aborted', 'AbortError'));
					}, { once: true });
				});
			}
			if (url.endsWith('/users/lists/show')) {
				const userIds = Array.from({ length: 50 }, (_, idx) => `member-${idx + 1}`);
				return Promise.resolve(new Response(JSON.stringify({
					id: 'list-50',
					createdAt: '2026-12-01T00:00:00.000Z',
					name: 'Fifty Members',
					userIds,
					isPublic: true,
					isLiked: false,
					likedCount: 0,
				}), {
					status: 200,
					headers: { 'Content-Type': 'application/json' },
				}));
			}
			if (url.endsWith('/users/show')) {
				const body = JSON.parse(String(init?.body ?? '{}')) as { userIds?: string[] };
				const users = (body.userIds ?? []).map(id => makeUserDetailed(id));
				return Promise.resolve(new Response(JSON.stringify(users), {
					status: 200,
					headers: { 'Content-Type': 'application/json' },
				}));
			}
			return Promise.resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
		});

		const card = render(MkUserCardMini, {
			props: {
				user: makeUserDetailed('u-chart'),
			},
			global: {
				directives: { 'adaptive-bg': {} },
				stubs: {
					MkAvatar: true,
					MkUserName: true,
					MkMiniChart: true,
				},
			},
		});
		expect(fetchUrls.filter(u => u.includes('/charts/user/notes'))).toHaveLength(1);
		expect(fetchSignals[0]?.aborted).toBe(false);
		card.unmount();
		expect(fetchSignals[0]?.aborted).toBe(true);

		fetchUrls.length = 0;
		const listView = render(PublicListPage, {
			props: { listId: 'list-50' },
			global: {
				directives: {
					tooltip: {},
					'adaptive-bg': {},
				},
				stubs: {
					PageWithHeader: { template: '<div><slot /></div>' },
					MkA: { template: '<a><slot /></a>' },
					MkAvatar: true,
					MkUserName: { props: ['user'], template: '<span>{{ user.name }}</span>' },
					MkButton: { template: '<button><slot /></button>' },
					MkResult: true,
				},
			},
		});

		await vi.waitFor(() => {
			expect(listView.container.textContent).toContain('User member-50');
		});

		expect(fetchUrls.filter(u => u.includes('/charts/user/notes'))).toHaveLength(0);
		expect(fetchUrls).toHaveLength(2);
	});

	test('MkNoteMediaGrid hides non-sensitive video thumbnails under dataSaver.media until clicked', async () => {
		preferState.enableHighQualityImagePlaceholders = true;
		preferState.dataSaver = { ...((preferState.dataSaver as Record<string, boolean> | undefined) ?? {}), media: true };

		const videoFile: Misskey.entities.DriveFile = {
			...makeDriveFile('vid-1'),
			name: 'clip.mp4',
			type: 'video/mp4',
			isSensitive: false,
		};
		const note = {
			id: 'note-vid-1',
			files: [videoFile],
		} as unknown as Misskey.entities.Note;

		const grid = render(MkNoteMediaGrid, {
			props: { note },
			global: {
				directives: { panel: {} },
				stubs: {
					MkA: { template: '<a><slot /></a>' },
					MkBlurhash: { template: '<canvas data-testid="blurhash-canvas" />' },
				},
			},
		});

		for (const imgEl of Array.from(grid.container.querySelectorAll('img'))) {
			expect(imgEl.getAttribute('src')).toBeNull();
		}

		(grid.container.firstElementChild as HTMLElement).click();
		await vi.waitFor(() => {
			expect(grid.container.querySelector('img')?.getAttribute('src')).toBe(videoFile.thumbnailUrl);
		});
	});
});
