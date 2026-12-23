/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
	PakkiHostProvider,
	PakkiMfmProvider,
	PakkiOverlayHost,
	clearPakkiOverlaysForTest,
	resetPakkiApiRuntime,
	resetPakkiZIndexesForTest,
	setPakkiApiRuntime,
	setPakkiI18n,
	setPakkiMotionEnabledGetter,
} from '../src/index.js';
import {
	PakkiDrive,
	PakkiDriveFileSelectDialog,
	PakkiDriveFolderSelectDialog,
	PakkiDriveProvider,
	PakkiFileCaptionEditWindow,
	PakkiUploaderDialog,
	PakkiUserSelectDialog,
	chooseDriveFile,
	chooseFileFromPc,
	chooseFileFromUrl,
	editFileCaption,
	getDefaultPakkiDriveLaunchers,
	launchUploader,
	resetPakkiDriveEventsForTest,
	resetPakkiDriveLaunchersForTest,
	selectDriveFolder,
	selectFile,
	selectUser,
	setPakkiDriveRuntime,
	subscribePakkiDriveEvent,
	useOptionalPakkiDriveContext,
	usePakkiDriveContext,
	usePakkiUploader,
} from '../src/drive/index.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { Root } from 'react-dom/client';
import type * as Misskey from 'misskey-js';
import type {
	PakkiApiRuntime,
	PakkiBridge,
	PakkiBridgeActions,
	PakkiChannelConnection,
	PakkiSnapshot,
} from '../src/index.js';
import type {
	PakkiDriveContextValue,
	UsePakkiUploaderResult,
} from '../src/drive/index.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TINY_IMG_DATA = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>';

const roots: Root[] = [];
const containers: HTMLElement[] = [];

function mount(element: React.ReactElement): HTMLDivElement {
	const el = window.document.createElement('div');
	window.document.body.appendChild(el);
	const root = createRoot(el);
	act(() => {
		root.render(element);
	});
	roots.push(root);
	containers.push(el);
	return el;
}

async function flushMicrotasks(rounds = 4): Promise<void> {
	for (let i = 0; i < rounds; i++) {
		await act(async () => {
			await Promise.resolve();
		});
	}
	await act(async () => {
		await new Promise((resolve) => window.setTimeout(resolve, 0));
	});
}

function setInputValue(input: HTMLInputElement, value: string): void {
	const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
	act(() => {
		setter.call(input, value);
		input.dispatchEvent(new window.Event('input', { bubbles: true }));
	});
}

function setTextareaValue(textarea: HTMLTextAreaElement, value: string): void {
	const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')!.set!;
	act(() => {
		setter.call(textarea, value);
		textarea.dispatchEvent(new window.Event('input', { bubbles: true }));
	});
}

function makeDriveFolder(overrides: Partial<Misskey.entities.DriveFolder> = {}): Misskey.entities.DriveFolder {
	return {
		id: 'folder-1',
		createdAt: '2026-01-01T00:00:00.000Z',
		name: 'Photos',
		parentId: null,
		parent: null,
		foldersCount: 0,
		filesCount: 0,
		...overrides,
	};
}

function makeDriveFile(overrides: Partial<Misskey.entities.DriveFile> = {}): Misskey.entities.DriveFile {
	return {
		id: 'file-1',
		createdAt: '2026-01-15T00:00:00.000Z',
		name: 'sample.png',
		type: 'image/png',
		md5: '0000',
		size: 1024,
		isSensitive: false,
		blurhash: null,
		properties: { width: 100, height: 100 },
		url: 'https://example.test/files/sample.png',
		thumbnailUrl: TINY_IMG_DATA,
		comment: null,
		folderId: null,
		folder: null,
		userId: 'u1',
		user: null,
		...overrides,
	};
}

function makeUser(overrides: Partial<Misskey.entities.UserDetailed> = {}): Misskey.entities.UserDetailed {
	return {
		id: 'u2',
		name: 'Bob',
		username: 'bob',
		host: null,
		avatarUrl: TINY_IMG_DATA,
		avatarBlurhash: null,
		avatarDecorations: [],
		isBot: false,
		isCat: false,
		emojis: {},
		onlineStatus: 'online',
		badgeRoles: [],
		url: null,
		uri: null,
		movedTo: null,
		alsoKnownAs: null,
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: null,
		lastFetchedAt: null,
		bannerUrl: null,
		bannerBlurhash: null,
		isLocked: false,
		isSilenced: false,
		isSuspended: false,
		description: null,
		location: null,
		birthday: null,
		lang: null,
		fields: [],
		verifiedLinks: [],
		followersCount: 0,
		followingCount: 0,
		notesCount: 0,
		pinnedNoteIds: [],
		pinnedNotes: [],
		pinnedPageId: null,
		pinnedPage: null,
		publicReactions: false,
		followingVisibility: 'public',
		followersVisibility: 'public',
		roles: [],
		...overrides,
	} as Misskey.entities.UserDetailed;
}

function makeBridge(): PakkiBridge {
	const snapshot: PakkiSnapshot = {
		fullPath: '/my/drive',
		isTimelineRoute: false,
		pageNeedWideArea: false,
		darkMode: false,
		animation: false,
		viewport: 'desktop',
		uiMode: 'pakki',
		user: null,
		instanceName: 'Misskey',
		instanceIconUrl: '/icon.png',
		maxNoteTextLength: 3000,
		timelineSrc: 'home',
		timelineTabs: [],
		pinnedListIds: [],
		pinnedAntennaIds: [],
		timelineFilter: { withRenotes: true, withReplies: true, withSensitive: true, onlyFiles: false },
		canFilterReplies: false,
		defaultVisibility: 'public',
		defaultLocalOnly: false,
		navPrimary: [],
		navSecondary: [],
		navMobileDrawer: [],
		hasSecondaryUnread: false,
		themePreviewMode: false,
		allowSignup: true,
		pakkiFont: 'serif',
		pakkiContrast: 'medium',
	};
	return {
		subscribe: () => () => {},
		getSnapshot: () => snapshot,
		actions: {
			navigate: vi.fn(),
			goBack: vi.fn(),
			openCompose: vi.fn(async () => {}),
		} as unknown as PakkiBridgeActions,
		dispose: () => {},
	};
}

type MockChannelController = {
	connection: PakkiChannelConnection;
	emit: (event: string, payload: unknown) => void;
};

function makeMockChannel(): MockChannelController {
	const listeners = new Map<string, Set<(payload: unknown) => void>>();
	const connection: PakkiChannelConnection = {
		on: (event, cb) => {
			let set = listeners.get(event);
			if (!set) {
				set = new Set();
				listeners.set(event, set);
			}
			set.add(cb);
		},
		off: (event, cb) => {
			listeners.get(event)?.delete(cb);
		},
		send: vi.fn(),
		dispose: vi.fn(() => {
			listeners.clear();
		}),
	};
	return {
		connection,
		emit: (event, payload) => {
			for (const cb of [...(listeners.get(event) ?? [])]) {
				cb(payload);
			}
		},
	};
}

