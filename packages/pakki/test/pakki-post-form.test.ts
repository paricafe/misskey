/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createMockDriveFile } from './drive-file-fixture.js';
import { act, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setPakkiMotionEnabledGetter } from '../src/index.js';
import * as overlays from '../src/overlays/PakkiOverlayHost.js';
import * as menus from '../src/composer/post-form-menus.js';
import { usePakkiPostFormState } from '../src/composer/use-pakki-post-form-state.js';
import { h } from '../src/shell/h.js';
import { resetPakkiApiRuntime, setPakkiApiRuntime } from '../src/core/api-client.js';
import { pakkiI18n, setPakkiI18n } from '../src/core/runtime.js';
import { pakkiStorage } from '../src/core/storage.js';
import { defaultPakkiDriveLaunchers } from '../src/drive/drive-launchers.js';
import {
	resetPakkiEmojiPickerRuntimeForTest,
	resetPakkiEmojiPickersForTest,
	setPakkiEmojiPickerRuntime,
} from '../src/emoji/index.js';
import { PakkiNoteEditHistoryDialog } from '../src/overlays/PakkiNoteEditHistoryDialog.js';
import { PakkiOverlayHost, clearPakkiOverlaysForTest, resetPakkiZIndexesForTest } from '../src/overlays/index.js';
import {
	PakkiAutocomplete,
	PakkiAutocompleteController,
	PakkiNoteDraftsDialog,
	PakkiPollEditor,
	PakkiPostForm,
	PakkiPostFormAttaches,
	PakkiPostFormDialog,
	PakkiPostFormEmojiEditor,
	PakkiPostFormProvider,
	PakkiPostFormTextCounter,
	PakkiVisibilityPicker,
	applyAutocompleteCompletion,
	getDomSelectionOffsets,
	pakkiPost,
	parseAutocompleteTrigger,
	resetPakkiPostFormRuntimeForTest,
	resetPakkiPostFormsForTest,
	resolveDomPositionFromOffset,
	serializeEditorDom,
	setPakkiPostFormRuntime,
	tokenizePostFormText,
} from '../src/composer/index.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type {
	PakkiAutocompleteMode,
	PakkiPollEditorValue,
	PakkiPostFormEmojiEditorHandle,
	PakkiPostFormHandle,
} from '../src/composer/index.js';
import type { PakkiUploadItem, PakkiUploaderController } from '../src/drive/drive-types.js';
import type { PakkiApiRuntime, PakkiChannelConnection } from '../src/core/api-client.js';
import type * as Misskey from 'misskey-js';
import type { Root } from 'react-dom/client';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function createMockUser(overrides: Partial<Misskey.entities.UserDetailed> = {}): Misskey.entities.UserDetailed {
	return {
		id: 'user-self',
		name: 'Alice',
		username: 'alice',
		host: null,
		avatarUrl: 'https://example.com/alice.png',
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
		createdAt: '2025-01-01T00:00:00.000Z',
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
		followersCount: 10,
		followingCount: 5,
		notesCount: 20,
		pinnedNoteIds: [],
		pinnedNotes: [],
		pinnedPageId: null,
		pinnedPage: null,
		publicReactions: true,
		followersVisibility: 'public',
		followingVisibility: 'public',
		chatScope: 'everyone',
		roles: [],
		memo: null,
		moderationNote: '',
		twoFactorEnabled: false,
		usePasswordLessLogin: false,
		securityKeys: false,
		isFollowing: false,
		isFollowed: false,
		hasPendingFollowRequestFromYou: false,
		hasPendingFollowRequestToYou: false,
		isBlocking: false,
		isBlocked: false,
		isMuted: false,
		isRenoteMuted: false,
		notify: 'none',
		withReplies: false,
		...overrides,
	} as Misskey.entities.UserDetailed;
}

function createMockNote(overrides: Partial<Misskey.entities.Note> = {}): Misskey.entities.Note {
	const user = createMockUser({ id: 'user-bob', username: 'bob', name: 'Bob' });
	return {
		id: 'note-1',
		createdAt: '2025-01-01T00:00:00.000Z',
		userId: user.id,
		user,
		text: 'Original note text',
		cw: null,
		visibility: 'public',
		localOnly: false,
		reactionAcceptance: null,
		renoteCount: 0,
		repliesCount: 0,
		reactionCount: 0,
		reactions: {},
		reactionEmojis: {},
		fileIds: [],
		files: [],
		replyId: null,
		renoteId: null,
		mentions: [],
		tags: [],
		emojis: {},
		...overrides,
	} as Misskey.entities.Note;
}

function createMockUploadItem(overrides: Partial<PakkiUploadItem> = {}): PakkiUploadItem {
	const file = new window.File(['hello'], 'pending.png', { type: 'image/png' });
	return {
		id: 'up-1',
		name: 'pending',
		suffix: '.png',
		progress: { max: 512, value: 0 },
		thumbnail: null,
		preprocessing: false,
		preprocessProgress: null,
		uploading: true,
		uploaded: null,
		uploadFailed: false,
		aborted: false,
		compressionLevel: 0,
		compressedSize: null,
		preprocessedFile: null,
		file,
		objectUrl: 'blob:mock-1',
		watermarkPreset: null,
		watermarkLayers: null,
		imageFrameParams: null,
		isSensitive: false,
		caption: null,
		abort: null,
		abortPreprocess: null,
		...overrides,
	};
}

function createMockUploader(items: PakkiUploadItem[] = []): PakkiUploaderController {
	return {
		items,
		hasUnuploadedFiles: items.some((item) => item.uploaded == null && !item.aborted),
		hasUploadingFiles: items.some((item) => item.uploading),
		hasUploadFailedFiles: items.some((item) => item.uploadFailed),
		allUploaded: items.every((item) => item.uploaded != null),
		addFiles: vi.fn(),
		removeItem: vi.fn(),
		renameItem: vi.fn(),
		setItemSensitive: vi.fn(),
		setItemCaption: vi.fn(),
		setItemCompressionLevel: vi.fn(),
		setItemWatermark: vi.fn(),
		setItemFrame: vi.fn(),
		upload: vi.fn(async () => {}),
		uploadOne: vi.fn(async () => {}),
		abortAll: vi.fn(),
		dispose: vi.fn(),
	};
}

function setNativeInputValue(input: HTMLInputElement | HTMLTextAreaElement, value: string): void {
	const proto = input instanceof window.HTMLTextAreaElement
		? window.HTMLTextAreaElement.prototype
		: window.HTMLInputElement.prototype;
	const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
	if (setter) {
		setter.call(input, value);
	} else {
		input.value = value;
	}
	input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

function clickElement(el: Element): void {
	el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
}

function findButtonByText(root: ParentNode, text: string | RegExp): HTMLButtonElement | null {
	const buttons = Array.from(root.querySelectorAll('button'));
	for (const button of buttons) {
		const content = (button.textContent ?? '').trim();
		if (typeof text === 'string' ? content === text || content.includes(text) : text.test(content)) {
			return button;
		}
	}
	return null;
}

describe('Pakki Composer suite', () => {
	let hostContainer: HTMLDivElement;
	let overlayContainer: HTMLDivElement;
	let root: Root;
	let overlayRoot: Root;
	let apiMock: ReturnType<typeof vi.fn<(endpoint: string, params?: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>>>;

	beforeEach(() => {
		window.localStorage.clear();
		window.sessionStorage.clear();
		setPakkiI18n(createTestPakkiI18n());
		setPakkiMotionEnabledGetter(() => false);

		apiMock = vi.fn<(endpoint: string, params?: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>>(async (endpoint: string, params?: Record<string, unknown>) => {
			if (endpoint === 'users/search-by-username-and-host') {
				return [
					createMockUser({ id: 'user-bob', username: 'bob', name: 'Bob', host: null }),
					createMockUser({ id: 'user-carol', username: 'carol', name: 'Carol', host: 'remote.example' }),
				];
			}
			if (endpoint === 'hashtags/search') {
				return ['misskey', 'misskeydev'];
			}
			if (endpoint === 'users/show') {
				if (params && 'userIds' in params) {
					return [createMockUser({ id: 'user-bob', username: 'bob', name: 'Bob' })];
				}
				return createMockUser({ id: 'user-bob', username: 'bob', name: 'Bob' });
			}
			if (endpoint === 'notes/create') {
				return { createdNote: createMockNote({ id: 'created-1', text: 'Created' }) };
			}
			if (endpoint === 'notes/update') {
				return undefined;
			}
			if (endpoint === 'notes/drafts/create') {
				return { createdDraft: { id: 'draft-created' } };
			}
			if (endpoint === 'notes/drafts/count') {
				return 1;
			}
			if (endpoint === 'notes/drafts/list') {
				return [];
			}
			if (endpoint === 'notes/drafts/delete') {
				return undefined;
			}
			if (endpoint === 'notes/drafts/update') {
				return { updatedDraft: { id: params?.draftId } };
			}
			return null;
		});

		const dummyChannel: PakkiChannelConnection = {
			on: () => {},
			off: () => {},
			send: () => {},
			dispose: () => {},
		};
		setPakkiApiRuntime({
			request: ((endpoint, params, signal) => apiMock(endpoint, params, signal)) as PakkiApiRuntime['request'],
			requestGet: ((endpoint, params, signal) => apiMock(endpoint, params, signal)) as PakkiApiRuntime['requestGet'],
			connectChannel: () => dummyChannel,
			subscribeNote: () => () => {},
		});

		setPakkiEmojiPickerRuntime({
			customEmojis: [
				{
					name: 'blobcat',
					url: 'https://example.com/emoji/blobcat.png',
					category: 'Custom',
					aliases: ['cat'],
				},
			],
		});

		setPakkiPostFormRuntime({
			renderEmojiInPostForm: false,
			currentUser: createMockUser(),
			accounts: [createMockUser()],
			maxNoteTextLength: 3000,
			maxCwTextLength: 100,
			defaultVisibility: 'public',
			defaultLocalOnly: false,
			reactionAcceptance: null,
		});

		hostContainer = window.document.createElement('div');
		overlayContainer = window.document.createElement('div');
		window.document.body.appendChild(hostContainer);
		window.document.body.appendChild(overlayContainer);
		root = createRoot(hostContainer);
		overlayRoot = createRoot(overlayContainer);

		act(() => {
			overlayRoot.render(h(PakkiOverlayHost));
		});
	});

	afterEach(async () => {
		vi.useRealTimers();
		await act(async () => {
			root.unmount();
			overlayRoot.unmount();
			clearPakkiOverlaysForTest();
			resetPakkiPostFormsForTest();
			resetPakkiEmojiPickersForTest();
		});
		resetPakkiZIndexesForTest();
		resetPakkiEmojiPickerRuntimeForTest();
		resetPakkiPostFormRuntimeForTest();
		resetPakkiApiRuntime();
		hostContainer.remove();
		overlayContainer.remove();
	});

	async function flushTimers(ms = 20): Promise<void> {
		await act(async () => {
			vi.advanceTimersByTime(ms);
			await Promise.resolve();
			await Promise.resolve();
		});
	}

	describe('PakkiPollEditor', () => {
		it('manages choices min/max warnings, add/remove/reorder, multiple toggle, and all 3 expiration modes', async () => {
			vi.useFakeTimers();
			const onChange = vi.fn();
			const onUpdateValue = vi.fn();
			const initialValue: PakkiPollEditorValue = {
				choices: ['Option A', 'Option B'],
				multiple: false,
				expiresAt: null,
				expiredAfter: null,
			};

			await act(async () => {
				root.render(h(PakkiPollEditor, {
					value: initialValue,
					maxChoices: 3,
					onChange,
					onUpdateValue,
				}));
			});

			const editor = hostContainer.querySelector('[data-pakki-poll-editor="true"]');
			expect(editor).not.toBeNull();

			// Remove second choice -> warns when only 1 choice remains
			const removeButtons = hostContainer.querySelectorAll('[data-pakki-poll-action="remove"]');
			expect(removeButtons.length).toBe(2);
			await act(async () => {
				clickElement(removeButtons[1]!);
			});
			expect(hostContainer.textContent).toContain('Need at least two choices');

			// Add choices up to maxChoices (3)
			const addBtn = hostContainer.querySelector('[data-testid="poll-add-choice"]') as HTMLButtonElement;
			expect(addBtn).not.toBeNull();
			await act(async () => {
				clickElement(addBtn);
				clickElement(addBtn);
			});
			const inputsAfterAdd = hostContainer.querySelectorAll('input[type="text"]');
			expect(inputsAfterAdd.length).toBe(3);
			expect(addBtn.disabled).toBe(true);
			expect(hostContainer.textContent).toContain('Cannot add more choices');

			// Edit choice values and reorder up/down
			await act(async () => {
				setNativeInputValue(inputsAfterAdd[1] as HTMLInputElement, 'Second');
				setNativeInputValue(inputsAfterAdd[2] as HTMLInputElement, 'Third');
			});

			const moveUpButtons = hostContainer.querySelectorAll('[data-pakki-poll-action="move-up"]');
			await act(async () => {
				clickElement(moveUpButtons[1]!);
			});
			const reorderedInputs = Array.from(hostContainer.querySelectorAll('input[type="text"]')) as HTMLInputElement[];
			expect(reorderedInputs.map((i) => i.value)).toEqual(['Option A', 'Third', 'Second']);

			// Toggle multiple
			const multipleCheckbox = hostContainer.querySelector('input[type="checkbox"]') as HTMLInputElement;
			await act(async () => {
				clickElement(multipleCheckbox);
			});
			expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
				choices: ['Option A', 'Third', 'Second'],
				multiple: true,
				expiresAt: null,
				expiredAfter: null,
			}));

			// Switch expiration mode -> 'after' (duration + unit) via mousedown on PakkiSelect
			const expirationSelect = hostContainer.querySelector('[role="combobox"]') as HTMLElement;
			expect(expirationSelect).not.toBeNull();
			await act(async () => {
				expirationSelect.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
			});
			const afterOption = Array.from(window.document.querySelectorAll('[role="option"]')).find(
				(el) => el.textContent?.trim() === 'After' || el.textContent?.includes('After'),
			);
			expect(afterOption).toBeDefined();
			await act(async () => {
				clickElement(afterOption!);
			});
			await flushTimers();

			const durationInput = hostContainer.querySelector('input[type="number"]') as HTMLInputElement;
			expect(durationInput).not.toBeNull();
			await act(async () => {
				setNativeInputValue(durationInput, '2');
			});
			// Change unit from second -> minute
			const comboboxes = Array.from(hostContainer.querySelectorAll('[role="combobox"]'));
			const unitCombobox = comboboxes[1]!;
			await act(async () => {
				unitCombobox.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
			});
			const minuteOption = Array.from(window.document.querySelectorAll('[role="option"]')).find(
				(el) => el.textContent?.trim() === 'min' || el.textContent?.toLowerCase().includes('min'),
			);
			expect(minuteOption).toBeDefined();
			await act(async () => {
				clickElement(minuteOption!);
			});
			await flushTimers();
			expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
				expiredAfter: 120_000,
				expiresAt: null,
			}));

			// Switch expiration mode -> 'at' (date/time picker)
			await act(async () => {
				comboboxes[0]!.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
			});
			const atOption = Array.from(window.document.querySelectorAll('[role="option"]')).find(
				(el) => el.textContent?.trim() === 'At' || el.textContent?.includes('At'),
			);
			expect(atOption).toBeDefined();
			await act(async () => {
				clickElement(atOption!);
			});
			await flushTimers();

			const dateInput = hostContainer.querySelector('input[type="date"]') as HTMLInputElement;
			const timeInput = hostContainer.querySelector('input[type="time"]') as HTMLInputElement;
			expect(dateInput).not.toBeNull();
			expect(timeInput).not.toBeNull();
			await act(async () => {
				setNativeInputValue(dateInput, '2030-05-01');
				setNativeInputValue(timeInput, '14:30');
			});
			const lastValue = onChange.mock.calls.at(-1)?.[0] as PakkiPollEditorValue;
			expect(lastValue.expiredAfter).toBeNull();
			expect(typeof lastValue.expiresAt).toBe('number');
			expect(lastValue.expiresAt).toBeGreaterThan(0);

			// Switch back to 'infinite'
			await act(async () => {
				hostContainer.querySelector('[role="combobox"]')!.dispatchEvent(
					new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }),
				);
			});
			const infiniteOption = Array.from(window.document.querySelectorAll('[role="option"]')).find(
				(el) => el.textContent?.trim() === 'Never' || el.textContent?.includes('Never'),
			);
			await act(async () => {
				clickElement(infiniteOption!);
			});
			await flushTimers();
			expect(onUpdateValue).toHaveBeenLastCalledWith(expect.objectContaining({
				expiresAt: null,
				expiredAfter: null,
			}));
		});
	});

	describe('PakkiVisibilityPicker', () => {
		it('limits the anchored visibility picker to a short mobile viewport and selects the last option', async () => {
			vi.useFakeTimers();
			const width = vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(640);
			const height = vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(240);
			const anchor = hostContainer.appendChild(window.document.createElement('button'));
			const onChangeVisibility = vi.fn();
			try {
				act(() => root.render(h(PakkiVisibilityPicker, {
					anchorElement: anchor,
					currentVisibility: 'public',
					showLocalOnly: true,
					onChangeVisibility,
				})));
				const options = window.document.querySelector('[data-pakki-modal-type="popup"] [role="radiogroup"]')!;
				const maxHeight = parseFloat(options.parentElement!.style.maxHeight);
				expect(maxHeight).toBeGreaterThan(0);
				expect(maxHeight).toBeLessThanOrEqual(window.innerHeight);
				act(() => options.querySelector<HTMLButtonElement>('[data-visibility="specified"]')!.click());
				expect(onChangeVisibility).toHaveBeenCalledWith('specified');
				await flushTimers();
				await flushTimers();
				expect(options.isConnected).toBe(false);
			} finally {
				width.mockRestore();
				height.mockRestore();
			}
		});

		it('switches visibility options, respects disabled restrictions, and confirms localOnly federation warning', async () => {
			vi.useFakeTimers();
			const onChangeVisibility = vi.fn();
			const onChangeLocalOnly = vi.fn();

			await act(async () => {
				root.render(h(PakkiVisibilityPicker, {
					currentVisibility: 'public',
					localOnly: false,
					showLocalOnly: true,
					inline: true,
					onChangeVisibility,
					onChangeLocalOnly,
				}));
			});

			const radios = Array.from(hostContainer.querySelectorAll('[role="radio"]'));
			expect(radios.map((r) => r.getAttribute('data-visibility'))).toEqual([
				'public',
				'home',
				'followers',
				'specified',
			]);

			const followersBtn = hostContainer.querySelector('[data-visibility="followers"]') as HTMLButtonElement;
			await act(async () => {
				clickElement(followersBtn);
			});
			expect(onChangeVisibility).toHaveBeenCalledWith('followers');

			// Enabling localOnly opens disableFederationConfirm dialog; cancel leaves it unchanged
			const localOnlySwitch = hostContainer.querySelector('[data-testid="switch-toggle"]') as HTMLButtonElement;
			expect(localOnlySwitch).not.toBeNull();
			await act(async () => {
				clickElement(localOnlySwitch);
			});
			await flushTimers();

			expect(window.document.body.textContent).toContain('Local only');
			const cancelBtn = window.document.querySelector('[data-testid="modal-dialog-cancel"]')
				?? findButtonByText(window.document.body, 'Cancel');
			expect(cancelBtn).not.toBeNull();
			await act(async () => {
				clickElement(cancelBtn!);
			});
			await flushTimers();
			expect(onChangeLocalOnly).not.toHaveBeenCalled();

			// Confirming federation warning sets localOnly = true
			await act(async () => {
				clickElement(localOnlySwitch);
			});
			await flushTimers();
			const confirmBtn = findButtonByText(window.document.body, 'Disable federation');
			expect(confirmBtn).not.toBeNull();
			await act(async () => {
				clickElement(confirmBtn!);
			});
			await flushTimers();
			expect(onChangeLocalOnly).toHaveBeenCalledWith(true);

			// Turning off localOnly sets false directly without dialog
			await act(async () => {
				root.render(h(PakkiVisibilityPicker, {
					currentVisibility: 'public',
					localOnly: true,
					showLocalOnly: true,
					inline: true,
					isSilenced: true,
					channelLocked: true,
					onChangeVisibility,
					onChangeLocalOnly,
				}));
			});
			const publicRadio = hostContainer.querySelector('[data-visibility="public"]') as HTMLButtonElement;
			expect(publicRadio.disabled).toBe(true);
			const updatedCheckbox = hostContainer.querySelector('input[type="checkbox"]') as HTMLInputElement;
			expect(updatedCheckbox.disabled).toBe(true);

			await act(async () => {
				root.render(h(PakkiVisibilityPicker, {
					currentVisibility: 'public',
					localOnly: true,
					showLocalOnly: true,
					inline: true,
					onChangeVisibility,
					onChangeLocalOnly,
				}));
			});
			await act(async () => {
				clickElement(hostContainer.querySelector('[data-testid="switch-toggle"]')!);
			});
			expect(onChangeLocalOnly).toHaveBeenLastCalledWith(false);

			// Verify neverShowLocalOnlyInfo skips confirmation dialog
			pakkiStorage.setItem('neverShowLocalOnlyInfo', 'true');
			onChangeLocalOnly.mockClear();
			await act(async () => {
				root.render(h(PakkiVisibilityPicker, {
					currentVisibility: 'public',
					localOnly: false,
					showLocalOnly: true,
					inline: true,
					onChangeVisibility,
					onChangeLocalOnly,
				}));
			});
			await act(async () => {
				clickElement(hostContainer.querySelector('[data-testid="switch-toggle"]')!);
			});
			await flushTimers();
			expect(onChangeLocalOnly).toHaveBeenCalledWith(true);
		});
	});

	describe('PakkiPostFormTextCounter', () => {
		it('computes SVG stroke-dashoffset ring and flags over-limit counts', async () => {
			await act(async () => {
				root.render(h('div', null, [
					h(PakkiPostFormTextCounter, { key: 'zero', textLength: 0, maxLength: 100 }),
					h(PakkiPostFormTextCounter, { key: 'half', textLength: 50, maxLength: 100 }),
					h(PakkiPostFormTextCounter, { key: 'warn', textLength: 95, maxLength: 100, variant: 'compact' }),
					h(PakkiPostFormTextCounter, { key: 'over', textLength: 120, maxLength: 100, variant: 'compact' }),
				]));
			});

			const counters = Array.from(hostContainer.querySelectorAll('[data-over-limit]'));
			expect(counters.length).toBe(4);

			const rings = counters.map((c) => c.querySelector('[data-pakki-counter-ring="progress"]') as SVGCircleElement);
			const radius = Number(rings[0]!.getAttribute('r'));
			const circumference = 2 * Math.PI * radius;

			expect(counters[0]!.getAttribute('data-over-limit')).toBe('false');
			expect(counters[0]!.getAttribute('data-remaining')).toBe('100');
			expect(Number(rings[0]!.getAttribute('stroke-dashoffset'))).toBeCloseTo(circumference, 2);

			expect(counters[1]!.getAttribute('data-over-limit')).toBe('false');
			expect(counters[1]!.getAttribute('data-remaining')).toBe('50');
			expect(Number(rings[1]!.getAttribute('stroke-dashoffset'))).toBeCloseTo(circumference * 0.5, 2);

			expect(counters[2]!.getAttribute('data-remaining')).toBe('5');
			expect(Number(rings[2]!.getAttribute('stroke-dashoffset'))).toBeCloseTo(circumference * 0.05, 2);

			expect(counters[3]!.getAttribute('data-over-limit')).toBe('true');
			expect(counters[3]!.getAttribute('data-remaining')).toBe('-20');
			expect(Number(rings[3]!.getAttribute('stroke-dashoffset'))).toBeCloseTo(0, 2);
		});
	});

	describe('PakkiAutocomplete', () => {
		it('parses all 6 autocomplete trigger modes and applies completions cleanly', () => {
			expect(parseAutocompleteTrigger('hello @ali', 10)).toEqual({
				type: 'user',
				query: 'ali',
			});
			expect(parseAutocompleteTrigger('hi #mis', 7)).toEqual({
				type: 'hashtag',
				query: 'mis',
			});
			expect(parseAutocompleteTrigger('yo :blob', 8)).toEqual({
				type: 'emoji',
				query: 'blob',
			});
			expect(parseAutocompleteTrigger('yo :blob:', 9)).toEqual({
				type: 'emojiComplete',
				query: 'blob',
			});
			expect(parseAutocompleteTrigger('$[shak', 6)).toEqual({
				type: 'mfmTag',
				query: 'shak',
			});
			expect(parseAutocompleteTrigger('$[spin.sp', 9)).toEqual({
				type: 'mfmParam',
				query: { tag: 'spin', params: ['sp'] },
			});

			const completedUser = applyAutocompleteCompletion('hello @ali', 10, {
				type: 'user',
				value: createMockUser({ username: 'alice', host: 'example.com' }) as unknown as Misskey.entities.User,
			});
			expect(completedUser.text).toBe('hello @alice@example.com ');

			const completedTag = applyAutocompleteCompletion('check #mi', 9, {
				type: 'hashtag',
				value: 'misskey',
			});
			expect(completedTag.text).toBe('check #misskey ');

			const completedEmoji = applyAutocompleteCompletion('hi :blob', 8, {
				type: 'emoji',
				value: ':blobcat:',
			});
			expect(completedEmoji.text).toBe('hi :blobcat: ');

			const completedExactEmoji = applyAutocompleteCompletion('hi :heart:', 10, {
				type: 'emojiComplete',
				value: '❤️',
			});
			expect(completedExactEmoji.text).toBe('hi ❤️');

			const completedMfm = applyAutocompleteCompletion('$[sh', 4, {
				type: 'mfmTag',
				value: 'shake',
			});
			expect(completedMfm.text).toBe('$[shake ]');
			expect(completedMfm.caret).toBe(8);

			const completedParam = applyAutocompleteCompletion('$[spin.sp', 9, {
				type: 'mfmParam',
				value: 'speed=2s',
			});
			expect(completedParam.text).toBe('$[spin.speed=2s');

			const completedRemoteWithHostQuery = applyAutocompleteCompletion('hi @alice@exam', 14, {
				type: 'user',
				value: createMockUser({ username: 'alice', host: 'example.com' }) as unknown as Misskey.entities.User,
			});
			expect(completedRemoteWithHostQuery).toEqual({
				text: 'hi @alice@example.com ',
				caret: 22,
			});

			const completedRemoteAfterMention = applyAutocompleteCompletion('@bob hi @alice@exam', 19, {
				type: 'user',
				value: createMockUser({ username: 'alice', host: 'example.com' }) as unknown as Misskey.entities.User,
			});
			expect(completedRemoteAfterMention).toEqual({
				text: '@bob hi @alice@example.com ',
				caret: 27,
			});
		});

		it('navigates items with keyboard, ignores IME composition, and replaces selection on textarea & EmojiEditor', async () => {
			vi.useFakeTimers();
			let currentText = '';
			const textarea = window.document.createElement('textarea');
			hostContainer.appendChild(textarea);

			const controller = new PakkiAutocompleteController(
				textarea,
				() => currentText,
				(next) => {
					currentText = next;
					textarea.value = next;
				},
			);

			// 1) @mention remote search + ArrowDown + Enter
			await act(async () => {
				currentText = 'hi @bo';
				textarea.value = 'hi @bo';
				textarea.setSelectionRange(6, 6);
				textarea.dispatchEvent(new window.Event('input', { bubbles: true }));
			});
			await flushTimers(180);

			expect(apiMock).toHaveBeenCalledWith(
				'users/search-by-username-and-host',
				expect.objectContaining({ username: 'bo' }),
				undefined,
			);
			const popup = window.document.querySelector('[data-pakki-autocomplete="user"]');
			expect(popup).not.toBeNull();

			// IME keydown while isComposing = true must not select or move highlight
			await act(async () => {
				const imeEvent = new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
				Object.defineProperty(imeEvent, 'isComposing', { value: true });
				textarea.dispatchEvent(imeEvent);
			});
			expect(currentText).toBe('hi @bo');

			// ArrowDown moves selection (-1 -> 0 -> 1 = @carol@remote.example), Enter selects it
			await act(async () => {
				textarea.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
				textarea.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
			});
			await act(async () => {
				textarea.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
				await Promise.resolve();
			});
			expect(currentText).toBe('hi @carol@remote.example ');

			// 2) :emoji: search + Tab highlight + Enter completion
			await act(async () => {
				currentText = ':blobc';
				textarea.value = ':blobc';
				textarea.setSelectionRange(6, 6);
				textarea.dispatchEvent(new window.Event('input', { bubbles: true }));
			});
			await flushTimers();
			const emojiPopup = window.document.querySelector('[data-pakki-autocomplete="emoji"]');
			expect(emojiPopup).not.toBeNull();
			expect(emojiPopup?.textContent).toContain('blobcat');

			await act(async () => {
				textarea.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
			});
			await act(async () => {
				textarea.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
				await Promise.resolve();
			});
			expect(currentText).toBe(':blobcat: ');

			// 3) #hashtag remote search + Escape dismiss
			await act(async () => {
				currentText = '#miss';
				textarea.value = '#miss';
				textarea.setSelectionRange(5, 5);
				textarea.dispatchEvent(new window.Event('input', { bubbles: true }));
			});
			await flushTimers(180);
			expect(apiMock).toHaveBeenCalledWith(
				'hashtags/search',
				expect.objectContaining({ query: 'miss' }),
				undefined,
			);
			expect(window.document.querySelector('[data-pakki-autocomplete="hashtag"]')).not.toBeNull();
			await act(async () => {
				textarea.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
			});
			await flushTimers();
			expect(window.document.querySelector('[data-pakki-autocomplete="hashtag"]')).toBeNull();

			// 4) Standalone PakkiAutocomplete click selection for MFM
			const onDone = vi.fn();
			const onClosed = vi.fn();
			const standaloneType: PakkiAutocompleteMode = 'mfmTag';
			await act(async () => {
				root.render(h(PakkiAutocomplete, {
					type: standaloneType,
					q: 'sh',
					textarea,
					x: 10,
					y: 20,
					close: onClosed,
					onDone,
				}));
			});
			const shakeOption = Array.from(hostContainer.querySelectorAll('[role="option"]')).find(
				(el) => el.textContent?.includes('shake'),
			);
			expect(shakeOption).toBeDefined();
			await act(async () => {
				clickElement(shakeOption!);
			});
			expect(onDone).toHaveBeenCalledWith({ type: 'mfmTag', value: 'shake' });

			controller.detach();
			textarea.remove();
		});

		it('does not swap highlighted user or hashtag to a different candidate when async search results arrive', async () => {
			vi.useFakeTimers();
			window.sessionStorage.clear();
			const textarea = window.document.createElement('textarea');
			hostContainer.appendChild(textarea);

			const alice = createMockUser({ id: 'u-alice', username: 'alice', name: 'Alice' }) as unknown as Misskey.entities.User;
			const bob = createMockUser({ id: 'u-bob', username: 'bob', name: 'Bob' }) as unknown as Misskey.entities.User;
			const userSearch = Promise.withResolvers<Misskey.entities.User[]>();
			const onDone = vi.fn();
			const onClose = vi.fn();

			await act(async () => {
				root.render(h(PakkiAutocomplete, {
					type: 'user',
					q: null,
					textarea,
					x: 10,
					y: 20,
					recentUsers: [alice],
					searchUsers: () => userSearch.promise,
					close: onClose,
					onDone,
				}));
			});

			// User types @b -> debounce + search in flight while Alice is still displayed.
			await act(async () => {
				root.render(h(PakkiAutocomplete, {
					type: 'user',
					q: 'b',
					textarea,
					x: 10,
					y: 20,
					recentUsers: [alice],
					searchUsers: () => userSearch.promise,
					close: onClose,
					onDone,
				}));
			});
			await flushTimers(160);

			// User presses ArrowDown to highlight Alice before search returns.
			await act(async () => {
				textarea.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
			});
			expect(hostContainer.querySelector('[data-selected="true"]')?.textContent).toContain('@alice');

			// Async search returns [Bob] (Alice no longer present) -> highlight must clear, Enter must NOT insert Bob.
			await act(async () => {
				userSearch.resolve([bob]);
				await Promise.resolve();
			});
			expect(hostContainer.querySelector('[data-selected="true"]')).toBeNull();
			await act(async () => {
				textarea.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
			});
			expect(onDone).not.toHaveBeenCalled();
			expect(onClose).toHaveBeenCalledTimes(1);

			// Hashtag case: when selected item remains in new results at a different index, highlight follows it.
			pakkiStorage.setJson('hashtags', ['mint']);
			const tagSearch = Promise.withResolvers<string[]>();
			onDone.mockClear();
			onClose.mockClear();
			await act(async () => {
				root.render(h(PakkiAutocomplete, {
					type: 'hashtag',
					q: '',
					textarea,
					x: 10,
					y: 20,
					searchHashtags: () => tagSearch.promise,
					close: onClose,
					onDone,
				}));
			});
			await act(async () => {
				root.render(h(PakkiAutocomplete, {
					type: 'hashtag',
					q: 'm',
					textarea,
					x: 10,
					y: 20,
					searchHashtags: () => tagSearch.promise,
					close: onClose,
					onDone,
				}));
			});
			await flushTimers(160);
			await act(async () => {
				textarea.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
			});
			expect(hostContainer.querySelector('[data-selected="true"]')?.textContent).toBe('mint');

			await act(async () => {
				tagSearch.resolve(['misskey', 'mint']);
				await Promise.resolve();
			});
			expect(hostContainer.querySelector('[data-selected="true"]')?.textContent).toBe('mint');
			await act(async () => {
				textarea.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
			});
			expect(onDone).toHaveBeenCalledWith({ type: 'hashtag', value: 'mint' });

			textarea.remove();
		});

		it('preserves emoji selection by identity across async worker search and does not swallow Enter when results become empty', async () => {
			const { getSharedOffthreadComputeClient } = await import('@@/js/offthread-compute-client.js');
			const { emojilist } = await import('@@/js/emojilist.js');
			const { PakkiEmojiPickerProvider } = await import('../src/emoji/index.js');

			const client = getSharedOffthreadComputeClient();
			const pendingSearches: Array<(val: { customIndices: number[]; unicodeIndices: number[] } | null) => void> = [];
			const searchSpy = vi.spyOn(client, 'searchEmojis').mockImplementation(
				() => new Promise((resolve) => {
					pendingSearches.push(resolve);
				}),
			);

			const textarea = window.document.createElement('textarea');
			hostContainer.appendChild(textarea);
			const onDone = vi.fn();
			const onClose = vi.fn();
			const smileyCatIdx = emojilist.findIndex((e) => e.char === '😺');
			const customEmojis = [
				{ name: 'cat', aliases: [], category: null, url: 'https://example.com/cat.png' },
			] as unknown as Misskey.entities.EmojiSimple[];

			try {
				await act(async () => {
					root.render(h(PakkiEmojiPickerProvider, {
						value: {
							customEmojis,
							recentlyUsedEmojis: ['😺'],
						},
					}, h(PakkiAutocomplete, {
						type: 'emoji',
						q: '',
						textarea,
						x: 10,
						y: 20,
						close: onClose,
						onDone,
					})));
				});

				await act(async () => {
					root.render(h(PakkiEmojiPickerProvider, {
						value: {
							customEmojis,
							recentlyUsedEmojis: ['😺'],
						},
					}, h(PakkiAutocomplete, {
						type: 'emoji',
						q: 'cat',
						textarea,
						x: 10,
						y: 20,
						close: onClose,
						onDone,
					})));
				});
				expect(pendingSearches).toHaveLength(1);

				await act(async () => {
					textarea.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
				});
				expect(hostContainer.querySelector('[data-selected="true"]')?.textContent).toContain('cat');

				await act(async () => {
					pendingSearches.shift()!({ customIndices: [0], unicodeIndices: [smileyCatIdx] });
					await Promise.resolve();
				});
				const optionsAfterReorder = hostContainer.querySelectorAll('[role="option"]');
				expect(optionsAfterReorder).toHaveLength(2);
				expect(optionsAfterReorder[1]?.getAttribute('data-selected')).toBe('true');

				await act(async () => {
					root.render(h(PakkiEmojiPickerProvider, {
						value: {
							customEmojis,
							recentlyUsedEmojis: ['😺'],
						},
					}, h(PakkiAutocomplete, {
						type: 'emoji',
						q: 'zzzz',
						textarea,
						x: 10,
						y: 20,
						close: onClose,
						onDone,
					})));
				});
				await act(async () => {
					textarea.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
				});
				await act(async () => {
					pendingSearches.shift()!({ customIndices: [], unicodeIndices: [] });
					await Promise.resolve();
				});

				expect(hostContainer.querySelector('[role="option"]')).toBeNull();
				const enterEv = new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
				const arrowEv = new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
				await act(async () => {
					textarea.dispatchEvent(arrowEv);
					textarea.dispatchEvent(enterEv);
				});
				expect(arrowEv.defaultPrevented).toBe(false);
				expect(enterEv.defaultPrevented).toBe(false);
				expect(onDone).not.toHaveBeenCalled();
				expect(onClose).toHaveBeenCalledTimes(1);
			} finally {
				searchSpy.mockRestore();
				textarea.remove();
			}
		});

		it('preserves every keystroke on controlled CW, text, and hashtag inputs inside PakkiOverlayHost across :smile, :cat:, IME composition, and blur', async () => {
			vi.useFakeTimers();
			pakkiStorage.setJson('postFormWithHashtags', true);
			pakkiStorage.setJson('hashtags', ['misskey']);
			await act(async () => {
				overlayRoot.unmount();
				clearPakkiOverlaysForTest();
			});

			const prevActEnv = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
			const win = window as Window & { event?: Event };
			const setRawValue = (el: HTMLTextAreaElement | HTMLInputElement, nextValue: string) => {
				const proto = el instanceof window.HTMLTextAreaElement
					? window.HTMLTextAreaElement.prototype
					: window.HTMLInputElement.prototype;
				Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, nextValue);
				el.setSelectionRange(nextValue.length, nextValue.length);
			};
			const flushMicrotasks = async () => {
				await Promise.resolve();
				await Promise.resolve();
			};
			const browserNativeInput = async (
				el: HTMLTextAreaElement | HTMLInputElement,
				nextValue: string,
				init?: { data?: string; inputType?: string; isComposing?: boolean },
			) => {
				setRawValue(el, nextValue);
				const prev = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
				(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
				try {
					const eventInit = {
						bubbles: false,
						data: init?.data ?? nextValue.slice(-1),
						inputType: init?.inputType ?? 'insertText',
						isComposing: init?.isComposing ?? false,
					};
					const dispatchPhase = async (node: EventTarget, withTarget: boolean) => {
						const ev = new window.InputEvent('input', eventInit);
						if (withTarget) {
							Object.defineProperty(ev, 'target', { value: el });
							Object.defineProperty(ev, 'srcElement', { value: el });
						}
						win.event = ev;
						try {
							node.dispatchEvent(ev);
						} finally {
							win.event = undefined;
						}
						await flushMicrotasks();
					};
					await dispatchPhase(el, false);
					await dispatchPhase(window.document.body, true);
					await dispatchPhase(window.document, true);
				} finally {
					(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = prev;
				}
			};
			const typeSequentially = async (el: HTMLTextAreaElement | HTMLInputElement, text: string) => {
				let acc = '';
				for (const ch of text) {
					acc += ch;
					await browserNativeInput(el, acc, { data: ch });
					expect(el.value).toBe(acc);
				}
			};

			try {
				await act(async () => {
					root.render(h(PakkiPostFormProvider, {
						value: {
							renderEmojiInPostForm: false,
							currentUser: createMockUser(),
							accounts: [createMockUser()],
							maxNoteTextLength: 3000,
							maxCwTextLength: 100,
							defaultVisibility: 'public',
							defaultLocalOnly: false,
							reactionAcceptance: null,
						},
					}, h(PakkiOverlayHost)));
				});
				await act(async () => {
					void pakkiPost();
				});
				await flushTimers();

				const cwToggle = window.document.querySelector('[data-testid="post-form-cw-toggle"]') as HTMLButtonElement;
				expect(cwToggle).not.toBeNull();
				await act(async () => {
					clickElement(cwToggle);
				});
				await flushTimers();

				const cwInput = window.document.querySelector('[data-testid="post-form-cw"]') as HTMLTextAreaElement;
				expect(cwInput).not.toBeNull();
				cwInput.focus();

				await typeSequentially(cwInput, ':smile');
				await flushTimers();
				const smilePopup = window.document.querySelector('[data-pakki-autocomplete="emoji"]');
				expect(smilePopup).not.toBeNull();
				expect(smilePopup?.textContent).toContain('smile');

				const smileOptions = Array.from(smilePopup!.querySelectorAll<HTMLElement>('[role="option"]'));
				const smileIdx = smileOptions.findIndex((opt) => opt.querySelector('img[alt="😄"]') != null);
				expect(smileIdx).toBeGreaterThanOrEqual(0);
				for (let i = 0; i <= smileIdx; i++) {
					await act(async () => {
						cwInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
					});
				}
				await act(async () => {
					cwInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
					await flushMicrotasks();
				});
				await flushTimers();
				expect(cwInput.value).toBe('😄 ');

				await browserNativeInput(cwInput, '', { data: '', inputType: 'deleteContentBackward' });
				expect(cwInput.value).toBe('');
				await typeSequentially(cwInput, ':cat:');
				await flushTimers();
				const catPopup = window.document.querySelector('[data-pakki-autocomplete="emojiComplete"]');
				expect(catPopup).not.toBeNull();
				expect(catPopup?.querySelector('img[alt="🐱"]')).not.toBeNull();

				await act(async () => {
					cwInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
				});
				await act(async () => {
					cwInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
					await flushMicrotasks();
				});
				await flushTimers();
				expect(cwInput.value).toBe('🐱');

				await browserNativeInput(cwInput, '', { data: '', inputType: 'deleteContentBackward' });
				await browserNativeInput(cwInput, '#', { data: '#' });
				await flushTimers();
				expect(window.document.querySelector('[data-pakki-autocomplete="hashtag"]')).not.toBeNull();

				await act(async () => {
					cwInput.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }));
				});
				await browserNativeInput(cwInput, '#biaoqian', { data: 'biaoqian', inputType: 'insertCompositionText', isComposing: true });
				await act(async () => {
					const imeEnter = new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
					Object.defineProperty(imeEnter, 'isComposing', { value: true });
					cwInput.dispatchEvent(imeEnter);
				});
				expect(cwInput.value).toBe('#biaoqian');

				await browserNativeInput(cwInput, '#标签', { data: '标签', inputType: 'insertCompositionText', isComposing: true });
				await act(async () => {
					const compEnd = new window.CompositionEvent('compositionend', { bubbles: true });
					Object.defineProperty(compEnd, 'data', { value: '标签' });
					cwInput.dispatchEvent(compEnd);
				});
				await flushTimers(180);
				expect(cwInput.value).toBe('#标签');
				expect(apiMock).toHaveBeenCalledWith(
					'hashtags/search',
					expect.objectContaining({ query: '标签' }),
					undefined,
				);
				expect(window.document.querySelector('[data-pakki-autocomplete="hashtag"]')).not.toBeNull();

				await act(async () => {
					window.document.body.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
				});
				await flushTimers();
				expect(window.document.querySelector('[data-pakki-autocomplete="hashtag"]')).toBeNull();
				expect(cwInput.value).toBe('#标签');

				const mainText = window.document.querySelector('[data-testid="post-form-text"]') as HTMLTextAreaElement;
				expect(mainText).not.toBeNull();
				mainText.focus();
				await typeSequentially(mainText, ':cat:');
				await flushTimers();
				expect(window.document.querySelector('[data-pakki-autocomplete="emojiComplete"]')).not.toBeNull();
				await act(async () => {
					mainText.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
				});
				await act(async () => {
					mainText.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
					await flushMicrotasks();
				});
				await flushTimers();
				expect(mainText.value).toBe('🐱');

				const hashtagsInput = window.document.querySelector('[data-testid="post-form-hashtags"]') as HTMLInputElement;
				expect(hashtagsInput).not.toBeNull();
				hashtagsInput.focus();
				await typeSequentially(hashtagsInput, '#miss');
				await flushTimers(180);
				const tagPopup = window.document.querySelector('[data-pakki-autocomplete="hashtag"]');
				expect(tagPopup).not.toBeNull();
				await act(async () => {
					hashtagsInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
				});
				await act(async () => {
					hashtagsInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
					await flushMicrotasks();
				});
				await flushTimers();
				expect(hashtagsInput.value).toBe('#misskey ');
				expect(pakkiStorage.getJson<string>('postFormHashtags')).toBe('#misskey ');
			} finally {
				(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
			}
		});
	});

	describe('PakkiPostFormEmojiEditor', () => {
		it('keeps suggestions interactive inside a compose dialog and inserts MFM at the live caret', async () => {
			await act(async () => {
				root.render(h(PakkiPostFormProvider, { value: { renderEmojiInPostForm: true } }, h(PakkiPostFormDialog)));
			});
			const el = window.document.querySelector<HTMLElement>('[data-testid="post-form-text"]')!;
			const input = async (text: string, caret: number) => {
				await act(async () => {
					el.textContent = text;
					window.getSelection()!.collapse(el.firstChild, caret);
					el.dispatchEvent(new window.InputEvent('input', { bubbles: true }));
				});
			};
			await input('前$后', 2);
			const option = Array.from(window.document.querySelectorAll<HTMLElement>('[data-pakki-autocomplete="mfmTag"] [role="option"]'))
				.find(item => item.textContent === 'spin')!;
			expect(option.closest('[inert]')).toBeNull();
			expect(option.closest('[data-pakki-modal-type]')).toBe(el.closest('[data-pakki-modal-type]'));
			const down = new window.MouseEvent('mousedown', { bubbles: true, cancelable: true });
			await act(async () => {
				option.dispatchEvent(down);
				clickElement(option);
			});
			expect(down.defaultPrevented).toBe(true);
			expect(window.document.activeElement).toBe(el);
			expect(serializeEditorDom(el)).toBe('前$[spin ]后');
			expect(window.getSelection()?.focusOffset).toBe('前$[spin '.length);
			await input('前$[spin 星]后', '前$[spin 星'.length);
			expect(el.querySelector('[data-pakki-editor-mfm]')).toBeNull();
			await act(async () => {
				window.getSelection()!.collapse(el.firstChild, '前$[spin 星]'.length);
				window.document.dispatchEvent(new window.Event('selectionchange'));
			});
			expect(el.querySelector('[data-pakki-editor-mfm]')?.textContent).toBe('星');
			expect(serializeEditorDom(el)).toBe('前$[spin 星]后');
		});

		it('maps complete MFM to exact UTF-16 source ranges without normalizing aliases or code', () => {
			const formats = [
				'$[fg.color=ff0000 $[spin 星🌟]]', '$[spin.speed=1s,speed=2s 转]', '<b>粗体</b>', '***Hello***',
				'<plain>$[spin :blobcat:]</plain>', '`$[spin 字]`', '[网站](https://example.org/)', '?[备用](<https://example.org/>)',
				'> 引用\n> 第二行', '```js\n$[spin x]\n```', '$[spin 末尾]',
			];
			const text = '🌸 :blobcat: @alice https://example.org/\n' + formats.join('\n') + '\n$[unknown 值] $[spin 未完成';
			const tokens = tokenizePostFormText(text, name => name === 'blobcat');
			expect(tokens.filter(t => t.type === 'emoji')).toHaveLength(1);
			expect(tokens.filter(t => t.type === 'mfm').map(t => t.raw)).toEqual(formats);
			for (const token of tokens) {
				expect(text.slice(token.start, token.end)).toBe(token.type === 'text' ? token.value : token.raw);
			}
		});

		it('normalizes only newly typed MFM separators and waits for IME commit before rendering', async () => {
			const ref = createRef<PakkiPostFormEmojiEditorHandle>();
			const prefix = '🌸\u3000旧稿 $[spin\u00a0原文]\n';
			await act(async () => {
				root.render(h(PakkiPostFormEmojiEditor, { ref, value: prefix }));
			});
			const editor = ref.current!;
			const el = editor.element!;
			const typed = '$[spin.speed=2s\u00a0星\u00a0星]';
			const committed = '$[x2\u3000中文]';
			await act(async () => {
				editor.focus();
				el.append(typed);
				window.getSelection()!.collapse(el.lastChild, typed.length);
				el.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertText', data: typed }));
			});
			const first = prefix + '$[spin.speed=2s 星\u00a0星]';
			expect(editor.value).toBe(first);
			expect(el.querySelector('[data-pakki-editor-mfm]')?.textContent).toBe('星\u00a0星');
			await act(async () => {
				el.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }));
				el.append(committed);
				window.getSelection()!.collapse(el.lastChild, committed.length);
				el.dispatchEvent(new window.InputEvent('input', { bubbles: true, isComposing: true }));
			});
			expect(editor.value).toBe(first);
			await act(async () => {
				const end = new window.CompositionEvent('compositionend', { bubbles: true });
				Object.defineProperty(end, 'data', { value: committed });
				el.dispatchEvent(end);
			});
			expect(editor.value).toBe(first + '$[x2 中文]');
			expect(Array.from(el.querySelectorAll('[data-pakki-editor-mfm]'), node => node.textContent)).toEqual(['星\u00a0星', '中文']);
			expect(editor.selectionStart).toBe(editor.value.length);
			const paste = new window.Event('paste', { bubbles: true, cancelable: true });
			Object.defineProperty(paste, 'clipboardData', { value: { getData: () => typed } });
			await act(async () => { el.dispatchEvent(paste); });
			expect(serializeEditorDom(el)).toBe(first + '$[x2 中文]' + typed);
		});

		it('reveals only the tapped source, keeps adjacent animations mounted and preserves undo and copy offsets', async () => {
			const ref = createRef<PakkiPostFormEmojiEditorHandle>();
			const prefix = '🌸 :blobcat: ';
			const raw = '$[spin 你]';
			const value = prefix + raw + raw;
			await act(async () => {
				root.render(h(PakkiPostFormEmojiEditor, { ref, value }));
			});
			const editor = ref.current!;
			const el = editor.element!;
			const formats = () => el.querySelectorAll<HTMLElement>('[data-pakki-editor-mfm]');
			const first = formats()[0]!;
			expect(formats()).toHaveLength(2);
			expect(first.textContent).toBe('你');
			await act(async () => { clickElement(formats()[1]!); });
			expect(formats()).toHaveLength(1);
			expect(formats()[0]).toBe(first);
			expect(el.textContent).toContain(raw);
			expect(editor.selectionStart).toBe(value.length - 1);
			await act(async () => { editor.insertText('们'); });
			expect(serializeEditorDom(el)).toBe(prefix + raw + '$[spin 你们]');
			await act(async () => {
				el.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, key: 'z', ctrlKey: true }));
			});
			expect(serializeEditorDom(el)).toBe(value);
			await act(async () => { editor.setSelectionRange(prefix.length, value.length); });
			expect(formats()).toHaveLength(2);
			const setData = vi.fn();
			const copy = new window.Event('copy', { bubbles: true, cancelable: true });
			Object.defineProperty(copy, 'clipboardData', { value: { setData } });
			el.dispatchEvent(copy);
			expect(setData).toHaveBeenCalledWith('text/plain', raw + raw);
			await act(async () => { editor.setSelectionRange(value.length, value.length); });
			const backspace = new window.InputEvent('beforeinput', {
				bubbles: true, cancelable: true, inputType: 'deleteContentBackward',
			});
			await act(async () => { el.dispatchEvent(backspace); });
			expect(backspace.defaultPrevented).toBe(true);
			expect(editor.selectionStart).toBe(value.length - 1);
			expect(formats()).toHaveLength(1);
			await act(async () => { el.blur(); });
			expect(formats()).toHaveLength(2);
			expect(formats()[0]).toBe(first);
			expect(serializeEditorDom(el)).toBe(value);
		});

		it('keeps the raw source stable throughout composition until the caret exits the formatting', async () => {
			const ref = createRef<PakkiPostFormEmojiEditorHandle>();
			const onChange = vi.fn();
			await act(async () => {
				root.render(h(PakkiPostFormEmojiEditor, { ref, value: '**中文**', onChange }));
			});
			const editor = ref.current!;
			const el = editor.element!;
			await act(async () => { clickElement(el.querySelector('[data-pakki-editor-mfm]')!); });
			expect(editor.selectionStart).toBe(4);
			await act(async () => {
				el.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }));
				el.firstChild!.textContent = '**中文输入**';
				window.getSelection()!.collapse(el.firstChild, 6);
				el.dispatchEvent(new window.InputEvent('input', { bubbles: true, isComposing: true }));
			});
			expect(onChange).not.toHaveBeenCalled();
			expect(el.textContent).toBe('**中文输入**');
			await act(async () => {
				el.dispatchEvent(new window.CompositionEvent('compositionend', { bubbles: true, data: '输入' }));
			});
			expect(onChange).toHaveBeenLastCalledWith('**中文输入**');
			expect(el.textContent).toBe('**中文输入**');
			await act(async () => { editor.setSelectionRange(8, 8); });
			expect(el.textContent).toBe('中文输入');
			expect(serializeEditorDom(el)).toBe('**中文输入**');
		});

		it('round-trips :emoji: tokens into DOM pills, supports insertTextAtCaret, and enforces IME composition guard', async () => {
			expect(tokenizePostFormText('Hi :blobcat: there', (name) => name === 'blobcat')).toEqual([
				{ type: 'text', value: 'Hi ', start: 0, end: 3 },
				{ type: 'emoji', name: 'blobcat', raw: ':blobcat:', start: 3, end: 12 },
				{ type: 'text', value: ' there', start: 12, end: 18 },
			]);

			const editorRef = createRef<PakkiPostFormEmojiEditorHandle>();
			const onChange = vi.fn();
			const onImeTextLengthChange = vi.fn();

			await act(async () => {
				root.render(h(PakkiPostFormEmojiEditor, {
					ref: editorRef,
					value: 'Hi :blobcat:!',
					dataTestId: 'emoji-editor',
					onChange,
					onImeTextLengthChange,
				}));
			});

			const el = hostContainer.querySelector('[data-testid="emoji-editor"]') as HTMLDivElement;
			expect(el).not.toBeNull();
			const pillImg = el.querySelector('img[data-emoji=":blobcat:"]') as HTMLImageElement;
			expect(pillImg).not.toBeNull();
			expect(editorRef.current?.value).toBe('Hi :blobcat:!');

			// Insert text at caret
			await act(async () => {
				editorRef.current?.setSelectionRange(13, 13);
				editorRef.current?.insertTextAtCaret(' yay');
			});
			expect(onChange).toHaveBeenCalledWith('Hi :blobcat:! yay');

			// IME composition guard tracks uncommitted text length and blocks premature parent reset
			await act(async () => {
				const compStart = new window.CompositionEvent('compositionstart', { bubbles: true });
				el.dispatchEvent(compStart);
				const compUpdate = new window.CompositionEvent('compositionupdate', { bubbles: true });
				Object.defineProperty(compUpdate, 'data', { value: 'にほん' });
				el.dispatchEvent(compUpdate);
			});
			expect(onImeTextLengthChange).toHaveBeenCalledWith(3);

			const callsBeforeEnd = onChange.mock.calls.length;
			await act(async () => {
				el.appendChild(window.document.createTextNode('にほん'));
				el.dispatchEvent(new window.InputEvent('input', { bubbles: true, data: 'にほん', isComposing: true }));
			});
			expect(onChange.mock.calls.length).toBe(callsBeforeEnd);

			await act(async () => {
				const compEnd = new window.CompositionEvent('compositionend', { bubbles: true });
				Object.defineProperty(compEnd, 'data', { value: '日本' });
				el.dispatchEvent(compEnd);
			});
			expect(onImeTextLengthChange).toHaveBeenLastCalledWith(0);
			expect(onChange).toHaveBeenLastCalledWith(expect.stringContaining(':blobcat:'));
		});

		it('preserves pending caret position on focused value update during reconciliation', async () => {
			const editorRef = createRef<PakkiPostFormEmojiEditorHandle>();
			const onChange = vi.fn();

			await act(async () => {
				root.render(h(PakkiPostFormEmojiEditor, {
					ref: editorRef,
					value: 'hi @alice@exam',
					dataTestId: 'emoji-editor-caret',
					onChange,
				}));
			});

			const el = hostContainer.querySelector('[data-testid="emoji-editor-caret"]') as HTMLDivElement;
			el.focus();
			expect(window.document.activeElement).toBe(el);

			act(() => {
				editorRef.current?.setSelectionRange(22, 22);
			});

			await act(async () => {
				root.render(h(PakkiPostFormEmojiEditor, {
					ref: editorRef,
					value: 'hi @alice@example.com ',
					dataTestId: 'emoji-editor-caret',
					onChange,
				}));
			});

			expect(editorRef.current?.value).toBe('hi @alice@example.com ');
			expect(editorRef.current?.selectionStart).toBe(22);
			expect(editorRef.current?.selectionEnd).toBe(22);
		});

		it('expands only the clicked adjacent emoji, keeps copy and submit text exact, and collapses on exit or blur', async () => {
			vi.useFakeTimers();
			setPakkiEmojiPickerRuntime({
				customEmojis: [
					{ name: 'blobcat', url: 'https://example.com/emoji/blobcat.png', category: 'Custom', aliases: ['cat'] },
					{ name: 'party_parrot', url: 'https://example.com/emoji/party_parrot.png', category: 'Custom', aliases: ['party'] },
				],
			});
			const initialText = ':blobcat::party_parrot:';
			await act(async () => {
				root.render(h(PakkiPostFormProvider, { value: { renderEmojiInPostForm: true } }, h(PakkiPostForm, { initialText })));
			});

			const el = hostContainer.querySelector<HTMLDivElement>('[data-testid="post-form-text"]')!;
			const initialImgs = Array.from(el.querySelectorAll<HTMLImageElement>('img[data-emoji]'));
			expect(initialImgs).toHaveLength(2);
			const firstImg = initialImgs[0]!;
			const secondImg = initialImgs[1]!;

			await act(async () => {
				firstImg.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
				clickElement(firstImg);
			});

			expect(window.document.activeElement).toBe(el);
			expect(window.document.querySelector('[data-pakki-autocomplete]')).toBeNull();
			const afterFirstClickImgs = Array.from(el.querySelectorAll<HTMLImageElement>('img[data-emoji]'));
			expect(afterFirstClickImgs).toHaveLength(1);
			expect(afterFirstClickImgs[0]).toBe(secondImg);
			expect(el.textContent).toBe(':blobcat:');
			expect(serializeEditorDom(el)).toBe(initialText);
			expect(getDomSelectionOffsets(el, window.getSelection())).toEqual({
				start: ':blobcat'.length,
				end: ':blobcat'.length,
			});

			const selectAll = window.document.createRange();
			selectAll.selectNodeContents(el);
			const selection = window.getSelection()!;
			selection.removeAllRanges();
			selection.addRange(selectAll);
			const setData = vi.fn();
			const copy = new window.Event('copy', { bubbles: true, cancelable: true });
			Object.defineProperty(copy, 'clipboardData', { value: { setData } });
			el.dispatchEvent(copy);
			expect(setData).toHaveBeenCalledWith('text/plain', initialText);

			await act(async () => {
				secondImg.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
				clickElement(secondImg);
			});
			expect(el.querySelectorAll('img[data-emoji]')).toHaveLength(1);
			expect(el.querySelector('img[data-emoji=":blobcat:"]')).not.toBeNull();
			expect(el.textContent).toBe(':party_parrot:');
			expect(getDomSelectionOffsets(el, window.getSelection())).toEqual({
				start: ':blobcat::party_parrot'.length,
				end: ':blobcat::party_parrot'.length,
			});

			const collapsedPos = resolveDomPositionFromOffset(el, ':blobcat:'.length);
			const boundaryRange = window.document.createRange();
			boundaryRange.setStart(collapsedPos.node, collapsedPos.offset);
			boundaryRange.setEnd(collapsedPos.node, collapsedPos.offset);
			await act(async () => {
				selection.removeAllRanges();
				selection.addRange(boundaryRange);
				window.document.dispatchEvent(new window.Event('selectionchange'));
			});
			expect(el.querySelectorAll('img[data-emoji]')).toHaveLength(2);

			const reExpanded = el.querySelector<HTMLImageElement>('img[data-emoji=":blobcat:"]')!;
			await act(async () => {
				reExpanded.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
				clickElement(reExpanded);
			});
			expect(el.querySelectorAll('img[data-emoji]')).toHaveLength(1);
			await act(async () => { el.blur(); });
			expect(el.querySelectorAll('img[data-emoji]')).toHaveLength(2);

			await act(async () => { clickElement(hostContainer.querySelector('[data-testid="post-form-submit"]')!); });
			await flushTimers();
			expect(apiMock).toHaveBeenCalledWith('notes/create', expect.objectContaining({ text: initialText }), undefined);
		});

		it('collapses expanded emoji on ArrowLeft, ArrowRight, outer range selection, and restores caret on blur then focus', async () => {
			const editorRef = createRef<PakkiPostFormEmojiEditorHandle>();
			const value = 'a :blobcat: b';
			await act(async () => {
				root.render(h(PakkiPostFormEmojiEditor, { ref: editorRef, value }));
			});

			const el = editorRef.current!.element!;
			const img = () => el.querySelector<HTMLImageElement>('img[data-emoji=":blobcat:"]');
			const setCaret = async (start: number, end = start) => {
				const sp = resolveDomPositionFromOffset(el, start);
				const ep = resolveDomPositionFromOffset(el, end);
				const r = window.document.createRange();
				r.setStart(sp.node, sp.offset);
				r.setEnd(ep.node, ep.offset);
				await act(async () => {
					const s = window.getSelection()!;
					s.removeAllRanges();
					s.addRange(r);
					window.document.dispatchEvent(new window.Event('selectionchange'));
				});
			};

			await act(async () => {
				img()!.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
				clickElement(img()!);
			});
			expect(img()).toBeNull();
			await act(async () => {
				el.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
			});
			await setCaret('a :blobcat:'.length);
			await act(async () => {
				el.dispatchEvent(new window.KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }));
			});
			expect(img()).not.toBeNull();

			await act(async () => {
				img()!.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
				clickElement(img()!);
			});
			expect(img()).toBeNull();
			await act(async () => {
				el.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
			});
			await setCaret(2);
			await act(async () => {
				el.dispatchEvent(new window.KeyboardEvent('keyup', { key: 'ArrowLeft', bubbles: true }));
			});
			expect(img()).not.toBeNull();

			await act(async () => {
				img()!.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
				clickElement(img()!);
			});
			expect(img()).toBeNull();
			await setCaret(0, value.length);
			expect(img()).not.toBeNull();

			await act(async () => {
				img()!.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
				clickElement(img()!);
			});
			expect(img()).toBeNull();
			await act(async () => { el.blur(); });
			expect(img()).not.toBeNull();
			await act(async () => { el.focus(); });
			expect(img()).toBeNull();
			expect(editorRef.current?.selectionStart).toBe('a :blobcat'.length);
		});

		it('re-renders edited valid custom emoji, preserves invalid plain text, and protects IME composition inside shortcode', async () => {
			setPakkiEmojiPickerRuntime({
				customEmojis: [
					{ name: 'blobcat', url: 'https://example.com/emoji/blobcat.png', category: 'Custom', aliases: ['cat'] },
					{ name: 'party_parrot', url: 'https://example.com/emoji/party_parrot.png', category: 'Custom', aliases: ['party'] },
				],
			});
			const editorRef = createRef<PakkiPostFormEmojiEditorHandle>();
			const onChange = vi.fn();
			await act(async () => {
				root.render(h(PakkiPostFormEmojiEditor, { ref: editorRef, value: ':blobcat:', onChange }));
			});

			const el = editorRef.current!.element!;
			await act(async () => {
				const img = el.querySelector<HTMLImageElement>('img[data-emoji=":blobcat:"]')!;
				img.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
				clickElement(img);
			});

			await act(async () => {
				(el.firstChild as Text).data = ':party_parrot:';
				window.getSelection()!.collapse(el.firstChild, ':party_parrot'.length);
				el.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertText', data: 't' }));
			});
			expect(onChange).toHaveBeenLastCalledWith(':party_parrot:');
			expect(el.querySelectorAll('img[data-emoji]')).toHaveLength(0);

			await act(async () => { el.blur(); });
			expect(el.querySelector('img[data-emoji=":party_parrot:"]')).not.toBeNull();

			await act(async () => {
				const img = el.querySelector<HTMLImageElement>('img[data-emoji=":party_parrot:"]')!;
				img.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
				clickElement(img);
			});

			await act(async () => {
				el.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }));
				window.getSelection()!.collapse(el.firstChild, ':party_parrot:'.length);
				window.document.dispatchEvent(new window.Event('selectionchange'));
				el.dispatchEvent(new window.InputEvent('input', { bubbles: true, isComposing: true }));
			});
			expect(el.querySelectorAll('img[data-emoji]')).toHaveLength(0);

			await act(async () => {
				el.dispatchEvent(new window.CompositionEvent('compositionend', { bubbles: true, data: '' }));
			});
			expect(el.querySelector('img[data-emoji=":party_parrot:"]')).not.toBeNull();

			await act(async () => {
				const img = el.querySelector<HTMLImageElement>('img[data-emoji=":party_parrot:"]')!;
				img.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
				clickElement(img);
			});
			await act(async () => {
				(el.firstChild as Text).data = 'invalid_code';
				window.getSelection()!.collapse(el.firstChild, 4);
				el.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
				el.blur();
			});
			expect(onChange).toHaveBeenLastCalledWith('invalid_code');
			expect(el.querySelectorAll('img[data-emoji]')).toHaveLength(0);
			expect(el.textContent).toBe('invalid_code');
		});

		it('collaborates with emoji autocomplete inside PakkiPostFormDialog without leaving a dangling colon', async () => {
			setPakkiEmojiPickerRuntime({
				customEmojis: [
					{ name: 'blobcat', url: 'https://example.com/emoji/blobcat.png', category: 'Custom', aliases: ['cat'] },
					{ name: 'party_parrot', url: 'https://example.com/emoji/party_parrot.png', category: 'Custom', aliases: ['party'] },
				],
			});
			await act(async () => {
				root.render(h(PakkiPostFormProvider, {
					value: { renderEmojiInPostForm: true, emojiAutoSpacing: false },
				}, h(PakkiPostFormDialog, { initialText: ':blobcat::blobcat:' })));
			});

			const el = window.document.querySelector<HTMLDivElement>('[data-testid="post-form-text"]')!;
			const firstImg = el.querySelector<HTMLImageElement>('img[data-emoji=":blobcat:"]')!;
			await act(async () => {
				firstImg.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
				clickElement(firstImg);
			});
			expect(window.document.querySelector('[data-pakki-autocomplete]')).toBeNull();

			await act(async () => {
				(el.firstChild as Text).data = ':part:';
				window.getSelection()!.collapse(el.firstChild, ':part'.length);
				el.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertText', data: 't' }));
			});
			const option = Array.from(window.document.querySelectorAll<HTMLElement>('[data-pakki-autocomplete="emoji"] [role="option"]'))
				.find(item => item.textContent?.includes('party_parrot'));
			expect(option).toBeDefined();

			await act(async () => {
				option!.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
				clickElement(option!);
			});
			expect(serializeEditorDom(el)).toBe(':party_parrot::blobcat:');
			const imgs = Array.from(el.querySelectorAll<HTMLImageElement>('img[data-emoji]'));
			expect(imgs.map(item => item.getAttribute('data-emoji'))).toEqual([':party_parrot:', ':blobcat:']);
		});
	});

	describe('PakkiNoteDraftsDialog', () => {
		it('lists drafts vs scheduled tabs, restores a draft, cancels schedule, and confirms deletion', async () => {
			vi.useFakeTimers();
			const drafts = [
				{
					id: 'draft-1',
					createdAt: '2025-02-01T12:00:00.000Z',
					updatedAt: '2025-02-01T12:00:00.000Z',
					scheduledAt: null,
					isActuallyScheduled: false,
					userId: 'user-self',
					user: createMockUser(),
					text: 'Saved draft body',
					cw: null,
					visibility: 'public',
					localOnly: false,
					reactionAcceptance: null,
					visibleUserIds: [],
					poll: null,
					files: [],
					fileIds: [],
					replyId: null,
					renoteId: null,
					reply: null,
					renote: null,
					channelId: null,
					channel: null,
					hashtag: null,
				},
			];
			const scheduled = [
				{
					id: 'sched-1',
					createdAt: '2025-02-01T12:00:00.000Z',
					updatedAt: '2025-02-01T12:00:00.000Z',
					scheduledAt: 1_893_456_000_000,
					isActuallyScheduled: true,
					userId: 'user-self',
					user: createMockUser(),
					text: 'Scheduled note body',
					cw: null,
					visibility: 'home',
					localOnly: false,
					reactionAcceptance: null,
					visibleUserIds: [],
					poll: null,
					files: [],
					fileIds: [],
					replyId: null,
					renoteId: null,
					reply: null,
					renote: null,
					channelId: null,
					channel: null,
					hashtag: null,
				},
			];

			apiMock.mockImplementation(async (endpoint: string, params?: Record<string, unknown>) => {
				if (endpoint === 'notes/drafts/list') {
					return params?.scheduled ? scheduled : drafts;
				}
				if (endpoint === 'notes/drafts/count') {
					return 1;
				}
				if (endpoint === 'notes/drafts/delete') {
					return undefined;
				}
				if (endpoint === 'notes/drafts/update') {
					return undefined;
				}
				return null;
			});

			const onRestore = vi.fn();
			const onCancel = vi.fn();
			const onDeleted = vi.fn();
			const onClosed = vi.fn();

			await act(async () => {
				root.render(h(PakkiNoteDraftsDialog, {
					onRestore,
					onCancel,
					onDeleted,
					onClosed,
				}));
			});
			await flushTimers();

			expect(apiMock).toHaveBeenCalledWith(
				'notes/drafts/list',
				expect.objectContaining({ scheduled: false }),
				undefined,
			);
			expect(window.document.body.textContent).toContain('Saved draft body');

			// Delete confirmation on draft
			const deleteBtn = window.document.body.querySelector('button[aria-label="Delete"]') as HTMLButtonElement | null;
			expect(deleteBtn).not.toBeNull();
			await act(async () => {
				clickElement(deleteBtn!);
			});
			await flushTimers();
			expect(window.document.body.textContent).toContain('Delete draft?');
			const confirmDelete = window.document.querySelector('[data-testid="modal-dialog-ok"]')
				?? findButtonByText(window.document.body, 'OK');
			expect(confirmDelete).not.toBeNull();
			await act(async () => {
				clickElement(confirmDelete!);
			});
			await flushTimers();
			expect(apiMock).toHaveBeenCalledWith('notes/drafts/delete', { draftId: 'draft-1' }, undefined);
			expect(onDeleted).toHaveBeenCalledWith('draft-1');

			// Switch to Scheduled tab
			const scheduledTab = findButtonByText(window.document.body, 'Scheduled');
			expect(scheduledTab).not.toBeNull();
			await act(async () => {
				scheduledTab!.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
				clickElement(scheduledTab!);
			});
			await flushTimers();
			expect(apiMock).toHaveBeenCalledWith(
				'notes/drafts/list',
				expect.objectContaining({ scheduled: true }),
				undefined,
			);
			expect(window.document.body.textContent).toContain('Scheduled note body');

			// Cancel schedule calls notes/drafts/update
			const cancelScheduleBtn = findButtonByText(window.document.body, 'Cancel');
			expect(cancelScheduleBtn).not.toBeNull();
			await act(async () => {
				clickElement(cancelScheduleBtn!);
			});
			await flushTimers();
			expect(apiMock).toHaveBeenCalledWith(
				'notes/drafts/update',
				{
					draftId: 'sched-1',
					isActuallyScheduled: false,
					scheduledAt: null,
				},
				undefined,
			);

			// Switch back to Drafts tab and click Restore -> calls onRestore(draft)
			const draftsTab = findButtonByText(window.document.body, 'Drafts');
			expect(draftsTab).not.toBeNull();
			await act(async () => {
				draftsTab!.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
				clickElement(draftsTab!);
			});
			await flushTimers();

			const restoreBtn = findButtonByText(window.document.body, 'Restore');
			expect(restoreBtn).not.toBeNull();
			await act(async () => {
				clickElement(restoreBtn!);
			});
			expect(onRestore).toHaveBeenCalledWith(expect.objectContaining({ id: 'draft-1' }));
		});
	});

	describe('PakkiPostFormAttaches', () => {
		it('supports file attachment actions', async () => {
			vi.useFakeTimers();
			const file = createMockDriveFile({ id: 'file-attach-1', name: 'cat.png' });
			const onChangeSensitive = vi.fn();
			const onDetach = vi.fn();

			await act(async () => {
				root.render(h(PakkiPostFormAttaches, {
					files: [file],
					onChangeSensitive,
					onDetach,
				}));
			});

			const fileCard = hostContainer.querySelector('[data-file-id="file-attach-1"]') as HTMLElement;
			expect(fileCard).not.toBeNull();
			await act(async () => {
				clickElement(fileCard);
			});
			await flushTimers();

			const markSensitive = findButtonByText(window.document.body, 'Mark sensitive');
			expect(markSensitive).not.toBeNull();
			await act(async () => {
				clickElement(markSensitive!);
			});
			await flushTimers();
			expect(onChangeSensitive).toHaveBeenCalledWith(file, true);
		});
	});

	describe('server draft lifecycle', () => {
		let form: ReturnType<typeof usePakkiPostFormState>;
		let save: () => void;
		let restore: (draft: Misskey.entities.NoteDraft) => void;
		const onPosted = vi.fn();

		beforeEach(async () => {
			onPosted.mockClear();
			vi.spyOn(menus, 'openPostFormOtherSettingsMenu').mockImplementation(params => { save = params.onSaveServerDraft; });
			vi.spyOn(menus, 'openPostFormAccountMenu').mockImplementation(async params => { restore = params.onRestoreServerDraft; });

			function Form() {
				form = usePakkiPostFormState({ initialText: 'draft', autofocus: false, onPosted }, null);
				return null;
			}

			await act(async () => { root.render(h(Form)); });
			form.showOtherSettings();
		});

		afterEach(() => { vi.restoreAllMocks(); });

		it('serializes saves and updates the existing server draft', async () => {
			await act(async () => { save(); save(); });
			await act(async () => { form.setText('new version'); });
			await act(async () => { save(); });
			expect(apiMock.mock.calls.filter(([endpoint]) => endpoint === 'notes/drafts/create')).toHaveLength(1);
			expect(apiMock).toHaveBeenCalledWith('notes/drafts/update', expect.objectContaining({ draftId: 'draft-created', text: 'new version' }), undefined);
		});

		it('keeps the content and allows retry when scheduling fails', async () => {
			const alert = vi.spyOn(overlays, 'pakkiAlert').mockResolvedValue();
			await act(async () => { form.setScheduledAt(Date.now() + 86400000); });
			apiMock.mockRejectedValueOnce(new Error('offline'));
			await act(async () => { await form.post(); });
			expect(alert).toHaveBeenCalledWith({ type: 'error', text: 'offline' });
			expect(form.text).toBe('draft');
			expect(form.posting).toBe(false);
			expect(onPosted).not.toHaveBeenCalled();
			await act(async () => { await form.post(); });
			expect(onPosted).toHaveBeenCalledTimes(1);
		});

		it('attaches each uploaded file only once when scheduling a post', async () => {
			await act(async () => { form.setScheduledAt(Date.now() + 86400000); });
			const uploaded = createMockDriveFile({ id: 'same-file' });
			vi.spyOn(form.uploader, 'getItems').mockReturnValue([
				createMockUploadItem({ id: 'first', uploading: false, uploaded }),
				createMockUploadItem({ id: 'second', uploading: false, uploaded }),
			]);
			await act(async () => { await form.post(); });
			expect(apiMock).toHaveBeenCalledWith('notes/drafts/create', expect.objectContaining({
				isActuallyScheduled: true,
				fileIds: ['same-file'],
			}), undefined);
		});

		it('detaches a restored schedule before the next post', async () => {
			await act(async () => { await form.openAccountMenu(); });
			await act(async () => { restore({ id: 'D', visibility: 'public', text: 'scheduled content' } as Misskey.entities.NoteDraft); });
			await act(async () => { form.setScheduledAt(Date.now() + 86400000); });
			await act(async () => { await form.post(); });
			expect(apiMock).toHaveBeenCalledWith('notes/drafts/update', expect.objectContaining({ draftId: 'D', isActuallyScheduled: true }), undefined);
			expect(onPosted).toHaveBeenCalledTimes(1);
			await act(async () => { form.setText('unrelated'); });
			await act(async () => { await form.post(); });
			expect(apiMock).toHaveBeenCalledWith('notes/create', expect.objectContaining({ text: 'unrelated' }), undefined);
			expect(apiMock.mock.calls.some(([endpoint]) => endpoint === 'notes/drafts/delete')).toBe(false);
		});

		it('uploads pending local files before saving a server draft and omits disabled hashtags', async () => {
			const uploaded = createMockDriveFile({ id: 'draft-uploaded-file', name: 'hello.txt' });
			const uploadFile = vi.fn(async () => uploaded);
			setPakkiApiRuntime({
				request: ((endpoint, params, signal) => apiMock(endpoint, params, signal)) as PakkiApiRuntime['request'],
				requestGet: ((endpoint, params, signal) => apiMock(endpoint, params, signal)) as PakkiApiRuntime['requestGet'],
				connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
				subscribeNote: () => () => {},
				uploadFile,
			});

			await act(async () => {
				form.setText('');
				form.uploader.addFiles([new window.File(['hello'], 'hello.txt', { type: 'text/plain' })]);
				form.setWithHashtags(true);
				form.setHashtags('oldtag');
			});
			await act(async () => {
				form.setWithHashtags(false);
			});
			form.showOtherSettings();
			expect(menus.openPostFormOtherSettingsMenu).toHaveBeenLastCalledWith(expect.objectContaining({ canSaveAsServerDraft: true }));
			await act(async () => { await save(); });

			expect(uploadFile).toHaveBeenCalledTimes(1);
			expect(apiMock).toHaveBeenCalledWith('notes/drafts/create', expect.objectContaining({
				fileIds: ['draft-uploaded-file'],
				hashtag: '',
			}), undefined);
		});

		it('isolates reply and renote drafts per account and preserves offline specified recipients', async () => {
			vi.useFakeTimers();
			try {
				const target = {
					id: 'thread-1',
					user: createMockUser({ id: 'bob', username: 'bob', name: 'Bob' }),
					userId: 'bob',
					visibility: 'public',
					createdAt: '2026-01-01T00:00:00Z',
					text: 'Hello',
					reactions: {},
					reactionEmojis: {},
					files: [],
					fileIds: [],
					tags: [],
					emojis: {},
				} as unknown as Misskey.entities.Note;

				let latest!: ReturnType<typeof usePakkiPostFormState>;

				function Holder(props: Parameters<typeof usePakkiPostFormState>[0]) {
					latest = usePakkiPostFormState(props, null);
					return null;
				}

				for (const kind of ['reply', 'renote'] as const) {
					await act(async () => {
						setPakkiPostFormRuntime({ currentUser: createMockUser({ id: 'alice', username: 'alice', name: 'Alice' }) });
						root.render(h(Holder, { [kind]: target, autofocus: false }));
					});
					await act(async () => { latest.setText(`Alice ${kind}`); });
					await act(async () => { await vi.advanceTimersByTimeAsync(500); });
					await act(async () => { root.render(null); });

					await act(async () => {
						setPakkiPostFormRuntime({ currentUser: createMockUser({ id: 'carol', username: 'carol', name: 'Carol' }) });
						root.render(h(Holder, { [kind]: target, autofocus: false }));
					});
					expect(latest.text).not.toBe(`Alice ${kind}`);
					await act(async () => { root.render(null); });
				}

				await act(async () => {
					setPakkiPostFormRuntime({ currentUser: createMockUser({ id: 'alice', username: 'alice', name: 'Alice' }) });
					root.render(h(Holder, {
						initialVisibility: 'specified',
						initialVisibleUsers: [createMockUser({ id: 'bob', username: 'bob', name: 'Bob' })],
						autofocus: false,
					}));
				});
				await act(async () => { latest.setText('Offline DM draft'); });
				await act(async () => { await vi.advanceTimersByTimeAsync(500); });
				await act(async () => { root.render(null); });

				apiMock.mockRejectedValueOnce(new TypeError('offline'));
				await act(async () => { root.render(h(Holder, { autofocus: false })); });
				await act(async () => { await vi.advanceTimersByTimeAsync(500); });
				await act(async () => { root.render(null); });

				const drafts = pakkiStorage.getJson<Record<string, { data: { visibleUserIds?: string[] } }>>('drafts');
				expect(drafts?.['note:alice']?.data.visibleUserIds).toEqual(['bob']);
			} finally {
				vi.useRealTimers();
			}
		});

		it('evicts expendable caches on draft save and notifies without deleting existing drafts when quota remains full', async () => {
			vi.useFakeTimers();
			try {
				window.localStorage.setItem('idbfallback::emojis', 'x'.repeat(2000));
				pakkiStorage.setJson('drafts', {
					'reply:alice:existing': {
						updatedAt: '2026-12-26T00:00:00.000Z',
						data: {
							text: 'Existing important draft',
							useCw: false,
							cw: null,
							visibility: 'public',
							localOnly: false,
							files: [],
							poll: null,
							quoteId: null,
							reactionAcceptance: null,
							scheduledAt: null,
						},
					},
				});
				const preservedRaw = window.localStorage.getItem('drafts');

				let latest!: ReturnType<typeof usePakkiPostFormState>;

				function Holder(props: Parameters<typeof usePakkiPostFormState>[0]) {
					latest = usePakkiPostFormState(props, null);
					return null;
				}

				const setItemSpy = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
					throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
				});

				await act(async () => {
					setPakkiPostFormRuntime({ currentUser: createMockUser({ id: 'alice', username: 'alice', name: 'Alice' }) });
					root.render(h(Holder, { autofocus: false }));
				});
				await act(async () => { latest.setText('New draft while full'); });
				await act(async () => { await vi.advanceTimersByTimeAsync(500); });

				expect(window.localStorage.getItem('idbfallback::emojis')).toBeNull();
				expect(window.localStorage.getItem('drafts')).toBe(preservedRaw);
				expect(latest.text).toBe('New draft while full');
				expect(window.document.body.textContent).toContain('Cannot create any more drafts');

				setItemSpy.mockRestore();
				await act(async () => { root.render(null); });
			} finally {
				vi.useRealTimers();
			}
		});
	});

	describe('PakkiPostForm, PakkiPostFormDialog & pakkiPost', () => {
		it('keeps the same draft, selection and audience when entering and leaving full screen', async () => {
			const closed = vi.fn();
			await act(async () => {
				root.render(h(PakkiPostFormDialog, {
					initialText: 'An unfinished draft',
					initialVisibility: 'home',
					initialLocalOnly: true,
					onClosed: closed,
				}));
			});
			const dialog = window.document.querySelector<HTMLElement>('[data-pakki-compose-dialog]')!;
			const text = dialog.querySelector<HTMLTextAreaElement>('[data-testid="post-form-text"]')!;
			const toggle = dialog.querySelector<HTMLButtonElement>('[data-testid="post-form-fullscreen-toggle"]')!;
			const visibility = dialog.querySelector<HTMLButtonElement>('[data-testid="post-form-visibility"]')!;
			expect(dialog.querySelector('.ti-rocket, .ti-rocket-off, [data-testid="post-form-local-only"]')).toBeNull();
			expect(visibility.textContent).toContain(pakkiI18n.ts._visibility.disableFederation);
			text.setSelectionRange(3, 8);
			await act(async () => { clickElement(toggle); });
			expect(dialog.hasAttribute('data-pakki-fullscreen')).toBe(true);
			expect(toggle.getAttribute('aria-pressed')).toBe('true');
			await act(async () => {
				text.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
			});
			expect(dialog.hasAttribute('data-pakki-fullscreen')).toBe(false);
			expect(toggle.getAttribute('aria-pressed')).toBe('false');
			expect(dialog.querySelector('[data-testid="post-form-text"]')).toBe(text);
			expect([text.value, text.selectionStart, text.selectionEnd]).toEqual(['An unfinished draft', 3, 8]);
			expect(visibility.textContent).toContain(pakkiI18n.ts._visibility.disableFederation);
			await act(async () => { clickElement(toggle); });
			await act(async () => { clickElement(dialog.querySelector('.ti-arrow-left')!.closest('button')!); });
			expect(dialog.hasAttribute('data-pakki-fullscreen')).toBe(false);
			expect(closed).not.toHaveBeenCalled();
		});

		it('reads card border radius before applying fullscreen layout during animated fullscreen transition', async () => {
			setPakkiMotionEnabledGetter(() => true);
			const animateCalls: Array<{ keyframes: Keyframe[] | PropertyIndexedKeyframes | null }> = [];
			const origAnimate = HTMLElement.prototype.animate;
			const origGetComputedStyle = window.getComputedStyle;
			HTMLElement.prototype.animate = vi.fn(function (this: HTMLElement, keyframes: Keyframe[] | PropertyIndexedKeyframes | null) {
				if (this.hasAttribute('data-pakki-compose-dialog')) {
					animateCalls.push({ keyframes });
				}
				return {
					playbackRate: 1,
					cancel: vi.fn(),
					reverse: vi.fn(),
					onfinish: null,
				} as unknown as Animation;
			}) as typeof HTMLElement.prototype.animate;
			vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
				const style = origGetComputedStyle.call(window, el, pseudo);
				if (el.classList.contains('_popup') && el.parentElement?.hasAttribute('data-pakki-compose-dialog')) {
					const isFs = el.parentElement.hasAttribute('data-pakki-fullscreen');
					return new Proxy(style, {
						get(target, prop, receiver) {
							if (prop === 'borderTopLeftRadius') return isFs ? '0px' : '18px';
							const value = Reflect.get(target, prop, receiver);
							return typeof value === 'function' ? value.bind(target) : value;
						},
					});
				}
				return style;
			});

			try {
				await act(async () => {
					root.render(h(PakkiPostFormDialog, { initialText: 'Radius test' }));
				});
				const dialog = window.document.querySelector<HTMLElement>('[data-pakki-compose-dialog]')!;
				const toggle = dialog.querySelector<HTMLButtonElement>('[data-testid="post-form-fullscreen-toggle"]')!;
				await act(async () => { clickElement(toggle); });

				expect(animateCalls).toHaveLength(1);
				const firstFrame = (animateCalls[0]!.keyframes as Keyframe[])[0];
				expect(String(firstFrame?.clipPath)).toContain('round 18px');
			} finally {
				HTMLElement.prototype.animate = origAnimate;
				setPakkiMotionEnabledGetter(() => false);
			}
		});

		it('autofocuses the editor synchronously on mobile FAB open so keyboard rises in sync with composer expansion', async () => {
			const fab = window.document.createElement('button');
			fab.setAttribute('data-pakki-mobile-fab', 'true');
			window.document.body.appendChild(fab);
			try {
				await act(async () => {
					root.render(h(PakkiPostFormDialog, { composeButton: fab }));
				});
				const mobileEditor = window.document.querySelector<HTMLElement>('[data-testid="post-form-text"]')!;
				expect(window.document.activeElement).toBe(mobileEditor);
			} finally {
				fab.remove();
			}
		});

		it('shares one attachment menu without a separate preview and preserves draft visibility', async () => {
			vi.useFakeTimers();
			await act(async () => {
				root.render(h(PakkiPostForm, { initialText: 'Private draft', initialVisibility: 'followers' }));
			});
			const attachButtons = hostContainer.querySelectorAll<HTMLButtonElement>('button[aria-label="Attach file"]');
			expect(attachButtons).toHaveLength(1);
			await act(async () => { clickElement(attachButtons[0]!); });
			await flushTimers();
			expect(findButtonByText(window.document.body, 'From Drive')).not.toBeNull();
			const openFilePicker = vi.spyOn(defaultPakkiDriveLaunchers, 'chooseFileFromPc').mockResolvedValue([]);
			try {
				act(() => { clickElement(findButtonByText(window.document.body, 'Upload')!); });
				expect(openFilePicker).toHaveBeenCalledWith({ multiple: true });
			} finally {
				openFilePicker.mockRestore();
			}
			await flushTimers();
			expect(hostContainer.querySelector('[data-testid="post-form-preview-toggle"], [data-pakki-note-preview]')).toBeNull();
			await act(async () => { clickElement(hostContainer.querySelector('[data-testid="post-form-more"]')!); });
			await flushTimers();
			expect(findButtonByText(window.document.body, /^Preview$/)).toBeNull();
			await act(async () => { clickElement(findButtonByText(window.document.body, 'Save to drafts')!); });
			await flushTimers();
			expect(apiMock).toHaveBeenCalledWith('notes/drafts/create', expect.objectContaining({
				text: 'Private draft', visibility: 'followers',
			}), undefined);
		});

		it('round-trips the inline draft and selection, keeping recipients, poll, CW and file metadata', async () => {
			const form = createRef<PakkiPostFormHandle>();
			const onReturn = vi.fn();
			const draft = {
				text: 'Coffee or tea?', cw: 'Drinks', useCw: true,
				visibility: 'specified' as const, localOnly: false,
				files: [createMockDriveFile()], visibleUsers: [createMockUser({ id: 'reader' })],
				poll: { choices: ['Coffee', 'Tea'], multiple: true, expiredAfter: 3600000, expiresAt: null },
				reactionAcceptance: 'likeOnly' as const, quoteId: null, scheduledAt: null, postAccount: null,
				replyTargetNote: null, renoteTargetNote: null, targetChannel: null, serverDraftId: null,
				withHashtags: false, hashtags: '',
			};
			await act(async () => {
				root.render(h(PakkiPostFormProvider, { value: {} }, h(PakkiPostForm, {
					ref: form,
					quickCompose: { anchor: hostContainer, draft, selection: { start: 2, end: 6 }, onReturn, onPosted: vi.fn() },
				})));
			});
			const editor = hostContainer.querySelector<HTMLTextAreaElement>('[data-testid="post-form-text"]')!;
			expect([editor.selectionStart, editor.selectionEnd]).toEqual([2, 6]);
			expect(hostContainer.querySelector<HTMLInputElement>('input[type="number"]')?.value).toBe('1');
			await act(async () => { setNativeInputValue(editor, 'Tea or coffee?'); });
			editor.setSelectionRange(0, 3);
			form.current!.returnToQuickComposer();
			expect(onReturn).toHaveBeenCalledWith({ ...draft, text: 'Tea or coffee?' }, { start: 0, end: 3 });
		});

		it('submits the original syntax and ignores the legacy preview preference', async () => {
			vi.useFakeTimers();
			const initialText = '🌸 :blobcat: <b>中文</b> $[spin.speed=1s,speed=2s 你好]';
			pakkiStorage.setJson('postForm:showPreview', true);
			await act(async () => {
				root.render(h(PakkiPostFormProvider, { value: { renderEmojiInPostForm: true } },
					h(PakkiPostForm, { initialText })));
			});
			expect(hostContainer.querySelectorAll('[data-pakki-editor-mfm]')).toHaveLength(2);
			expect(hostContainer.querySelector('[data-testid="post-form-preview-toggle"], [data-pakki-note-preview]')).toBeNull();
			await act(async () => { clickElement(hostContainer.querySelector('[data-testid="post-form-submit"]')!); });
			await flushTimers();
			expect(apiMock).toHaveBeenCalledWith('notes/create', expect.objectContaining({ text: initialText }), undefined);
		});

		it('submits notes via click and Ctrl+Enter, supports CW toggle and poll inclusion', async () => {
			vi.useFakeTimers();
			const onPosted = vi.fn();

			await act(async () => {
				root.render(h(PakkiPostFormProvider, { value: {} }, h(PakkiPostForm, {
					autofocus: true,
					onPosted,
				})));
			});

			const textarea = hostContainer.querySelector('[data-testid="post-form-text"]') as HTMLTextAreaElement;
			expect(textarea).not.toBeNull();

			// Toggle CW and fill CW text
			const cwToggle = hostContainer.querySelector('[data-testid="post-form-cw-toggle"]') as HTMLButtonElement;
			await act(async () => {
				clickElement(cwToggle);
			});
			const cwInput = hostContainer.querySelector('[data-testid="post-form-cw"]') as HTMLTextAreaElement;
			expect(cwInput).not.toBeNull();
			await act(async () => {
				setNativeInputValue(cwInput, 'Heads up');
			});

			// Toggle Poll and fill 2 choices
			const pollToggle = hostContainer.querySelector('[data-testid="post-form-poll-toggle"]') as HTMLButtonElement;
			await act(async () => {
				clickElement(pollToggle);
			});
			const pollInputs = Array.from(
				hostContainer.querySelectorAll('[data-pakki-poll-editor="true"] input[type="text"]'),
			) as HTMLInputElement[];
			await act(async () => {
				setNativeInputValue(pollInputs[0]!, 'Tabs');
				setNativeInputValue(pollInputs[1]!, 'Spaces');
			});

			// Enter note body and submit by clicking Submit button
			await act(async () => {
				setNativeInputValue(textarea, 'Hello Pakki!');
			});

			const submitBtn = hostContainer.querySelector('[data-testid="post-form-submit"]') as HTMLButtonElement;
			await act(async () => {
				clickElement(submitBtn);
			});
			await flushTimers();

			expect(apiMock).toHaveBeenCalledWith('notes/create', expect.objectContaining({
				text: 'Hello Pakki!',
				cw: 'Heads up',
				poll: expect.objectContaining({
					choices: ['Tabs', 'Spaces'],
					multiple: false,
				}),
			}), undefined);
			expect(onPosted).toHaveBeenCalledTimes(1);

			// Submit second note via Ctrl+Enter
			await act(async () => {
				setNativeInputValue(textarea, 'Quick Ctrl+Enter post');
			});
			await act(async () => {
				textarea.dispatchEvent(new window.KeyboardEvent('keydown', {
					key: 'Enter',
					ctrlKey: true,
					bubbles: true,
					cancelable: true,
				}));
			});
			await flushTimers();

			expect(apiMock).toHaveBeenCalledWith('notes/create', expect.objectContaining({
				text: 'Quick Ctrl+Enter post',
			}), undefined);
		});

		it('supports undo/clear, notSpecifiedMentionWarning -> addMissingMention, reply/quote modes, and draft saving', async () => {
			vi.useFakeTimers();
			const formRef = createRef<PakkiPostFormHandle>();
			const replyNote = createMockNote({ id: 'reply-target', text: 'Parent post' });
			const quoteNote = createMockNote({ id: 'quote-target', text: 'Quoted post' });

			// 1) Specified visibility warning + addMissingMention
			await act(async () => {
				root.render(h(PakkiPostFormProvider, { value: {} }, h(PakkiPostForm, {
					ref: formRef,
					initialVisibility: 'specified',
					initialVisibleUsers: [],
					initialText: 'Hey @bob check this',
				})));
			});
			await flushTimers();

			expect(hostContainer.textContent).toContain('@bob');
			const addMissingBtn = hostContainer.querySelector('[data-testid="add-missing-mention"]') as HTMLButtonElement;
			expect(addMissingBtn).not.toBeNull();
			await act(async () => {
				clickElement(addMissingBtn);
			});
			await flushTimers();
			expect(apiMock).toHaveBeenCalledWith('users/show', { host: null, username: 'bob' }, undefined);
			expect(hostContainer.textContent).toContain('bob');

			// 2) Clear & Undo
			const textarea = hostContainer.querySelector('[data-testid="post-form-text"]') as HTMLTextAreaElement;
			const undoClearBtn = hostContainer.querySelector('[data-testid="post-form-undo-clear"]') as HTMLButtonElement;
			expect(undoClearBtn).not.toBeNull();
			await act(async () => {
				clickElement(undoClearBtn);
			});
			expect(textarea.value).toBe('');
			await act(async () => {
				clickElement(undoClearBtn);
			});
			expect(textarea.value).toBe('Hey @bob check this');

			// 3) Save draft from more menu
			const moreBtn = hostContainer.querySelector('[data-testid="post-form-more"]') as HTMLButtonElement;
			await act(async () => {
				clickElement(moreBtn);
			});
			await flushTimers();
			const saveDraftBtn = findButtonByText(window.document.body, 'Save to drafts');
			expect(saveDraftBtn).not.toBeNull();
			await act(async () => {
				clickElement(saveDraftBtn!);
			});
			await flushTimers();
			expect(apiMock).toHaveBeenCalledWith(
				'notes/drafts/create',
				expect.objectContaining({ text: 'Hey @bob check this' }),
				undefined,
			);

			// 4) Reply mode + Quote mode
			await act(async () => {
				root.render(h(PakkiPostFormProvider, { value: {} }, h(PakkiPostForm, {
					key: 'reply-quote',
					reply: replyNote,
					renote: quoteNote,
				})));
			});
			expect(hostContainer.textContent).toContain('Parent post');
			expect(hostContainer.textContent).toContain('Quoted post');

			await act(async () => {
				setNativeInputValue(
					hostContainer.querySelector('[data-testid="post-form-text"]') as HTMLTextAreaElement,
					'Replying with quote',
				);
			});
			await act(async () => {
				clickElement(hostContainer.querySelector('[data-testid="post-form-submit"]')!);
			});
			await flushTimers();
			expect(apiMock).toHaveBeenCalledWith(
				'notes/create',
				expect.objectContaining({
					replyId: 'reply-target',
					renoteId: 'quote-target',
				}),
				undefined,
			);
		});

		it('reuses a live local draft even before mount and keeps compose shortcuts out of the text', async () => {
			await act(async () => {
				const first = pakkiPost();
				expect(pakkiPost()).toBe(first);
			});
			const form = window.document.querySelector<HTMLElement>('[data-pakki-compose-dialog]')!;
			const more = form.querySelector<HTMLButtonElement>('[data-testid="post-form-more"]')!;
			const text = form.querySelector<HTMLElement>('[data-testid="post-form-text"]')!;
			more.focus();
			const repeat = new window.KeyboardEvent('keydown', { key: 'p', bubbles: true, cancelable: true });
			act(() => { more.dispatchEvent(repeat); });
			expect(repeat.defaultPrevented).toBe(true);
			expect(window.document.activeElement).toBe(text);
			const search = new window.KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true });
			act(() => { text.dispatchEvent(search); });
			expect(search.defaultPrevented).toBe(true);
			expect(window.document.querySelectorAll('[data-pakki-compose-dialog]')).toHaveLength(1);
			act(() => { void pakkiPost({ initialText: 'separate prefill' }); });
			expect(window.document.querySelectorAll('[data-pakki-compose-dialog]')).toHaveLength(2);
		});

		it('uses the next Back to cancel a pending upload confirmation and keeps the editor on the detail page', async () => {
			vi.useFakeTimers();
			const oldState = window.history.state;
			const base = { pakkiKey: '/notes/a#1', pakkiNavIdx: 1 };
			window.history.replaceState(base, '');
			const uploader = createMockUploader([createMockUploadItem()]);
			const onClosed = vi.fn();
			try {
				await act(async () => {
					root.render(h(PakkiPostFormProvider, { value: { createUploader: () => uploader } }, h(PakkiPostFormDialog, { onClosed })));
				});
				await flushTimers();
				const back = async () => {
					await act(async () => window.history.back());
					await flushTimers(500);
				};
				await back();
				expect(window.document.body.textContent).toContain('Discard unuploaded files?');
				expect(window.history.state.pakkiOverlay).toBeDefined();
				await back();
				expect(window.document.body.textContent).not.toContain('Discard unuploaded files?');
				expect(window.document.querySelector('[data-pakki-compose-dialog]')).not.toBeNull();
				expect(onClosed).not.toHaveBeenCalled();
				expect(window.history.state.pakkiKey).toBe(base.pakkiKey);
				expect(window.history.state.pakkiOverlay).toBeDefined();
				await back();
				await act(async () => { clickElement(window.document.querySelector('[data-testid="modal-dialog-ok"]')!); });
				await flushTimers(500);
				expect(onClosed).toHaveBeenCalledOnce();
				expect(window.history.state).toEqual(base);
			} finally {
				await act(async () => { root.render(null); });
				window.history.replaceState(oldState, '');
			}
		});

		it('confirms close on PakkiPostFormDialog when staged files exist and supports pakkiPost()', async () => {
			vi.useFakeTimers();

			const mockUploader = createMockUploader([createMockUploadItem()]);
			const onClosed = vi.fn();

			await act(async () => {
				root.render(h(
					PakkiPostFormProvider,
					{ value: { createUploader: () => mockUploader } },
					h(PakkiPostFormDialog, {
						onClosed,
					}),
				));
			});
			await flushTimers();

			// Close via backdrop triggers quitInspiteOfThereAreUnuploadedFilesConfirm
			const backdrop = window.document.querySelector('[data-testid="bg"]') as HTMLElement;
			expect(backdrop).not.toBeNull();
			await act(async () => {
				clickElement(backdrop);
			});
			await flushTimers();
			expect(window.document.body.textContent).toContain('Discard unuploaded files?');

			const okBtn = window.document.querySelector('[data-testid="modal-dialog-ok"]')
				?? findButtonByText(window.document.body, 'Yes');
			expect(okBtn).not.toBeNull();
			await act(async () => {
				clickElement(okBtn!);
			});
			await flushTimers(50);
			expect(onClosed).toHaveBeenCalledTimes(1);

			await act(async () => {
				root.render(null);
			});
			await flushTimers(50);

			// Imperative pakkiPost() controller mounts and submits
			let handle: ReturnType<typeof pakkiPost> | null = null;
			await act(async () => {
				handle = pakkiPost({ initialText: 'Imperative post!' });
			});
			await flushTimers();

			const dialogSubmit = window.document.querySelector('[data-testid="post-form-submit"]') as HTMLButtonElement;
			expect(dialogSubmit).not.toBeNull();
			await act(async () => {
				clickElement(dialogSubmit);
			});
			await flushTimers(600);
			expect(apiMock).toHaveBeenCalledWith(
				'notes/create',
				expect.objectContaining({ text: 'Imperative post!' }),
				undefined,
			);
			expect(handle).not.toBeNull();
		});

		it('uploads pending items via live getItems() and attaches fileIds on the very first submit', async () => {
			vi.useFakeTimers();
			const uploadedFile = createMockDriveFile({ id: 'uploaded-first-click' });
			const liveItems: PakkiUploadItem[] = [createMockUploadItem({ uploading: false, uploaded: null })];
			const uploadSpy = vi.fn(async () => {
				liveItems[0] = { ...liveItems[0]!, uploading: false, uploaded: uploadedFile };
			});
			const uploader: PakkiUploaderController = {
				...createMockUploader(liveItems),
				getItems: () => liveItems,
				upload: uploadSpy,
			};

			await act(async () => {
				root.render(h(PakkiPostFormProvider, { value: { createUploader: () => uploader } },
					h(PakkiPostForm),
				));
			});
			await flushTimers();

			await act(async () => {
				clickElement(hostContainer.querySelector('[data-testid="post-form-submit"]')!);
			});
			await flushTimers();

			expect(uploadSpy).toHaveBeenCalledTimes(1);
			expect(apiMock).toHaveBeenCalledWith(
				'notes/create',
				expect.objectContaining({ fileIds: ['uploaded-first-click'] }),
				undefined,
			);
		});

		it('forwards selected postAccount.token to notes/create', async () => {
			vi.useFakeTimers();
			const tokenCalls: Array<{ endpoint: string; tokenOverride?: string | null }> = [];
			setPakkiApiRuntime({
				request: (async (endpoint, params, signal, tokenOverride) => {
					tokenCalls.push({ endpoint, tokenOverride });
					return await apiMock(endpoint, params, signal);
				}) as PakkiApiRuntime['request'],
				requestGet: ((endpoint, params, signal) => apiMock(endpoint, params, signal)) as PakkiApiRuntime['requestGet'],
				connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
				subscribeNote: () => () => {},
			});

			const mainUser = createMockUser({ id: 'u-main', username: 'alice', name: 'Alice' });
			const altAccount = {
				...createMockUser({ id: 'u-alt', username: 'altacct', name: 'Alt Account' }),
				token: 'alt-secret-tok',
			} as unknown as Misskey.entities.UserDetailed & { token?: string };

			await act(async () => {
				root.render(h('div', null,
					h(PakkiOverlayHost),
					h(PakkiPostFormProvider, {
						value: {
							currentUser: mainUser,
							accounts: [mainUser as unknown as Misskey.entities.UserDetailed, altAccount],
						},
					}, h(PakkiPostForm)),
				));
			});
			await flushTimers();

			const accountBtn = hostContainer.querySelector('header button img')?.closest('button');
			expect(accountBtn).not.toBeNull();
			await act(async () => {
				clickElement(accountBtn!);
			});
			await flushTimers();

			const altItem = findButtonByText(window.document.body, 'Alt Account')
				?? findButtonByText(window.document.body, 'altacct');
			expect(altItem).not.toBeNull();
			await act(async () => {
				clickElement(altItem!);
			});
			await flushTimers();

			await act(async () => {
				setNativeInputValue(
					hostContainer.querySelector('[data-testid="post-form-text"]') as HTMLTextAreaElement,
					'Posting from alt account',
				);
			});
			await act(async () => {
				clickElement(hostContainer.querySelector('[data-testid="post-form-submit"]')!);
			});
			await flushTimers();

			const createCall = tokenCalls.find((c) => c.endpoint === 'notes/create');
			expect(createCall).toEqual({ endpoint: 'notes/create', tokenOverride: 'alt-secret-tok' });
		});

		it('locks post submission against rapid double clicks before state re-renders', async () => {
			vi.useFakeTimers();
			let resolveCreate!: (val: unknown) => void;
			const baseImpl = apiMock.getMockImplementation()!;
			apiMock.mockImplementation(async (endpoint, params, signal) => {
				if (endpoint === 'notes/create') {
					return await new Promise((resolve) => {
						resolveCreate = resolve;
					});
				}
				return await baseImpl(endpoint, params, signal);
			});

			await act(async () => {
				root.render(h(PakkiPostFormProvider, { value: {} },
					h(PakkiPostForm, { initialText: 'Double submit lock test' }),
				));
			});
			await flushTimers();

			const submitBtn = hostContainer.querySelector('[data-testid="post-form-submit"]') as HTMLButtonElement;
			await act(async () => {
				clickElement(submitBtn);
				clickElement(submitBtn);
			});

			const createCalls = apiMock.mock.calls.filter(([ep]) => ep === 'notes/create');
			expect(createCalls).toHaveLength(1);

			resolveCreate({ createdNote: createMockNote({ id: 'created-lock' }) });
			await flushTimers();
		});

		it('preserves saved local draft on contextual open and resets hashtag/channel on restoreServerDraft', async () => {
			vi.useFakeTimers();
			pakkiStorage.setJson('drafts', {
				note: {
					updatedAt: '2026-01-01T00:00:00.000Z',
					data: {
						text: 'Precious saved draft',
						useCw: false,
						cw: null,
						visibility: 'public',
						localOnly: false,
						files: [],
						poll: null,
						quoteId: null,
						reactionAcceptance: null,
						scheduledAt: null,
					},
				},
			});

			await act(async () => {
				root.render(h(PakkiPostFormProvider, { value: {} },
					h(PakkiPostForm, { mention: createMockUser({ id: 'u-m', username: 'bob' }) }),
				));
			});
			await flushTimers(450);
			await act(async () => {
				root.render(null);
			});

			const preserved = pakkiStorage.getJson<Record<string, { data: { text: string } }>>('drafts');
			expect(preserved?.note?.data.text).toBe('Precious saved draft');

			pakkiStorage.setJson('postFormWithHashtags', true);
			pakkiStorage.setJson('postFormHashtags', 'oldtag');
			const baseImpl = apiMock.getMockImplementation()!;
			apiMock.mockImplementation(async (endpoint, params, signal) => {
				if (endpoint === 'notes/drafts/list') {
					return [{
						id: 'srv-draft-1',
						text: 'Restored plain draft',
						cw: null,
						visibility: 'public',
						localOnly: false,
						hashtag: '',
						files: [],
						poll: null,
						visibleUserIds: [],
						renoteId: null,
						renote: null,
						replyId: null,
						reply: null,
						reactionAcceptance: null,
						scheduledAt: null,
						channelId: null,
						channel: null,
						userId: 'u1',
						createdAt: '2026-01-01T00:00:00.000Z',
					}];
				}
				return await baseImpl(endpoint, params, signal);
			});

			await act(async () => {
				root.render(h('div', null,
					h(PakkiOverlayHost),
					h(PakkiPostFormProvider, {
						value: {
							currentUser: createMockUser({ id: 'u1', username: 'alice' }),
						},
					}, h(PakkiPostForm, {
						channel: {
							id: 'ch-1',
							name: 'General',
							color: '#86b300',
							isSensitive: false,
							allowRenoteToExternal: true,
							userId: 'u1',
						},
					})),
				));
			});
			await flushTimers();

			expect(hostContainer.querySelector('[data-testid="post-form-hashtags"]')).not.toBeNull();
			const accountBtn = hostContainer.querySelector('header button img')?.closest('button');
			expect(accountBtn).not.toBeNull();
			await act(async () => {
				clickElement(accountBtn!);
			});
			await flushTimers();

			const draftsMenuItem = findButtonByText(window.document.body, 'Drafts');
			expect(draftsMenuItem).not.toBeNull();
			await act(async () => {
				clickElement(draftsMenuItem!);
			});
			await flushTimers();

			const restoreBtn = findButtonByText(window.document.body, 'Restore');
			expect(restoreBtn).not.toBeNull();
			await act(async () => {
				clickElement(restoreBtn!);
			});
			await flushTimers();

			expect(hostContainer.querySelector('[data-testid="post-form-hashtags"]')).toBeNull();
			await act(async () => {
				clickElement(hostContainer.querySelector('[data-testid="post-form-submit"]')!);
			});
			await flushTimers();

			const createCall = apiMock.mock.calls.find(([ep]) => ep === 'notes/create');
			expect(createCall?.[1]).toEqual(expect.objectContaining({
				text: 'Restored plain draft',
				channelId: undefined,
			}));
		});

		it('detaches targetChannel and preserves private visibility when replying to a legacy specified channel note', async () => {
			vi.useFakeTimers();
			try {
			const baseImpl = apiMock.getMockImplementation()!;
			apiMock.mockImplementation(async (endpoint, params, signal) => {
				if (endpoint === 'notes/create') return { createdNote: { id: 'reply-spec-1' } };
				if (endpoint === 'users/show') return [];
				return await baseImpl(endpoint, params, signal);
			});

			const legacyChannel = {
				id: 'ch-quiet',
				name: 'Quiet Cafe',
				color: '#86b300',
				isSensitive: false,
				allowRenoteToExternal: true,
				broadcastToPublicTimeline: false,
				federationEnabled: true,
				userId: 'u1',
			};
			const legacySpecifiedNote = {
				id: 'note-spec-1',
				createdAt: '2025-01-01T00:00:00.000Z',
				userId: 'u2',
				user: createMockUser({ id: 'u2', username: 'bob', name: 'Bob' }),
				text: 'Legacy specified channel note',
				cw: null,
				visibility: 'specified',
				visibleUserIds: ['u1', 'u2'],
				localOnly: false,
				reactionAcceptance: null,
				renoteCount: 0,
				repliesCount: 0,
				reactions: {},
				reactionEmojis: {},
				fileIds: [],
				files: [],
				replyId: null,
				renoteId: null,
				channelId: legacyChannel.id,
				channel: legacyChannel,
			} as unknown as Misskey.entities.Note;

			await act(async () => {
				root.render(h(
					PakkiPostFormProvider,
					{
						value: {
							currentUser: createMockUser({ id: 'u1', username: 'alice', name: 'Alice' }),
							localHost: 'pari.cafe',
							maxNoteTextLength: 3000,
						},
					},
					h(PakkiPostForm, {
						reply: legacySpecifiedNote,
						channel: legacyChannel,
					}),
				));
			});
			await flushTimers();

			const textarea = hostContainer.querySelector('textarea') as HTMLTextAreaElement;
			await act(async () => {
				setNativeInputValue(textarea, '@bob Private reply');
			});
			await act(async () => {
				clickElement(hostContainer.querySelector('[data-testid="post-form-submit"]')!);
			});
			await flushTimers();

			const createCall = apiMock.mock.calls.find(([ep]) => ep === 'notes/create');
			expect(createCall?.[1]).toEqual(expect.objectContaining({
				replyId: 'note-spec-1',
				visibility: 'specified',
				channelId: undefined,
			}));
			} finally {
				vi.useRealTimers();
			}
		});

		it('reuses Idempotency-Key when retrying an uncertain notes/create and rotates on edit or after success', async () => {
			const keys: Array<string | undefined> = [];
			let attempt = 0;
			setPakkiApiRuntime({
				request: (async (endpoint, params, signal, _tokenOverride, options) => {
					if (endpoint === 'notes/create') {
						keys.push(options?.idempotencyKey);
						attempt += 1;
						if (attempt === 1 || attempt === 3) {
							throw new Error('Network timeout');
						}
						return { createdNote: createMockNote({ id: `c-${attempt}`, text: String(params?.text ?? '') }) };
					}
					return await apiMock(endpoint, params, signal);
				}) as PakkiApiRuntime['request'],
				requestGet: ((endpoint, params, signal) => apiMock(endpoint, params, signal)) as PakkiApiRuntime['requestGet'],
				connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
				subscribeNote: () => () => {},
			});

			await act(async () => {
				root.render(h(PakkiPostFormProvider, { value: {} }, h(PakkiPostForm)));
			});
			const textarea = hostContainer.querySelector<HTMLTextAreaElement>('[data-testid="post-form-text"]')!;
			const submitBtn = hostContainer.querySelector<HTMLButtonElement>('[data-testid="post-form-submit"]')!;

			await act(async () => { setNativeInputValue(textarea, 'flaky network post'); });
			await act(async () => { clickElement(submitBtn); });
			const errOk1 = window.document.querySelector<HTMLElement>('[data-testid="modal-dialog-ok"]');
			if (errOk1) await act(async () => { clickElement(errOk1); });

			await act(async () => { clickElement(submitBtn); });

			await act(async () => { setNativeInputValue(textarea, 'flaky network post'); });
			await act(async () => { clickElement(submitBtn); });
			const errOk2 = window.document.querySelector<HTMLElement>('[data-testid="modal-dialog-ok"]');
			if (errOk2) await act(async () => { clickElement(errOk2); });

			await act(async () => { setNativeInputValue(textarea, 'flaky network post edited'); });
			await act(async () => { clickElement(submitBtn); });

			expect(keys).toHaveLength(4);
			expect(keys[0]).toEqual(expect.any(String));
			expect(keys[1]).toBe(keys[0]);
			expect(keys[2]).toEqual(expect.any(String));
			expect(keys[2]).not.toBe(keys[0]);
			expect(keys[3]).toEqual(expect.any(String));
			expect(keys[3]).not.toBe(keys[2]);
		});

		it('hydrates specified recipients, defers attachment sensitivity edits to notes/update, and blocks empty quote edits', async () => {
			const file = createMockDriveFile({ id: 'f-edit-1', isSensitive: false, comment: 'Before' });
			const quoted = createMockNote({ id: 'q-target', text: 'Target' });
			const editableQuote = createMockNote({
				id: 'edit-quote-1',
				text: 'Initial quote commentary',
				visibility: 'specified',
				visibleUserIds: ['u-rec-1'],
				files: [file],
				fileIds: [file.id],
				renoteId: quoted.id,
				renote: quoted,
			});
			apiMock.mockImplementation(async (endpoint: string) => {
				if (endpoint === 'users/show') {
					return [createMockUser({ id: 'u-rec-1', username: 'cara', name: 'Cara' })];
				}
				if (endpoint === 'notes/update') {
					return { updatedNote: { ...editableQuote, updatedAt: '2026-04-01T00:00:00.000Z' } };
				}
				return {};
			});

			await act(async () => {
				root.render(h(
					PakkiPostFormProvider,
					{ value: { currentUser: createMockUser(), renderEmojiInPostForm: false } },
					h(PakkiPostForm, {
						initialNote: editableQuote,
						renote: quoted,
						updateMode: true,
					}),
				));
			});
			await act(async () => { await Promise.resolve(); });

			const recipients = hostContainer.querySelector('[data-pakki-recipients]');
			expect(recipients?.textContent).toContain('cara');

			const submitBtn = hostContainer.querySelector<HTMLButtonElement>('[data-testid="post-form-submit"]')!;
			expect(submitBtn.textContent).toContain(pakkiI18n.ts.save);

			const fileThumb = hostContainer.querySelector<HTMLElement>('[role="button"]');
			expect(fileThumb).not.toBeNull();
			await act(async () => { clickElement(fileThumb!); });
			const sensitiveMenuBtn = Array.from(window.document.body.querySelectorAll<HTMLButtonElement>('button'))
				.find((btn) => btn.textContent?.includes(pakkiI18n.ts.markAsSensitive));
			expect(sensitiveMenuBtn).toBeDefined();
			await act(async () => { clickElement(sensitiveMenuBtn!); });

			expect(apiMock.mock.calls.some(([ep]) => ep === 'drive/files/update')).toBe(false);
			expect(editableQuote.files?.[0]?.isSensitive).toBe(false);

			await act(async () => { clickElement(submitBtn); });
			const updateCall = apiMock.mock.calls.find(([ep]) => ep === 'notes/update');
			expect(updateCall?.[1]).toEqual(expect.objectContaining({
				noteId: 'edit-quote-1',
				fileIds: ['f-edit-1'],
				fileSensitives: [{ fileId: 'f-edit-1', isSensitive: true }],
			}));

			const textOnlyQuote = createMockNote({
				id: 'edit-quote-2',
				text: 'Only text',
				renoteId: quoted.id,
				renote: quoted,
			});
			await act(async () => {
				root.render(h(
					PakkiPostFormProvider,
					{ value: { currentUser: createMockUser(), renderEmojiInPostForm: false } },
					h(PakkiPostForm, {
						initialNote: textOnlyQuote,
						renote: quoted,
						updateMode: true,
					}),
				));
			});
			const textarea = hostContainer.querySelector<HTMLTextAreaElement>('[data-testid="post-form-text"]')!;
			await act(async () => { setNativeInputValue(textarea, '   '); });
			expect(hostContainer.querySelector<HTMLButtonElement>('[data-testid="post-form-submit"]')!.disabled).toBe(true);

			const historyNote = createMockNote({
				id: 'pakki-hist-1',
				text: 'Pakki current text',
				updatedAt: '2026-04-02T00:00:00.000Z',
				history: [
					{
						createdAt: '2026-04-01T00:00:00.000Z',
						text: 'Pakki earlier revision',
						cw: 'Earlier CW',
					},
				],
			});
			apiMock.mockImplementation(async (endpoint: string, params?: Record<string, unknown>) => {
				if (endpoint === 'notes/show') {
					expect(params).toEqual({ noteId: 'pakki-hist-1', withHistory: true });
					return historyNote;
				}
				return {};
			});

			await act(async () => {
				root.render(h(PakkiNoteEditHistoryDialog, { note: historyNote }));
			});
			await act(async () => { await Promise.resolve(); });

			const historyItems = window.document.body.querySelectorAll('[data-testid="pakki-note-edit-history-item"]');
			expect(historyItems).toHaveLength(2);
			expect(historyItems[0]?.textContent).toContain('Pakki current text');
			expect(historyItems[1]?.textContent).toContain('Earlier CW');
			expect(historyItems[1]?.textContent).not.toContain('Pakki earlier revision');
			const cwBtn = historyItems[1]?.querySelector<HTMLButtonElement>('button');
			expect(cwBtn).not.toBeNull();
			await act(async () => { clickElement(cwBtn!); });
			expect(historyItems[1]?.textContent).toContain('Pakki earlier revision');

			const homeEditable = createMockNote({
				id: 'pakki-narrow-1',
				text: 'Home post to narrow',
				visibility: 'home',
				localOnly: true,
			});
			apiMock.mockClear();
			apiMock.mockImplementation(async (endpoint: string) => {
				if (endpoint === 'notes/update') {
					return { updatedNote: { ...homeEditable, visibility: 'followers', updatedAt: '2026-04-03T00:00:00.000Z' } };
				}
				return {};
			});
			await act(async () => {
				root.render(h(
					PakkiPostFormProvider,
					{ value: { currentUser: createMockUser(), renderEmojiInPostForm: false } },
					h(PakkiPostForm, { initialNote: homeEditable, updateMode: true }),
				));
			});
			const visBtn = hostContainer.querySelector<HTMLButtonElement>('[data-testid="post-form-visibility"]')!;
			expect(visBtn.disabled).toBe(false);
			await act(async () => { clickElement(visBtn); });
			const publicOption = window.document.body.querySelector<HTMLButtonElement>('[data-visibility="public"]')!;
			const followersOption = window.document.body.querySelector<HTMLButtonElement>('[data-visibility="followers"]')!;
			const specifiedOption = window.document.body.querySelector<HTMLButtonElement>('[data-visibility="specified"]')!;
			expect(publicOption.disabled).toBe(true);
			expect(specifiedOption.disabled).toBe(true);
			expect(followersOption.disabled).toBe(false);
			await act(async () => { clickElement(followersOption); });
			await act(async () => { clickElement(hostContainer.querySelector<HTMLButtonElement>('[data-testid="post-form-submit"]')!); });
			const narrowCall = apiMock.mock.calls.find(([ep]) => ep === 'notes/update');
			expect(narrowCall?.[1]).toEqual(expect.objectContaining({
				noteId: 'pakki-narrow-1',
				visibility: 'followers',
			}));

			const pollEditable = createMockNote({
				id: 'pakki-poll-edit-1',
				text: 'Pakki poll note',
				visibility: 'public',
				localOnly: true,
				poll: {
					multiple: false,
					expiresAt: '2027-06-01T10:30:45.123Z',
					choices: [
						{ text: 'Choice 1', votes: 2, isVoted: false },
						{ text: 'Choice 2', votes: 1, isVoted: false },
					],
				},
			});
			apiMock.mockClear();
			apiMock.mockImplementation(async (endpoint: string) => {
				if (endpoint === 'notes/update') {
					return { updatedNote: { ...pollEditable, updatedAt: '2026-04-04T00:00:00.000Z' } };
				}
				return {};
			});
			await act(async () => {
				root.render(h(
					PakkiPostFormProvider,
					{ value: { currentUser: createMockUser(), renderEmojiInPostForm: false } },
					h(PakkiPostForm, { key: 'poll-edit', initialNote: pollEditable, updateMode: true }),
				));
			});
			const pollEditor = hostContainer.querySelector('[data-pakki-poll-editor="true"]');
			expect(pollEditor).not.toBeNull();
			const pollToggleBtn = hostContainer.querySelector<HTMLButtonElement>('[data-testid="post-form-poll-toggle"]')!;
			expect(pollToggleBtn.disabled).toBe(true);
			const choiceInputs = Array.from(
				hostContainer.querySelectorAll('[data-pakki-poll-editor="true"] input[type="text"]'),
			) as HTMLInputElement[];
			await act(async () => {
				setNativeInputValue(choiceInputs[0]!, 'Updated Choice 1');
			});
			await act(async () => {
				clickElement(hostContainer.querySelector<HTMLButtonElement>('[data-testid="post-form-submit"]')!);
			});
			const confirmResetBtn = window.document.querySelector('[data-testid="modal-dialog-ok"]')
				?? findButtonByText(window.document.body, 'OK');
			expect(confirmResetBtn).not.toBeNull();
			await act(async () => {
				clickElement(confirmResetBtn!);
			});
			const pollUpdateCall = apiMock.mock.calls.find(([ep]) => ep === 'notes/update');
			expect(pollUpdateCall?.[1]).toEqual(expect.objectContaining({
				noteId: 'pakki-poll-edit-1',
				poll: {
					choices: ['Updated Choice 1', 'Choice 2'],
					multiple: false,
					expiresAt: new Date('2027-06-01T10:30:45.123Z').getTime(),
				},
			}));
		});

		it('shares a single emoji catalog version allocator between warmup and autocomplete and keeps exact Unicode matches', async () => {
			const { getPakkiEmojiListVersion: warmupVersion } = await import('../src/emoji/pakki-emoji-warmup.js');
			const {
				getPakkiEmojiListVersion: autocompleteVersion,
				mapEmojiSearchResultsToAutocompleteDefs,
			} = await import('../src/composer/autocomplete.js');
			const { emojilist } = await import('@@/js/emojilist.js');
			const { createOffthreadComputeClient } = await import('@@/js/offthread-compute-client.js');

			expect(autocompleteVersion).toBe(warmupVersion);

			const client = createOffthreadComputeClient({ createWorker: () => null });
			const dogOnly = [{ name: 'dog', aliases: [], category: null, url: 'https://example.com/dog.png' }] as unknown as Misskey.entities.EmojiSimple[];
			const catAndDog = [
				{ name: 'cat', aliases: [], category: null, url: 'https://example.com/cat.png' },
				...dogOnly,
			] as unknown as Misskey.entities.EmojiSimple[];
			const v1 = warmupVersion(dogOnly);
			const v2 = autocompleteVersion(catAndDog);
			expect(v2).not.toBe(v1);

			client.syncCustomCatalog(v1, dogOnly);
			const res = await client.searchEmojis({
				query: 'cat',
				max: 30,
				customVersion: v2,
				customEmojis: catAndDog,
				unicodeBase: emojilist,
				additionalUnicodeIndexes: [],
			});
			expect(res?.customIndices).toEqual([0]);
			client.dispose();

			const customCats = [
				{
					name: 'black_cat',
					aliases: ['cat'],
					category: null,
					url: 'https://example.com/black_cat.png',
				},
				...Array.from({ length: 29 }, (_, i) => ({
					name: `cat_${i}`,
					aliases: [],
					category: null,
					url: `https://example.com/cat_${i}.png`,
				})),
			] as unknown as Misskey.entities.EmojiSimple[];
			const exactCatUni = emojilist.find((e) => e.name === 'cat' && e.category !== 'flags')!;
			const merged = mapEmojiSearchResultsToAutocompleteDefs('cat', customCats, [exactCatUni], undefined, 30);
			expect(merged).toHaveLength(30);
			expect(merged[0]?.emoji).toBe(exactCatUni.char);
			expect(merged[1]?.emoji).toBe(':black_cat:');
		});
	});
});