function makeApiRuntime(
	requestHandler: (endpoint: string, params?: Record<string, unknown>) => Promise<unknown> | unknown,
	extra: Partial<PakkiApiRuntime> = {},
): PakkiApiRuntime {
	return {
		request: vi.fn(async (endpoint, params) => await requestHandler(endpoint, params)) as PakkiApiRuntime['request'],
		requestGet: vi.fn(async () => null) as PakkiApiRuntime['requestGet'],
		connectChannel: vi.fn(() => makeMockChannel().connection),
		subscribeNote: vi.fn(() => () => {}),
		...extra,
	};
}

function makeDataTransfer(initial: Record<string, string> = {}, files: File[] = []): DataTransfer {
	const store = new Map<string, string>(Object.entries(initial));
	return {
		dropEffect: 'none',
		effectAllowed: 'all',
		files: files as unknown as FileList,
		items: files.map((f) => ({ kind: 'file', type: f.type })) as unknown as DataTransferItemList,
		get types() {
			const keys = Array.from(store.keys());
			if (files.length > 0 && !keys.includes('Files')) {
				keys.push('Files');
			}
			return keys;
		},
		setData: (type: string, data: string) => {
			store.set(type.toLowerCase(), data);
		},
		getData: (type: string) => store.get(type.toLowerCase()) ?? '',
		clearData: () => store.clear(),
	} as unknown as DataTransfer;
}

function findButtonByText(root: ParentNode, text: string): HTMLButtonElement | undefined {
	return Array.from(root.querySelectorAll('button')).find((b) => b.textContent?.includes(text));
}

describe('Pakki Batch 2.2 Drive, Uploader, Caption & User Select', () => {
	let clipboardWriteMock: ReturnType<typeof vi.fn>;

	beforeEach(() => {
		window.localStorage.clear();
		setPakkiI18n(createTestPakkiI18n());
		setPakkiMotionEnabledGetter(() => false);
		resetPakkiDriveLaunchersForTest();
		clipboardWriteMock = vi.fn(async () => {});
		Object.defineProperty(window.navigator, 'clipboard', {
			value: { writeText: clipboardWriteMock },
			configurable: true,
		});
		if (typeof window.URL.createObjectURL !== 'function') {
			Object.defineProperty(window.URL, 'createObjectURL', {
				value: vi.fn(() => 'blob:pakki-mock-url'),
				configurable: true,
			});
		}
		if (typeof window.URL.revokeObjectURL !== 'function') {
			Object.defineProperty(window.URL, 'revokeObjectURL', {
				value: vi.fn(),
				configurable: true,
			});
		}
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.useRealTimers();
		for (const root of roots.splice(0)) {
			act(() => {
				root.unmount();
			});
		}
		clearPakkiOverlaysForTest();
		resetPakkiZIndexesForTest();
		resetPakkiApiRuntime();
		resetPakkiDriveEventsForTest();
		resetPakkiDriveLaunchersForTest();
		for (const container of containers.splice(0)) {
			container.remove();
		}
		window.document.body.innerHTML = '';
		window.document.body.removeAttribute('inert');
		setPakkiMotionEnabledGetter(null);
	});

	it('provides strict and optional PakkiDriveProvider context', () => {
		function Probe({ strict }: { strict: boolean }) {
			const val = strict ? usePakkiDriveContext() : useOptionalPakkiDriveContext();
			return createElement('div', { 'data-testid': 'probe' }, val ? (val.currentUser?.id ?? 'ok') : 'null');
		}

		const outside = mount(createElement(Probe, { strict: false }));
		expect(outside.querySelector('[data-testid="probe"]')?.textContent).toBe('null');

		expect(() => {
			mount(createElement(Probe, { strict: true }));
		}).toThrow('usePakkiDriveContext must be used inside PakkiDriveProvider');

		const inside = mount(
			createElement(PakkiDriveProvider, { value: { currentUser: { id: 'u-drive' } } },
				createElement(Probe, { strict: true }),
			),
		);
		expect(inside.querySelector('[data-testid="probe"]')?.textContent).toBe('u-drive');
	});

	describe('drive moves', () => {
		const parent = makeDriveFolder({ id: 'parent' });
		const current = makeDriveFolder({ id: 'current', parentId: parent.id, parent });
		const source = makeDriveFolder({ id: 'source', parentId: current.id });
		const target = makeDriveFolder({ id: 'target', parentId: current.id });
		const files = ['one', 'two'].map(id => makeDriveFile({ id, folderId: current.id }));

		async function openDrive() {
			const request = vi.fn(async (_endpoint: string, _params?: Record<string, unknown>): Promise<unknown> => undefined);
			setPakkiApiRuntime(makeApiRuntime((endpoint, params) => {
				if (endpoint === 'drive/folders/show') return current;
				if (endpoint === 'drive/folders') return [source, target];
				if (endpoint === 'drive/files') return files;
				return request(endpoint, params);
			}));
			const onFileUpdated = vi.fn();
			const onFolderUpdated = vi.fn();
			const fileEvent = vi.fn();
			const folderEvent = vi.fn();
			subscribePakkiDriveEvent('driveFilesUpdated', fileEvent);
			subscribePakkiDriveEvent('driveFoldersUpdated', folderEvent);
			const el = mount(createElement(PakkiDriveProvider, { value: { onFileUpdated, onFolderUpdated } },
				createElement(PakkiOverlayHost),
				createElement(PakkiDrive, { initialFolder: current, select: 'file', multiple: true }),
			));
			await flushMicrotasks();
			const drop = async (selector: string, items: { files: Misskey.entities.DriveFile[] } | { folder: Misskey.entities.DriveFolder }) => {
				const dataTransfer = makeDataTransfer('files' in items
					? { 'misskey/drivefiles': JSON.stringify(items.files) }
					: { 'misskey/drivefolders': JSON.stringify([items.folder]) });
				const event = Object.assign(new window.Event('drop', { bubbles: true, cancelable: true }), { dataTransfer });
				act(() => { el.querySelector(selector)!.dispatchEvent(event); });
				expect(event.defaultPrevented).toBe(true);
				await flushMicrotasks();
			};
			return { el, drop, request, onFileUpdated, onFolderUpdated, fileEvent, folderEvent };
		}

		const main = '[data-testid="drive-main"]';
		const card = '[data-drive-folder-id="target"]';
		const root = '[data-drive-nav-folder-id="root"]';
		const breadcrumb = '[data-drive-nav-folder-id="parent"]';

		it.each([
			[card, target], [breadcrumb, parent], [root, null], [main, current],
		] as const)('moves a file batch with one request and one event at %s', async (selector, destination) => {
			const { drop, request, fileEvent, onFileUpdated, el } = await openDrive();
			const incoming = selector === main ? files.map(f => ({ ...f, id: 'new-' + f.id, folderId: null })) : files;
			await drop(selector, { files: incoming });
			const folderId = destination?.id ?? null;
			expect(request).toHaveBeenCalledExactlyOnceWith('drive/files/move-bulk', { fileIds: incoming.map(f => f.id), folderId });
			const updated = incoming.map(f => ({ ...f, folderId, folder: destination }));
			expect(fileEvent).toHaveBeenCalledExactlyOnceWith(updated);
			expect(onFileUpdated.mock.calls).toEqual(updated.map(f => [f]));
			expect(el.querySelectorAll('[data-drive-file-id]')).toHaveLength(selector === main ? 4 : 0);
		});

		it.each([
			[card, target], [breadcrumb, parent], [root, null], [main, current],
		] as const)('moves a folder once at %s and reconciles the current directory', async (selector, destination) => {
			const { drop, request, folderEvent, onFolderUpdated, el } = await openDrive();
			const folder = selector === main ? makeDriveFolder({ id: 'outside' }) : source;
			const parentId = destination?.id ?? null;
			const updated = { ...folder, parentId, parent: destination };
			const response = selector === card ? { ...updated, name: 'Server name' } : null;
			request.mockResolvedValueOnce(response);
			await drop(selector, { folder });
			expect(request).toHaveBeenCalledExactlyOnceWith('drive/folders/update', { folderId: folder.id, parentId });
			expect(folderEvent).toHaveBeenCalledExactlyOnceWith([response ?? updated]);
			expect(onFolderUpdated).toHaveBeenCalledExactlyOnceWith(response ?? updated);
			expect(el.querySelectorAll('[data-drive-folder-id]')).toHaveLength(selector === main ? 3 : 1);
		});

		it('ignores self drops and same-directory moves, including stale folder data and mixed file batches', async () => {
			const { drop, request, folderEvent, fileEvent } = await openDrive();
			await drop(card, { folder: target });
			await drop(main, { folder: { ...source, parentId: null } });
			await drop(main, { folder: makeDriveFolder({ id: 'not-yet-loaded', parentId: current.id }) });
			await drop(main, { files });
			expect(request).not.toHaveBeenCalled();
			expect(folderEvent).not.toHaveBeenCalled();
			expect(fileEvent).not.toHaveBeenCalled();
			await drop(main, { files: [...files, makeDriveFile({ id: 'other' })] });
			expect(request).toHaveBeenCalledExactlyOnceWith('drive/files/move-bulk', { fileIds: ['other'], folderId: current.id });
			expect(fileEvent).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ id: 'other' })]);
		});

		it('keeps the source and selection intact on failed moves, including recursive nesting', async () => {
			const { el, drop, request, fileEvent, folderEvent, onFileUpdated, onFolderUpdated } = await openDrive();
			const file = el.querySelector<HTMLElement>('[data-drive-file-id="one"]')!;
			act(() => file.click());
			expect(file.getAttribute('aria-selected')).toBe('true');
			request.mockRejectedValueOnce(new Error('Move failed')).mockRejectedValueOnce({ code: 'RECURSIVE_NESTING' });
			await drop(root, { files });
			expect(window.document.body.textContent).toContain('Move failed');
			expect(file.isConnected).toBe(true);
			expect(file.getAttribute('aria-selected')).toBe('true');
			act(() => window.document.querySelector<HTMLButtonElement>('[data-testid="modal-dialog-ok"]')!.click());
			await flushMicrotasks();
			await drop(card, { folder: parent });
			expect(window.document.body.textContent).toContain('Cannot move folder into its own subfolder.');
			expect(el.querySelectorAll('[data-drive-folder-id]')).toHaveLength(2);
			expect(request).toHaveBeenCalledTimes(2);
			for (const listener of [fileEvent, folderEvent, onFileUpdated, onFolderUpdated]) expect(listener).not.toHaveBeenCalled();
		});
	});

	it('renders folders/files, breadcrumbs, search/filter/sort, multi-select, loadMore, and circular-reference error', async () => {
		const rootFolder = makeDriveFolder({ id: 'fld-root-1', name: 'Illustrations' });
		const childFolder = makeDriveFolder({
			id: 'fld-sub-1',
			name: '2026',
			parentId: 'fld-root-1',
			parent: rootFolder,
		});
		const file1 = makeDriveFile({ id: 'f-1', name: 'avatar.png', isSensitive: false });
		const file2 = makeDriveFile({ id: 'f-2', name: 'clip.mp4', type: 'video/mp4', isSensitive: true });
		const pageOneFiles = Array.from({ length: 15 }, (_, idx) => makeDriveFile({
			id: `f-page1-${String(idx).padStart(2, '0')}`,
			name: `photo-${idx}.png`,
		}));
		const pageTwoFile = makeDriveFile({ id: 'f-page2-01', name: 'older-photo.png' });

		const apiCalls: Array<{ endpoint: string; params?: Record<string, unknown> }> = [];
		const runtime = makeApiRuntime(async (endpoint, params) => {
			apiCalls.push({ endpoint, params });
			if (endpoint === 'drive/folders') {
				if (params?.folderId === 'fld-root-1') return [childFolder];
				if (params?.folderId === 'fld-sub-1') return [];
				return [rootFolder];
			}
			if (endpoint === 'drive/files') {
				if (params?.folderId === 'fld-root-1') return [];
				if (params?.folderId === 'fld-sub-1') return [];
				if (params?.type === 'image/*') return [file1];
				if (params?.untilId) return [pageTwoFile];
				return [...pageOneFiles, file2];
			}
			if (endpoint === 'drive/folders/show') {
				if (params?.folderId === 'fld-root-1') return rootFolder;
				if (params?.folderId === 'fld-sub-1') return childFolder;
				return null;
			}
			if (endpoint === 'drive/files/find') {
				return [file1];
			}
			if (endpoint === 'drive/folders/find') {
				return [];
			}
			if (endpoint === 'drive/folders/update') {
				throw Object.assign(new Error('Recursive'), { code: 'RECURSIVE_NESTING', id: 'dbeb024837894013aed44279f9199740' });
			}
			return [];
		});
		setPakkiApiRuntime(runtime);

		const selectedChanges: Misskey.entities.DriveFile[][] = [];
		const driveCtx: PakkiDriveContextValue = {
			currentUser: { id: 'u1', avatarId: 'f-page1-00', bannerId: 'f-2' } as PakkiDriveContextValue['currentUser'],
			uploadFolder: 'fld-root-1',
		};

		const el = mount(
			createElement(PakkiHostProvider, { bridge: makeBridge() },
				createElement(PakkiDriveProvider, { value: driveCtx },
					createElement(PakkiOverlayHost),
					createElement(PakkiDrive, {
						select: 'file',
						multiple: true,
						maxSelect: 2,
						onSelectedFiles: (next) => selectedChanges.push(next),
					}),
				),
			),
		);
		await flushMicrotasks();

		// Renders folders, files, avatar/sensitive ribbons, uploadFolder badge, and Load More
		expect(el.querySelector('[data-pakki-tip-key]')).toBeNull();
		expect(el.textContent).toContain('Illustrations');
		expect(el.textContent).toContain('Default upload folder');
		expect(el.textContent).toContain('photo-0.png');
		expect(el.textContent).toContain('Avatar');
		expect(el.textContent).toContain('Sensitive');
		const loadMoreBtn = el.querySelector('[data-testid="drive-load-more-files"]') as HTMLButtonElement;
		expect(loadMoreBtn).not.toBeNull();

		// Load more pagination
		act(() => {
			loadMoreBtn.click();
		});
		await flushMicrotasks();
		expect(el.textContent).toContain('older-photo.png');
		expect(apiCalls.some((c) => c.endpoint === 'drive/files' && c.params?.untilId != null)).toBe(true);

		// Multi-selection respects maxSelect=2
		const fNode1 = el.querySelector('[data-drive-file-id="f-page1-00"]') as HTMLElement;
		const fNode2 = el.querySelector('[data-drive-file-id="f-page1-01"]') as HTMLElement;
		const fNode3 = el.querySelector('[data-drive-file-id="f-page1-02"]') as HTMLElement;
		act(() => {
			fNode1.click();
			fNode2.click();
			fNode3.click();
		});
		expect(selectedChanges.at(-1)?.map((f) => f.id)).toEqual(['f-page1-00', 'f-page1-01']);

		// Circular reference error on dropping folder into folder
		const folderEl = el.querySelector('[data-drive-folder-id="fld-root-1"]') as HTMLElement;
		const dt = makeDataTransfer({
			'misskey/drivefolders': JSON.stringify([rootFolder]),
		});
		const anotherFolder = makeDriveFolder({ id: 'fld-desc', name: 'Descendant' });
		const dtDesc = makeDataTransfer({
			'misskey/drivefolders': JSON.stringify([anotherFolder]),
		});
		act(() => {
			folderEl.dispatchEvent(Object.assign(new window.Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: dtDesc }));
		});
		await flushMicrotasks();
		expect(window.document.body.textContent).toContain('Cannot move folder into its own subfolder.');
		act(() => {
			(window.document.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement)?.click();
		});
		await flushMicrotasks();
		void dt;

		// Breadcrumb navigation into folder and subfolder, then back to root
		act(() => {
			folderEl.click();
		});
		await flushMicrotasks();
		expect(el.textContent).toContain('2026');
		const subFolderEl = el.querySelector('[data-drive-folder-id="fld-sub-1"]') as HTMLElement;
		act(() => {
			subFolderEl.click();
		});
		await flushMicrotasks();
		expect(el.textContent).toContain('Folder is empty');
		expect(el.querySelector('[data-drive-nav-folder-id="fld-root-1"]')?.textContent).toContain('Illustrations');

		// Click root breadcrumb
		act(() => {
			(el.querySelector('[data-drive-nav-folder-id="root"]') as HTMLElement).click();
		});
		await flushMicrotasks();
		expect(el.textContent).toContain('photo-0.png');

		// Type filter via toolbar filter button
		act(() => {
			(el.querySelector('[data-testid="drive-filter-menu"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		act(() => {
			findButtonByText(window.document.body, 'Image')?.click();
		});
		await flushMicrotasks();
		expect(el.textContent).toContain('avatar.png');
		expect(el.textContent).not.toContain('clip.mp4');

		// Search via toolbar search button
		act(() => {
			(el.querySelector('[data-testid="drive-search-toggle"]') as HTMLButtonElement).click();
		});
		const searchInput = el.querySelector('input[type="search"]') as HTMLInputElement;
		expect(searchInput).not.toBeNull();
		setInputValue(searchInput, 'avatar');
		await flushMicrotasks();
		expect(apiCalls.some((c) => c.endpoint === 'drive/files/find' && c.params?.name === 'avatar')).toBe(true);
	});

	it('handles folder delete non-empty check, upload folder confirmation, and file context menu callbacks', async () => {
		const folder = makeDriveFolder({ id: 'fld-up', name: 'Uploads' });
		const file = makeDriveFile({ id: 'f-menu', name: 'note-pic.png' });
		const onPreviewFile = vi.fn();
		const onCreateNoteFromFile = vi.fn();
		const onFileDeleted = vi.fn();
		const onUploadFolderChanged = vi.fn();

		let deleteFolderAttempt = 0;
		setPakkiApiRuntime(makeApiRuntime(async (endpoint) => {
			if (endpoint === 'drive/folders') return [folder];
			if (endpoint === 'drive/files') return [file];
			if (endpoint === 'drive/folders/delete') {
				deleteFolderAttempt++;
				if (deleteFolderAttempt === 1) {
					throw Object.assign(new Error('Not empty'), { id: 'b0fc8a17-963c-405d-bfbc-859a487295e1', code: 'HAS_CHILD_FILES_OR_FOLDERS' });
				}
				return {};
			}
			if (endpoint === 'drive/files/delete') return {};
			return [];
		}));

		const el = mount(
			createElement(PakkiHostProvider, { bridge: makeBridge() },
				createElement(PakkiDriveProvider, {
					value: {
						uploadFolder: 'fld-up',
						onPreviewFile,
						onCreateNoteFromFile,
						onFileDeleted,
						onUploadFolderChanged,
					},
				},
				createElement(PakkiOverlayHost),
				createElement(PakkiDrive),
				),
			),
		);
		await flushMicrotasks();

		// Open folder context menu and delete non-empty default upload folder -> confirm + error alert
		const folderEl = el.querySelector('[data-drive-folder-id="fld-up"]') as HTMLElement;
		act(() => {
			folderEl.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
		});
		await flushMicrotasks();
		act(() => {
			findButtonByText(window.document.body, 'Delete')?.click();
		});
		await flushMicrotasks();
		expect(window.document.body.textContent).toContain('Delete default upload folder?');
		act(() => {
			(window.document.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(window.document.body.textContent).toContain('Folder is not empty.');
		act(() => {
			(window.document.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();

		// Open file menu on click and invoke preview, create note, copy ID, delete
		const fileEl = el.querySelector('[data-drive-file-id="f-menu"]') as HTMLElement;
		act(() => {
			fileEl.click();
		});
		await flushMicrotasks();
		act(() => {
			findButtonByText(window.document.body, 'Preview')?.click();
		});
		expect(onPreviewFile).toHaveBeenCalledWith(file);

		act(() => {
			fileEl.click();
		});
		await flushMicrotasks();
		act(() => {
			findButtonByText(window.document.body, 'Create note from file')?.click();
		});
		expect(onCreateNoteFromFile).toHaveBeenCalledWith(file);

		act(() => {
			fileEl.click();
		});
		await flushMicrotasks();
		act(() => {
			findButtonByText(window.document.body, 'Copy file ID')?.click();
		});
		expect(clipboardWriteMock).toHaveBeenCalledWith('f-menu');

		act(() => {
			fileEl.click();
		});
		await flushMicrotasks();
		act(() => {
			findButtonByText(window.document.body, 'Delete')?.click();
		});
		await flushMicrotasks();
		expect(window.document.body.textContent).toContain('Delete "note-pic.png"?');
		act(() => {
			(window.document.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(onFileDeleted).toHaveBeenCalledWith('f-menu');
	});

	it('supports PakkiDriveFileSelectDialog and PakkiDriveFolderSelectDialog confirm and cancel', async () => {
		const f1 = makeDriveFile({ id: 'fs-1', name: 'one.png', isSensitive: false });
		const f2 = makeDriveFile({ id: 'fs-2', name: 'nsfw.png', isSensitive: true });
		const fld1 = makeDriveFolder({ id: 'flds-1', name: 'Art' });

		setPakkiApiRuntime(makeApiRuntime(async (endpoint) => {
			if (endpoint === 'drive/folders') return [fld1];
			if (endpoint === 'drive/files') return [f1, f2];
			return [];
		}));

		const onDoneFiles = vi.fn();
		const onClosedFiles = vi.fn();
		const fileDlg = mount(
			createElement(PakkiDriveFileSelectDialog, {
				multiple: true,
				excludeSensitive: true,
				onDone: onDoneFiles,
				onClosed: onClosedFiles,
			}),
		);
		await flushMicrotasks();

		const doneBtn = findButtonByText(window.document.body, 'Done')!;
		expect(doneBtn.disabled).toBe(true);

		// Sensitive file is excluded/disabled
		act(() => {
			(window.document.body.querySelector('[data-drive-file-id="fs-2"]') as HTMLElement).click();
		});
		expect(doneBtn.disabled).toBe(true);

		// Select non-sensitive file and confirm
		act(() => {
			(window.document.body.querySelector('[data-drive-file-id="fs-1"]') as HTMLElement).click();
		});
		expect(doneBtn.disabled).toBe(false);
		act(() => {
			doneBtn.click();
		});
		await flushMicrotasks();
		expect(onDoneFiles).toHaveBeenCalledWith([f1]);
		expect(onClosedFiles).toHaveBeenCalledTimes(1);
		void fileDlg;

		// Folder select dialog: select and confirm, then another instance cancel
		const onDoneFolders = vi.fn();
		mount(
			createElement(PakkiDriveFolderSelectDialog, {
				multiple: false,
				onDone: onDoneFolders,
			}),
		);
		await flushMicrotasks();
		act(() => {
			(window.document.body.querySelector('[data-drive-folder-checkbox-flds-1]') as HTMLElement
				?? window.document.body.querySelector('[data-testid="drive-folder-checkbox-flds-1"]') as HTMLElement).click();
		});
		act(() => {
			findButtonByText(window.document.body, 'Done')?.click();
		});
		await flushMicrotasks();
		expect(onDoneFolders).toHaveBeenCalledWith([fld1]);

		const onCancelFolders = vi.fn();
		mount(
			createElement(PakkiDriveFolderSelectDialog, {
				onDone: onCancelFolders,
			}),
		);
		await flushMicrotasks();
		act(() => {
			(window.document.body.querySelector('[data-testid="modal-window-close"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(onCancelFolders).toHaveBeenCalledWith(undefined);
	});

	it('manages full usePakkiUploader lifecycle, preprocessing, menu actions, abort, retry, and confirmations', async () => {
		const createObjectURL = vi.spyOn(window.URL, 'createObjectURL').mockImplementation(() => 'blob:thumb-1');
		const revokeObjectURL = vi.spyOn(window.URL, 'revokeObjectURL').mockImplementation(() => {});

		let uploaderRef!: UsePakkiUploaderResult;

		function HookHost({ ctxValue }: { ctxValue: PakkiDriveContextValue }) {
			return createElement(PakkiDriveProvider, { value: ctxValue },
				createElement(HookInner),
			);
		}

		function HookInner() {
			uploaderRef = usePakkiUploader({ features: { imageEditing: true, watermark: true } });
			return null;
		}

		const preprocessSpy = vi.fn<NonNullable<PakkiDriveContextValue['preprocessFile']>>(async (_item, _sig, onProgress) => {
			onProgress(0.5);
			const blob = new Blob(['tiny'], { type: 'image/webp' });
			return { blob, suffix: '.webp' };
		});

		mount(createElement(HookHost, {
			ctxValue: {
				keepOriginalFilename: true,
				defaultImageCompressionLevel: 2,
				currentUser: { id: 'u1', policies: { watermarkAvailable: true, maxFileSizeMb: 50 } },
				watermarkPresets: [{ id: 'wm1', name: 'Corner', layers: [{ type: 'text' }] }],
				preprocessFile: preprocessSpy,
			},
		}));

		const bigImg = new File(['0123456789abcdef'], 'hero.png', { type: 'image/png' });
		act(() => {
			uploaderRef.addFiles([bigImg]);
		});
		await flushMicrotasks();

		expect(createObjectURL).toHaveBeenCalled();
		expect(uploaderRef.items.length).toBe(1);
		expect(uploaderRef.items[0]!.compressedSize).toBe(4);
		expect(uploaderRef.items[0]!.suffix).toBe('.webp');

		act(() => {
			uploaderRef.renameItem(uploaderRef.items[0]!, 'renamed');
			uploaderRef.setItemSensitive(uploaderRef.items[0]!, true);
			uploaderRef.setItemCaption(uploaderRef.items[0]!, 'alt description');
			uploaderRef.setItemCompressionLevel(uploaderRef.items[0]!, 3);
			uploaderRef.setItemWatermark(uploaderRef.items[0]!, [{ op: 1 }], { id: 'wm1', name: 'Corner', layers: [] });
			uploaderRef.setItemFrame(uploaderRef.items[0]!, { frame: 'polaroid' });
		});
		await flushMicrotasks();

		const item = uploaderRef.items[0]!;
		expect(item.name).toBe('renamed');
		expect(item.isSensitive).toBe(true);
		expect(item.caption).toBe('alt description');
		expect(item.compressionLevel).toBe(3);
		expect(item.watermarkPreset?.id).toBe('wm1');
		expect(item.imageFrameParams).toEqual({ frame: 'polaroid' });

		const menu = uploaderRef.getMenu(item);
		expect(menu.some((m) => m && 'text' in m && m.text === 'Rename')).toBe(true);
		expect(menu.some((m) => m && 'text' in m && m.text === 'Edit image')).toBe(true);
		expect(menu.some((m) => m && 'text' in m && m.text === 'Watermark')).toBe(true);
		expect(menu.some((m) => m && 'text' in m && m.text === 'Frame')).toBe(true);
		expect(menu.some((m) => m && 'text' in m && m.text?.startsWith('Compress:'))).toBe(true);

		act(() => {
			uploaderRef.removeItem(uploaderRef.items[0]!);
		});
		expect(uploaderRef.items.length).toBe(0);
		expect(revokeObjectURL).toHaveBeenCalled();

		// Dialog lifecycle: progress, abort, retry, partial done confirm, and close confirm
		let attempt = 0;
		let rejectCurrent: ((err: Error) => void) | null = null;
		let resolveCurrent: ((file: Misskey.entities.DriveFile) => void) | null = null;
		const uploadedFile1 = makeDriveFile({ id: 'up-1', name: 'a.png' });
		const uploadedFile2 = makeDriveFile({ id: 'up-2', name: 'b.png' });

		const uploadFileMock = vi.fn<NonNullable<PakkiDriveContextValue['uploadFile']>>((_file, opts) => {
			attempt++;
			const currentAttempt = attempt;
			const filePromise = new Promise<Misskey.entities.DriveFile>((resolve, reject) => {
				if (currentAttempt === 1) {
					opts?.onProgress?.({ loaded: 50, total: 100 });
					resolveCurrent = resolve;
					rejectCurrent = reject;
				} else if (currentAttempt === 2) {
					resolve(uploadedFile1);
				} else {
					opts?.onProgress?.({ loaded: 100, total: 100 });
					resolve(uploadedFile2);
				}
			});
			return {
				filePromise,
				abort: () => {
					rejectCurrent?.(Object.assign(new Error('Upload aborted'), { name: 'PakkiUploadAbortedError' }));
				},
			};
		});

		const onDone = vi.fn();
		const onCanceled = vi.fn();
		const fileA = new File(['aaa'], 'a.png', { type: 'image/png' });
		const fileB = new File(['bbb'], 'b.png', { type: 'image/png' });

		mount(
			createElement(PakkiDriveProvider, {
				value: {
					currentUser: { id: 'u1', policies: { maxFileSizeMb: 42 } },
					uploadFile: uploadFileMock,
				},
			},
			createElement(PakkiOverlayHost),
			createElement(PakkiUploaderDialog, {
				files: [fileA, fileB],
				onDone,
				onCanceled,
			}),
			),
		);
		await flushMicrotasks();

		expect(window.document.body.textContent).toContain('Upload 2 files');
		expect(window.document.body.textContent).toContain('Max file size is 42MB');

		// Start upload -> Abort -> confirm abort
		act(() => {
			(window.document.body.querySelector('[data-testid="uploader-upload-btn"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(window.document.body.querySelector('[data-testid="uploader-abort-btn"]')).not.toBeNull();

		act(() => {
			(window.document.body.querySelector('[data-testid="uploader-abort-btn"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(window.document.body.textContent).toContain('Abort upload?');
		act(() => {
			(window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();

		// Retry button appears; clicking Retry completes both uploads and triggers onDone
		const retryBtn = window.document.body.querySelector('[data-testid="uploader-retry-btn"]') as HTMLButtonElement;
		expect(retryBtn).not.toBeNull();
		act(() => {
			retryBtn.click();
		});
		await flushMicrotasks();
		expect(onDone).toHaveBeenCalledWith([uploadedFile1, uploadedFile2]);

		// Partial upload + Done confirmation + Close confirmation on fresh dialog
		clearPakkiOverlaysForTest();
		attempt = 0;
		const partialUploadMock = vi.fn<NonNullable<PakkiDriveContextValue['uploadFile']>>((_file, opts) => {
			attempt++;
			const currentAttempt = attempt;
			return {
				filePromise: new Promise<Misskey.entities.DriveFile>((resolve, reject) => {
					if (currentAttempt === 1) {
						resolve(uploadedFile1);
					} else {
						opts?.onProgress?.({ loaded: 10, total: 100 });
						reject(new Error('Network fail'));
					}
				}),
				abort: () => {},
			};
		});
		const onPartialDone = vi.fn();
		mount(
			createElement(PakkiDriveProvider, {
				value: {
					currentUser: { id: 'u1', policies: { maxFileSizeMb: 42 } },
					uploadFile: partialUploadMock,
				},
			},
			createElement(PakkiOverlayHost),
			createElement(PakkiUploaderDialog, {
				files: [fileA, fileB],
				onDone: onPartialDone,
			}),
			),
		);
		await flushMicrotasks();
		act(() => {
			(window.document.body.querySelector('[data-testid="uploader-upload-btn"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		// Dismiss upload error alert from second file
		act(() => {
			(window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement)?.click();
		});
		await flushMicrotasks();

		const doneBtn = window.document.body.querySelector('[data-testid="uploader-done-btn"]') as HTMLButtonElement;
		expect(doneBtn).not.toBeNull();
		act(() => {
			doneBtn.click();
		});
		await flushMicrotasks();
		expect(window.document.body.textContent).toContain('Unuploaded files remain. Finish anyway?');
		act(() => {
			(window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(onPartialDone).toHaveBeenCalledWith([uploadedFile1]);
		void (resolveCurrent as unknown);
	});

	it('submits PakkiFileCaptionEditWindow via drive/files/update and closes', async () => {
		const targetFile = makeDriveFile({ id: 'cap-1', comment: 'Old caption' });
		const updatedFile = makeDriveFile({ id: 'cap-1', comment: 'New alt text' });
		const requestSpy = vi.fn(async () => updatedFile);
		setPakkiApiRuntime(makeApiRuntime(requestSpy));

		const onDone = vi.fn();
		const onClosed = vi.fn();
		mount(
			createElement(PakkiFileCaptionEditWindow, {
				file: targetFile,
				onDone,
				onClosed,
			}),
		);
		await flushMicrotasks();

		const textarea = window.document.body.querySelector('textarea') as HTMLTextAreaElement;
		expect(textarea.value).toBe('Old caption');
		setTextareaValue(textarea, 'New alt text');

		act(() => {
			findButtonByText(window.document.body, 'Done')?.click();
		});
		await flushMicrotasks();

		expect(requestSpy).toHaveBeenCalledWith('drive/files/update', {
			fileId: 'cap-1',
			comment: 'New alt text',
		});
		expect(onDone).toHaveBeenCalledWith(updatedFile);
		expect(onClosed).toHaveBeenCalledTimes(1);
	});

	it('renders PakkiUserSelectDialog with live search, noUsers empty state, and user selection', async () => {
		const alice = makeUser({ id: 'u-alice', username: 'alice', name: 'Alice' });
		const recentUser = makeUser({ id: 'u-recent', username: 'carol', name: 'Carol' });
		window.localStorage.setItem('pakki:recentlyUsedUsers', JSON.stringify(['u-recent']));

		const requestSpy = vi.fn(async (endpoint: string, params?: Record<string, unknown>) => {
			if (endpoint === 'users/show') return [recentUser];
			if (endpoint === 'users/search-by-username-and-host') {
				if (params?.username === 'alice') return [alice];
				return [];
			}
			return [];
		});
		setPakkiApiRuntime(makeApiRuntime(requestSpy));

		const onDone = vi.fn();
		const onClosed = vi.fn();
		mount(
			createElement(PakkiMfmProvider, { value: {} },
				createElement(PakkiUserSelectDialog, {
					onDone,
					onClosed,
				}),
			),
		);
		await flushMicrotasks();

		// Recent users appear before typing
		expect(window.document.body.textContent).toContain('Carol');

		const usernameInput = window.document.body.querySelector('input[name="username"]') as HTMLInputElement;
		setInputValue(usernameInput, 'a');
		setInputValue(usernameInput, 'al');
		setInputValue(usernameInput, 'nobody');
		await new Promise((r) => setTimeout(r, 170));
		await flushMicrotasks();
		expect(requestSpy.mock.calls.filter(([ep]) => ep === 'users/search-by-username-and-host')).toHaveLength(1);
		expect(window.document.body.textContent).toContain('No users');

		setInputValue(usernameInput, 'alice');
		await new Promise((r) => setTimeout(r, 170));
		await flushMicrotasks();
		expect(requestSpy).toHaveBeenCalledWith('users/search-by-username-and-host', {
			username: 'alice',
			host: '',
			limit: 10,
			detail: false,
		});
		expect(window.document.body.textContent).toContain('Alice');

		const doneBtn = findButtonByText(window.document.body, 'Done')!;
		expect(doneBtn.disabled).toBe(true);
		act(() => {
			(window.document.body.querySelector('[data-user-id="u-alice"]') as HTMLButtonElement).click();
		});
		expect(doneBtn.disabled).toBe(false);
		act(() => {
			doneBtn.click();
		});
		await flushMicrotasks();

		expect(onDone).toHaveBeenCalledWith(alice);
		expect(onClosed).toHaveBeenCalledTimes(1);
		expect(JSON.parse(window.localStorage.getItem('pakki:recentlyUsedUsers') ?? '[]')[0]).toBe('u-alice');
	});

	it('wires imperative launchers (selectUser, chooseDriveFile, selectFile, launchUploader, chooseFileFromUrl, editFileCaption)', async () => {
		expect(getDefaultPakkiDriveLaunchers()).not.toBeNull();

		const mainChannel = makeMockChannel();
		const alice = makeUser({ id: 'u-imp', username: 'alice', name: 'Alice' });
		const driveFile = makeDriveFile({ id: 'imp-file-1', name: 'chosen.png' });
		const urlFile = makeDriveFile({ id: 'imp-url-1', name: 'from-url.png' });
		const updatedCaptionFile = makeDriveFile({ id: 'imp-file-1', name: 'chosen.png', comment: 'Updated' });

		let capturedMarker: string | null = null;
		setPakkiApiRuntime(makeApiRuntime(async (endpoint, params) => {
			if (endpoint === 'users/search-by-username-and-host') return [alice];
			if (endpoint === 'drive/folders') return [];
			if (endpoint === 'drive/files') return [driveFile];
			if (endpoint === 'drive/files/upload-from-url') {
				capturedMarker = String(params?.marker ?? '');
				return undefined;
			}
			if (endpoint === 'drive/files/update') return updatedCaptionFile;
			return [];
		}, {
			connectChannel: vi.fn(() => mainChannel.connection),
		}));

		mount(
			createElement(PakkiMfmProvider, { value: {} },
				createElement(PakkiOverlayHost),
			),
		);

		// 1. selectUser()
		let userPromise!: ReturnType<typeof selectUser>;
		act(() => {
			userPromise = selectUser();
		});
		await flushMicrotasks();
		setInputValue(window.document.body.querySelector('input[name="username"]') as HTMLInputElement, 'alice');
		await new Promise((r) => setTimeout(r, 170));
		await flushMicrotasks();
		act(() => {
			(window.document.body.querySelector('[data-user-id="u-imp"]') as HTMLButtonElement).click();
		});
		act(() => {
			findButtonByText(window.document.body, 'Done')?.click();
		});
		await flushMicrotasks();
		await expect(userPromise).resolves.toEqual(alice);

		// 2. chooseDriveFile()
		let choosePromise!: ReturnType<typeof chooseDriveFile>;
		act(() => {
			choosePromise = chooseDriveFile({ multiple: false });
		});
		await flushMicrotasks();
		act(() => {
			(window.document.body.querySelector('[data-drive-file-id="imp-file-1"]') as HTMLElement).click();
		});
		act(() => {
			findButtonByText(window.document.body, 'Done')?.click();
		});
		await flushMicrotasks();
		await expect(choosePromise).resolves.toEqual([driveFile]);

		// 3. selectFile() -> From Drive
		const anchor = window.document.createElement('button');
		window.document.body.appendChild(anchor);
		let selectPromise!: ReturnType<typeof selectFile<false>>;
		act(() => {
			selectPromise = selectFile({ anchorElement: anchor, multiple: false, label: 'Pick media' });
		});
		await flushMicrotasks();
		act(() => {
			findButtonByText(window.document.body, 'From Drive')?.click();
		});
		await flushMicrotasks();
		act(() => {
			(window.document.body.querySelector('[data-drive-file-id="imp-file-1"]') as HTMLElement).click();
		});
		act(() => {
			findButtonByText(window.document.body, 'Done')?.click();
		});
		await flushMicrotasks();
		await expect(selectPromise).resolves.toEqual(driveFile);

		// 4. launchUploader()
		const uploadFileMock = vi.fn<NonNullable<PakkiDriveContextValue['uploadFile']>>(() => ({
			filePromise: Promise.resolve(driveFile),
			abort: () => {},
		}));
		act(() => {
			setPakkiDriveRuntime({ uploadFile: uploadFileMock });
		});
		let uploaderPromise!: ReturnType<typeof launchUploader>;
		act(() => {
			uploaderPromise = launchUploader([new File(['abc'], 'abc.png', { type: 'image/png' })]);
		});
		await flushMicrotasks();
		act(() => {
			(window.document.body.querySelector('[data-testid="uploader-upload-btn"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		await expect(uploaderPromise).resolves.toEqual([driveFile]);

		// 5. chooseFileFromUrl() with mocked main channel marker
		let urlPromise!: ReturnType<typeof chooseFileFromUrl>;
		act(() => {
			urlPromise = chooseFileFromUrl({ folderId: null });
		});
		await flushMicrotasks();
		const urlInput = window.document.body.querySelector('input[type="url"]') as HTMLInputElement;
		setInputValue(urlInput, 'https://example.test/image.png');
		act(() => {
			(window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(capturedMarker).toBeTruthy();
		act(() => {
			mainChannel.emit('urlUploadFinished', { marker: capturedMarker, file: urlFile });
		});
		await flushMicrotasks();
		await expect(urlPromise).resolves.toEqual(urlFile);

		// Dismiss upload requested alert
		act(() => {
			(window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement)?.click();
		});
		await flushMicrotasks();

		// 6. editFileCaption()
		let captionPromise!: ReturnType<typeof editFileCaption>;
		act(() => {
			captionPromise = editFileCaption(driveFile);
		});
		await flushMicrotasks();
		setTextareaValue(window.document.body.querySelector('textarea') as HTMLTextAreaElement, 'Updated');
		act(() => {
			findButtonByText(window.document.body, 'Done')?.click();
		});
		await flushMicrotasks();
		await expect(captionPromise).resolves.toEqual(updatedCaptionFile);

		// 7. chooseFileFromPc() & selectDriveFolder() smoke
		const clickSpy = vi.spyOn(window.HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
			Object.defineProperty(this, 'files', {
				value: [new File(['x'], 'pc.txt', { type: 'text/plain' })],
				configurable: true,
			});
			this.dispatchEvent(new window.Event('change'));
		});
		const pcFiles = await chooseFileFromPc({ multiple: true });
		expect(clickSpy).toHaveBeenCalled();
		expect(pcFiles.map((f) => f.name)).toEqual(['pc.txt']);

		let folderSelPromise!: ReturnType<typeof selectDriveFolder>;
		act(() => {
			folderSelPromise = selectDriveFolder(null);
		});
		await flushMicrotasks();
		act(() => {
			(window.document.body.querySelector('[data-testid="drive-select-root-folder"]') as HTMLButtonElement).click();
		});
		act(() => {
			findButtonByText(window.document.body, 'Done')?.click();
		});
		await flushMicrotasks();
		await expect(folderSelPromise).resolves.toEqual({ canceled: false, folders: [null] });
	});

	it('handles uploader close confirmation, empty caption reset, localOnly user search, and drive dropzone/edit bulk move', async () => {
		// Uploader close confirmation
		const onCancelUploader = vi.fn();
		const onClosedUploader = vi.fn();
		mount(
			createElement(PakkiOverlayHost),
		);
		mount(
			createElement(PakkiUploaderDialog, {
				files: [new File(['z'], 'z.png', { type: 'image/png' })],
				onCanceled: onCancelUploader,
				onClosed: onClosedUploader,
			}),
		);
		await flushMicrotasks();
		act(() => {
			(window.document.body.querySelector('[data-testid="modal-window-close"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(window.document.body.textContent).toContain('Abort upload?');
		act(() => {
			(window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(onCancelUploader).toHaveBeenCalledTimes(1);
		expect(onClosedUploader).toHaveBeenCalledTimes(1);

		// Empty caption resets comment to null
		const apiCalls: Array<{ endpoint: string; params?: Record<string, unknown> }> = [];
		const fileToEdit = makeDriveFile({ id: 'cap-empty', comment: 'Has text' });
		const targetFolder = makeDriveFolder({ id: 'fld-bulk', name: 'BulkTarget' });
		const fileToMove = makeDriveFile({ id: 'f-bulk', name: 'bulk.png' });

		setPakkiApiRuntime(makeApiRuntime(async (endpoint, params) => {
			apiCalls.push({ endpoint, params });
			if (endpoint === 'drive/files/update') return { ...fileToEdit, comment: null };
			if (endpoint === 'users/search-by-username-and-host') return [];
			if (endpoint === 'drive/folders') return [targetFolder];
			if (endpoint === 'drive/files') return [fileToMove];
			if (endpoint === 'drive/folders/create') return makeDriveFolder({ id: 'fld-new', name: String(params?.name ?? '') });
			return {};
		}));

		mount(
			createElement(PakkiFileCaptionEditWindow, {
				file: fileToEdit,
			}),
		);
		await flushMicrotasks();
		setTextareaValue(window.document.body.querySelector('textarea') as HTMLTextAreaElement, '');
		act(() => {
			findButtonByText(window.document.body, 'Done')?.click();
		});
		await flushMicrotasks();
		expect(apiCalls.some((c) => c.endpoint === 'drive/files/update' && c.params?.comment === null)).toBe(true);

		// localOnly user search sends host: '.'
		mount(
			createElement(PakkiMfmProvider, { value: {} },
				createElement(PakkiUserSelectDialog, { localOnly: true }),
			),
		);
		await flushMicrotasks();
		expect(window.document.body.querySelector('input[name="host"]')).toBeNull();
		setInputValue(window.document.body.querySelector('input[name="username"]') as HTMLInputElement, 'localguy');
		await new Promise((r) => setTimeout(r, 170));
		await flushMicrotasks();
		expect(apiCalls.some((c) => c.endpoint === 'users/search-by-username-and-host' && c.params?.host === '.')).toBe(true);

		// Drive create folder + dropzone upload
		clearPakkiOverlaysForTest();
		const driveEl = mount(
			createElement(PakkiDriveProvider, { value: {} },
				createElement(PakkiOverlayHost),
				createElement(PakkiDrive),
			),
		);
		await flushMicrotasks();

		act(() => {
			(driveEl.querySelector('[data-testid="drive-create-folder"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		const okBtn = window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement;
		const folderNameInput = okBtn.closest('[role="dialog"]')?.querySelector('input') as HTMLInputElement;
		setInputValue(folderNameInput, 'NewAlbum');
		act(() => {
			okBtn.click();
		});
		await flushMicrotasks();
		expect(driveEl.textContent).toContain('NewAlbum');

		// Dropzone upload with multiple files opens uploader dialog
		const droppedFile = new File(['hello'], 'drop.png', { type: 'image/png' });
		const dropDt = makeDataTransfer({}, [droppedFile]);
		const mainEl = driveEl.querySelector('[data-testid="drive-main"]') as HTMLElement;
		act(() => {
			mainEl.dispatchEvent(Object.assign(new window.Event('dragenter', { bubbles: true }), { dataTransfer: dropDt }));
		});
		expect(driveEl.querySelector('[data-testid="drive-dropzone"]')).not.toBeNull();
		act(() => {
			mainEl.dispatchEvent(Object.assign(new window.Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: dropDt }));
		});
		await flushMicrotasks();
		expect(window.document.body.textContent).toContain('Upload 1 files');
	});

	it('resolves null and disposes main channel when chooseFileFromUrl times out', async () => {
		const mainChannel = makeMockChannel();
		setPakkiApiRuntime(makeApiRuntime(async (endpoint) => {
			if (endpoint === 'drive/files/upload-from-url') return undefined;
			return [];
		}, {
			connectChannel: vi.fn(() => mainChannel.connection),
		}));

		mount(
			createElement(PakkiMfmProvider, { value: {} },
				createElement(PakkiOverlayHost),
			),
		);

		let urlPromise!: ReturnType<typeof chooseFileFromUrl>;
		act(() => {
			urlPromise = (chooseFileFromUrl as (opts?: { folderId?: string | null; timeoutMs?: number }) => ReturnType<typeof chooseFileFromUrl>)({
				folderId: null,
				timeoutMs: 30,
			});
		});
		await flushMicrotasks();

		const urlInput = window.document.body.querySelector('input[type="url"]') as HTMLInputElement;
		setInputValue(urlInput, 'https://example.test/timeout.png');
		act(() => {
			(window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement).click();
		});

		await new Promise((r) => window.setTimeout(r, 60));
		await expect(urlPromise).resolves.toBeNull();
		expect(mainChannel.connection.dispose).toHaveBeenCalled();
	});
});
