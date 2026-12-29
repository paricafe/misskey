/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { computed, createApp, defineComponent, h, isReactive, nextTick, provide, reactive, ref, shallowRef } from 'vue';
import { cleanup, render } from '@testing-library/vue';
import type * as Misskey from 'misskey-js';
import {
	applyNoteCaptureDiff,
	isReactionPending,
	mergeLiveNoteCapture,
	noteEvents,
	resetNoteReactionOutboxForTest,
	revalidateUnsubscribedNotes,
	scheduleUnsubscribedNoteRevalidation,
	submitNoteReaction,
	useNoteCapture,
} from '@/composables/use-note-capture.js';
import { globalEvents } from '@/events.js';
import { useNote } from '@/composables/use-note.js';
import { useNoteViewStateCache } from '@/composables/use-note-view-cache.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { DI } from '@/di.js';
import MkPoll from '@/components/MkPoll.vue';
import MkReaction from '@/components/MkReactionsViewer.reaction.vue';
import * as os from '@/os.js';

const mocks = vi.hoisted(() => {
	const listeners = new Map<string, Set<(data?: unknown) => void>>();
	const connection = {
		state: 'connected' as Misskey.IStream['state'],
		send: vi.fn(),
		on: vi.fn((event: string, listener: (data?: unknown) => void) => {
			const eventListeners = listeners.get(event) ?? new Set();
			eventListeners.add(listener);
			listeners.set(event, eventListeners);
		}),
		off: vi.fn((event: string, listener: (data?: unknown) => void) => {
			listeners.get(event)?.delete(listener);
		}),
		emit: (event: string, data?: unknown) => {
			for (const listener of listeners.get(event) ?? []) listener(data);
		},
		reset: () => {
			connection.state = 'connected';
			listeners.clear();
			connection.send.mockClear();
			connection.on.mockClear();
			connection.off.mockClear();
		},
	};

	return {
		connection,
		realtimeMode: false,
	};
});

vi.mock('@/store.js', () => ({
	store: { s: { get realtimeMode() { return mocks.realtimeMode; } } },
}));

vi.mock('@/i.js', () => ({
	$i: {
		id: 'viewer',
		policies: {
			chatAvailability: 'available',
		},
	},
	iAmModerator: false,
}));

vi.mock('@/stream.js', () => ({
	useStream: () => mocks.connection,
}));

vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: vi.fn().mockResolvedValue([]),
	misskeyApiGet: vi.fn().mockResolvedValue([]),
}));

vi.mock('@/plugin.js', () => ({
	getPluginHandlers: () => [],
}));

vi.mock('@/utility/sound.js', () => ({
	playMisskeySfx: vi.fn(),
	playMisskeySfxFile: vi.fn(),
}));

const mountedApps: ReturnType<typeof createApp>[] = [];

type ChildrenChangedHandler = NonNullable<Parameters<typeof useNoteCapture>[0]['onChildrenChanged']>;

function makeNote(createdAt = new Date().toISOString()): Misskey.entities.Note {
	return {
		id: 'note-id',
		createdAt,
		reactions: {},
		reactionCount: 0,
		reactionEmojis: {},
		myReaction: null,
		poll: null,
		repliesCount: 2,
		renoteCount: 3,
	} as Misskey.entities.Note;
}

function mountCapture(options: {
	note?: Misskey.entities.Note;
	mock?: boolean;
	retain?: boolean;
	onChildrenChanged?: ChildrenChangedHandler;
} = {}) {
	const note = options.note ?? makeNote();
	const onChildrenChanged = options.onChildrenChanged ?? vi.fn<ChildrenChangedHandler>();
	let capture!: ReturnType<typeof useNoteCapture>;
	const app = createApp(defineComponent({
		setup() {
			capture = useNoteCapture({ note, parentNote: null, mock: options.mock ?? true, retain: options.retain, onChildrenChanged });
			return () => h('div');
		},
	}));
	app.mount(document.createElement('div'));
	mountedApps.push(app);
	return { note, capture, state: capture.$note, onChildrenChanged, app };
}

beforeEach(() => {
	mocks.realtimeMode = false;
	mocks.connection.reset();
});

afterEach(() => {
	cleanup();
	for (const app of mountedApps.splice(0)) app.unmount();
	resetNoteReactionOutboxForTest();
});

describe('useNoteCapture counts', () => {
	test('retains event and stream updates after unmount until explicitly disposed', () => {
		mocks.realtimeMode = true;
		const { note, state, capture, app } = mountCapture({ mock: false, retain: true });
		app.unmount();
		mountedApps.splice(mountedApps.indexOf(app), 1);
		try {
			mocks.connection.emit('noteUpdated', { id: note.id, type: 'reacted', body: { userId: 'other', reaction: '❤️' } });
			emitUpdated(note.id, 'while hidden');
			expect(state.reactionCount).toBe(1);
			expect(note.text).toBe('while hidden');
			capture.dispose();
			expect(mocks.connection.send).toHaveBeenCalledWith('un', { id: note.id });
			mocks.connection.emit('noteUpdated', { id: note.id, type: 'reacted', body: { userId: 'another', reaction: '❤️' } });
			emitUpdated(note.id, 'after dispose');
			expect(state.reactionCount).toBe(1);
			expect(note.text).toBe('while hidden');
		} finally {
			capture.dispose();
		}
	});
	test('initializes and applies bidirectional count events with a zero floor', () => {
		const { note, state } = mountCapture();
		const emit = noteEvents.emit.bind(noteEvents) as (event: string, body: unknown) => boolean;

		expect(state.repliesCount).toBe(2);
		expect(state.renoteCount).toBe(3);
		emit(`repliesCountChanged:${note.id}`, { delta: 1 });
		emit(`renoteCountChanged:${note.id}`, { delta: -1 });
		expect(state.repliesCount).toBe(3);
		expect(state.renoteCount).toBe(2);
		emit(`renoteCountChanged:${note.id}`, { delta: -1 });
		emit(`renoteCountChanged:${note.id}`, { delta: -1 });
		emit(`renoteCountChanged:${note.id}`, { delta: -1 });
		expect(state.renoteCount).toBe(0);
	});

	test('applies authoritative polling counts', () => {
		const { state } = mountCapture();
		applyNoteCaptureDiff(state, {
			reactions: { ':test:': 1 },
			reactionEmojis: {},
			repliesCount: 8,
			renoteCount: 13,
		});
		expect(state.repliesCount).toBe(8);
		expect(state.renoteCount).toBe(13);
	});

	test('forwards child-list invalidations', () => {
		const { note, onChildrenChanged } = mountCapture();
		const emit = noteEvents.emit.bind(noteEvents) as (event: string, body: unknown) => boolean;
		emit(`childrenChanged:${note.id}`, { action: 'removed', childId: 'child-id' });
		expect(onChildrenChanged).toHaveBeenCalledWith({ action: 'removed', childId: 'child-id' });
	});

	test('shares one stream bridge across two captures of the same note', () => {
		mocks.realtimeMode = true;
		const first = mountCapture({ mock: false });
		const second = mountCapture({ mock: false });

		expect(mocks.connection.send).toHaveBeenCalledTimes(1);
		expect(mocks.connection.send).toHaveBeenCalledWith('sr', { id: first.note.id });

		mocks.connection.emit('noteUpdated', {
			id: first.note.id,
			type: 'repliesCountChanged',
			body: { delta: 1 },
		});

		expect(first.state.repliesCount).toBe(3);
		expect(second.state.repliesCount).toBe(3);

		first.app.unmount();
		mountedApps.splice(mountedApps.indexOf(first.app), 1);
		expect(mocks.connection.send).toHaveBeenCalledTimes(1);
		second.app.unmount();
		mountedApps.splice(mountedApps.indexOf(second.app), 1);
		expect(mocks.connection.send).toHaveBeenCalledWith('un', { id: first.note.id });
		expect(mocks.connection.send).toHaveBeenCalledTimes(2);
	});

	test('replays only live note subscriptions once per open without queuing stale messages', () => {
		mocks.realtimeMode = true;
		const stream = mocks.connection;
		stream.state = 'initializing';
		const first = mountCapture({ mock: false });
		const same = mountCapture({ mock: false });
		const removed = mountCapture({ note: { ...makeNote(), id: 'removed' }, mock: false });
		removed.capture.dispose();
		expect(stream.send).not.toHaveBeenCalled();

		stream.state = 'connected';
		stream.emit('_connected_');
		first.capture.dispose();
		expect(stream.send).toHaveBeenCalledExactlyOnceWith('sr', { id: first.note.id });

		stream.state = 'reconnecting';
		same.capture.dispose();
		const next = mountCapture({ note: { ...makeNote(), id: 'next' }, mock: false });
		expect(stream.send).toHaveBeenCalledTimes(1);
		stream.state = 'connected';
		stream.emit('_connected_');
		next.capture.dispose();
		expect(stream.send.mock.calls).toEqual([
			['sr', { id: first.note.id }],
			['sr', { id: 'next' }],
			['un', { id: 'next' }],
		]);
	});

	test('uses one stream listener for all captured notes and resubscribes them on reconnect', () => {
		mocks.realtimeMode = true;
		const first = mountCapture({ note: { ...makeNote(), id: 'first-note' }, mock: false });
		const second = mountCapture({ note: { ...makeNote(), id: 'second-note' }, mock: false });

		expect(mocks.connection.on.mock.calls.filter(([event]) => event === 'noteUpdated')).toHaveLength(1);

		mocks.connection.emit('noteUpdated', { id: 'second-note', type: 'repliesCountChanged', body: { delta: 1 } });
		expect(first.state.repliesCount).toBe(2);
		expect(second.state.repliesCount).toBe(3);

		mocks.connection.send.mockClear();
		mocks.connection.emit('_connected_');
		expect(mocks.connection.send).toHaveBeenCalledWith('sr', { id: 'first-note' });
		expect(mocks.connection.send).toHaveBeenCalledWith('sr', { id: 'second-note' });

		first.app.unmount();
		mountedApps.splice(mountedApps.indexOf(first.app), 1);
		expect(mocks.connection.off).not.toHaveBeenCalled();
		second.app.unmount();
		mountedApps.splice(mountedApps.indexOf(second.app), 1);
		expect(mocks.connection.off.mock.calls.map(([event]) => event).sort()).toEqual(['_connected_', 'noteUpdated']);
	});

	test('manual subscription is idempotent when called repeatedly', () => {
		mocks.realtimeMode = true;
		const oldNote = makeNote(new Date(Date.now() - 1000 * 60 * 10).toISOString());
		const { capture, state } = mountCapture({ note: oldNote, mock: false });

		capture.subscribe();
		capture.subscribe();
		expect(mocks.connection.send).toHaveBeenCalledTimes(1);

		mocks.connection.emit('noteUpdated', {
			id: oldNote.id,
			type: 'renoteCountChanged',
			body: { delta: 1 },
		});

		expect(state.renoteCount).toBe(4);
	});
});

function editableNote(id = 'note-id', data: Partial<Misskey.entities.Note> = {}): Misskey.entities.Note {
	return {
		...makeNote(),
		id,
		text: 'before',
		cw: null,
		userId: 'author-id',
		user: {
			id: 'author-id',
			instance: null,
		},
		visibility: 'public',
		localOnly: false,
		reactionAcceptance: null,
		tags: [],
		emojis: {},
		fileIds: [],
		files: [],
		history: null,
		...data,
	} as unknown as Misskey.entities.Note;
}

function mountNote(note: Misskey.entities.Note) {
	const container = document.createElement('div');
	let appearNote!: Misskey.entities.Note;
	const app = createApp(defineComponent({
		setup() {
			({ appearNote } = useNote({ note, mock: true }));
			return () => h('div', appearNote.text ?? '');
		},
	}));
	app.mount(container);
	mountedApps.push(app);
	return { container, appearNote };
}

function emitUpdated(noteId: string, text: string): void {
	noteEvents.emit(`updated:${noteId}`, {
		cw: null,
		text,
		updatedAt: new Date().toISOString(),
		tags: [],
		emojis: {},
		fileIds: [],
		files: [],
	});
}

describe('useNote edit updates', () => {
	test('rerenders note content after an updated event', async () => {
		const note = editableNote();
		const { container } = mountNote(note);

		expect(container.textContent).toBe('before');
		emitUpdated(note.id, 'after');
		await nextTick();

		expect(container.textContent).toBe('after');
	});

	test('rerenders the renoted note of a pure renote after an updated event', async () => {
		const target = editableNote('target-id');
		const { container } = mountNote(editableNote('renote-id', { text: null, renoteId: target.id, renote: target }));

		expect(container.textContent).toBe('before');
		emitUpdated(target.id, 'after');
		await nextTick();

		expect(container.textContent).toBe('after');
	});

	test('keeps nested note objects out of reactivity', () => {
		const { appearNote } = mountNote(editableNote('note-id', { files: [{ id: 'file-id' } as Misskey.entities.DriveFile] }));

		expect(isReactive(appearNote)).toBe(true);
		expect(isReactive(appearNote.user)).toBe(false);
		expect(isReactive(appearNote.files)).toBe(false);
		expect(isReactive(appearNote.files?.[0])).toBe(false);
	});
});

describe('timeline sensitive media filter', () => {
	function mountSensitiveNote() {
		const note = editableNote('sensitive', { files: [{ id: 'photo', isSensitive: true } as Misskey.entities.DriveFile] });
		const visible = ref(true);
		const withSensitive = ref(true);
		let view!: ReturnType<typeof useNote>;
		const child = defineComponent({
			setup() {
				view = useNote({ note, mock: true }, {}, { inTimeline: true, tl_withSensitive: withSensitive });
				return () => h('div', String(view.muted.value));
			},
		});
		const app = createApp(defineComponent({
			setup() {
				provide(DI.noteViewStateCache, useNoteViewStateCache(shallowRef([note])));
				return () => visible.value ? h(child) : null;
			},
		}));
		app.mount(document.createElement('div'));
		mountedApps.push(app);
		return { visible, withSensitive, getView: () => view };
	}

	test('applies the current filter to a mounted note without discarding the translation', async () => {
		const { withSensitive, getView } = mountSensitiveNote();
		const view = getView();
		view.translation.value = { text: 'translated', sourceLang: 'en' } as Misskey.entities.NotesTranslateResponse;
		expect(view.muted.value).toBe(false);
		withSensitive.value = false;
		await nextTick();
		expect(view.muted.value).toBe('sensitiveMute');
		expect(view.translation.value?.text).toBe('translated');
		withSensitive.value = true;
		await nextTick();
		expect(view.muted.value).toBe(false);
	});

	test('refreshes a cached mute on filter changes but retains a manual reveal for the same filter', async () => {
		const { visible, withSensitive, getView } = mountSensitiveNote();
		visible.value = false;
		await nextTick();
		withSensitive.value = false;
		visible.value = true;
		await nextTick();
		expect(getView().muted.value).toBe('sensitiveMute');
		getView().muted.value = false;
		visible.value = false;
		await nextTick();
		visible.value = true;
		await nextTick();
		expect(getView().muted.value).toBe(false);
	});
});

test('retains note capture and translation across remount, then disposes entries with their owner', async () => {
	const first = editableNote('first-cache');
	const second = editableNote('second-cache');
	const notes = shallowRef([first, second]);
	const visible = ref(true);
	const views: ReturnType<typeof useNote>[] = [];
	let cache!: ReturnType<typeof useNoteViewStateCache>;
	const child = defineComponent({
		setup() {
			views.push(useNote({ note: first, mock: true }));
			views.push(useNote({ note: second, mock: true }));
			return () => h('div');
		},
	});
	const app = createApp(defineComponent({
		setup() {
			cache = useNoteViewStateCache(notes);
			provide(DI.noteViewStateCache, cache);
			return () => visible.value ? h(child) : null;
		},
	}));
	app.mount(document.createElement('div'));
	mountedApps.push(app);
	const firstView = views[0];
	const translation = { text: 'translated', sourceLang: 'en' } as Misskey.entities.NotesTranslateResponse;
	firstView.showContent.value = true;
	firstView.translating.value = true;
	visible.value = false;
	await nextTick();
	noteEvents.emit(`reacted:${first.id}`, { userId: 'other', reaction: '❤️' });
	emitUpdated(first.id, 'hidden update');
	firstView.translation.value = translation;
	firstView.translating.value = false;
	visible.value = true;
	await nextTick();
	const remounted = views[2];
	expect(remounted.appearNote).toBe(firstView.appearNote);
	expect(remounted.$appearNote).toBe(firstView.$appearNote);
	expect(remounted.$appearNote.reactionCount).toBe(1);
	expect(remounted.appearNote.text).toBe('hidden update');
	expect(remounted.translation).toBe(firstView.translation);
	expect(remounted.translation.value).toBeNull();
	expect(remounted.translating.value).toBe(false);
	expect(remounted.showContent.value).toBe(true);
	visible.value = false;
	await nextTick();
	notes.value = [second];
	await nextTick();
	expect(cache.has(first.id)).toBe(false);
	expect(noteEvents.listenerCount(`reacted:${first.id}`)).toBe(0);
	expect(noteEvents.listenerCount(`reacted:${second.id}`)).toBe(1);
	app.unmount();
	mountedApps.splice(mountedApps.indexOf(app), 1);
	expect(cache.size).toBe(0);
	expect(noteEvents.listenerCount(`reacted:${second.id}`)).toBe(0);
});

test('keeps note capture alive and syncs edited text when a cached note is replaced by a new object with the same id', async () => {
	const original = editableNote('same-id-edit');
	const notes = shallowRef([original]);
	let view!: ReturnType<typeof useNote>;
	let cache!: ReturnType<typeof useNoteViewStateCache>;
	const item = defineComponent({
		props: { note: { type: Object as () => Misskey.entities.Note, required: true } },
		setup(props) {
			view = useNote(props);
			return () => h('div', view.appearNote.text ?? '');
		},
	});
	const app = createApp(defineComponent({
		setup() {
			cache = useNoteViewStateCache(notes);
			provide(DI.noteViewStateCache, cache);
			return () => h(item, { key: notes.value[0].id, note: notes.value[0] });
		},
	}));
	app.mount(document.createElement('div'));
	mountedApps.push(app);

	const edited: Misskey.entities.Note = { ...original, text: 'edited via prop', updatedAt: '2026-01-02T00:00:00.000Z' };
	notes.value = [edited];
	await nextTick();

	expect(cache.has(original.id)).toBe(true);
	expect(view.appearNote.text).toBe('edited via prop');
	expect(noteEvents.listenerCount(`reacted:${original.id}`)).toBe(1);
	noteEvents.emit(`reacted:${original.id}`, { userId: 'other', reaction: '❤️' });
	expect(view.$appearNote.reactionCount).toBe(1);

	app.unmount();
	mountedApps.splice(mountedApps.indexOf(app), 1);
});

function mountCachedDetail(cached: Misskey.entities.Note) {
	mocks.realtimeMode = true;
	let view!: ReturnType<typeof useNote>;
	const detail = defineComponent({
		props: { note: { type: Object as () => Misskey.entities.Note, required: true } },
		setup(props) {
			view = useNote(props, {}, { forceNoteCapture: true, onChildrenChanged: vi.fn() });
			return () => view.appearNote.poll ? h(MkPoll, {
				noteId: view.appearNote.id,
				multiple: view.appearNote.poll.multiple,
				expiresAt: view.appearNote.poll.expiresAt,
				choices: view.$appearNote.pollChoices,
			}) : h('div');
		},
	});
	const { container, rerender } = render(detail, { props: { note: cached }, global: { stubs: { Mfm: true } } });
	return { view, container, rerender };
}

test('refreshes cached detail counts, viewer reaction and poll results without replacing the live capture', async () => {
	const cached = editableNote('cached-detail', {
		reactions: { '👍': 1 }, reactionCount: 1, myReaction: '👍',
		poll: { multiple: false, expiresAt: null, choices: [{ text: 'Yes', votes: 0, isVoted: false }] },
	});
	const { view, container, rerender } = mountCachedDetail(cached);
	const result = container.querySelector<HTMLElement>('li > div')!;
	expect(result.style.transform).toBe('scaleX(0)');
	const fresh = {
		...cached, text: 'fresh', repliesCount: 8, renoteCount: 9,
		reactions: { ':cat:': 4 }, reactionCount: 4, myReaction: ':cat:',
		reactionEmojis: { 'cat@.': 'https://example.test/cat.png' },
		poll: { multiple: false, expiresAt: null, choices: [{ text: 'Yes', votes: 3, isVoted: true }] },
	};
	await rerender({ note: fresh });
	expect(view.appearNote.text).toBe('fresh');
	expect(view.$appearNote).toEqual({
		repliesCount: 8, renoteCount: 9, reactions: { ':cat@.:': 4 }, reactionCount: 4,
		myReaction: ':cat@.:', reactionEmojis: fresh.reactionEmojis, pollChoices: fresh.poll.choices,
	});
	expect(result.style.transform).toBe('scaleX(1)');
	expect(mocks.connection.send).toHaveBeenCalledExactlyOnceWith('sr', { id: cached.id });
	mocks.connection.emit('noteUpdated', { id: cached.id, type: 'reacted', body: { userId: 'other', reaction: ':cat:' } });
	expect(view.$appearNote.reactions).toEqual({ ':cat@.:': 5 });
});

test('keeps an in-flight reaction on top of the refreshed detail counts', async () => {
	const cached = editableNote('detail-react', { myReaction: '👍', reactions: { '👍': 1 }, reactionCount: 1 });
	const { view, rerender } = mountCachedDetail(cached);
	const pending = Promise.withResolvers<never>();
	vi.mocked(misskeyApi).mockReturnValueOnce(pending.promise);
	await view.react('😆');
	await rerender({ note: { ...cached, reactions: { '👍': 2, '😆': 2 }, reactionCount: 4, repliesCount: 10 } });
	pending.resolve(undefined as never);
	await nextTick();
	expect(view.$appearNote.myReaction).toBe('😆');
	expect(view.$appearNote.reactions).toEqual({ '👍': 1, '😆': 3 });
	expect(view.$appearNote.reactionCount).toBe(4);
	expect(view.$appearNote.repliesCount).toBe(10);
});

test('unsubscribes and resubscribes retained note capture on panelVisible changes even after row unmounts', async () => {
	mocks.realtimeMode = true;
	const note = editableNote('retained-panel-switch');
	const notes = shallowRef([note]);
	const rowMounted = ref(true);
	const panelVisible = ref(true);
	const row = defineComponent({
		setup() {
			useNote({ note, mock: false });
			return () => h('div');
		},
	});
	const app = createApp(defineComponent({
		setup() {
			provide(DI.noteViewStateCache, useNoteViewStateCache(notes));
			provide(DI.timelinePanelVisible, computed(() => panelVisible.value));
			return () => rowMounted.value ? h(row) : null;
		},
	}));
	app.mount(document.createElement('div'));
	mountedApps.push(app);

	expect(mocks.connection.send).toHaveBeenCalledWith('sr', { id: note.id });
	mocks.connection.send.mockClear();

	rowMounted.value = false;
	await nextTick();
	expect(mocks.connection.send).not.toHaveBeenCalled();

	panelVisible.value = false;
	await nextTick();
	expect(mocks.connection.send).toHaveBeenCalledWith('un', { id: note.id });
	mocks.connection.send.mockClear();

	panelVisible.value = true;
	await nextTick();
	expect(mocks.connection.send).toHaveBeenCalledWith('sr', { id: note.id });
});

function mountInteractiveNote(note: Misskey.entities.Note, pill?: string) {
	let view!: ReturnType<typeof useNote>;
	const container = document.createElement('div');
	const app = createApp(defineComponent({
		setup() {
			view = useNote({ note, mock: false });
			return () => pill ? h(MkReaction, {
				noteId: note.id,
				reaction: pill,
				count: view.$appearNote.reactions[pill],
				reactionEmojis: view.$appearNote.reactionEmojis,
				myReaction: view.$appearNote.myReaction,
				isInitial: true,
			}) : h('div');
		},
	}));
	app.directive('ripple', {});
	app.component('MkEmoji', () => h('span'));
	app.component('MkCustomEmoji', () => h('span'));
	app.mount(container);
	mountedApps.push(app);
	return { view, container, app };
}

test.each(['picker', 'pill'])('switches reactions optimistically at 0ms from the %s, shields stale self echoes while pending, and deduplicates trailing echoes', async (entry) => {
	mocks.realtimeMode = true;
	const note = editableNote('switch', { myReaction: '👍', reactions: { '👍': 3, '😆': 2 }, reactionCount: 5 });
	const { view, container } = mountInteractiveNote(note, entry === 'pill' ? '😆' : undefined);
	const other = mountInteractiveNote(note).view;
	const api = vi.mocked(misskeyApi).mockClear();
	let complete!: () => void;
	api.mockImplementationOnce(() => new Promise<never>(resolve => {
		complete = () => resolve(undefined as never);
	}));

	if (entry === 'pill') {
		const confirm = vi.spyOn(os, 'confirm').mockResolvedValueOnce({ canceled: false });
		container.querySelector('button')!.click();
		await Promise.resolve();
		await nextTick();
		confirm.mockRestore();
	} else {
		void view.react('😆');
		await Promise.resolve();
		await nextTick();
	}

	expect(isReactionPending(note.id)).toBe(true);
	for (const capture of [view.$appearNote, other.$appearNote]) {
		expect(capture.myReaction).toBe('😆');
		expect(capture.reactions).toEqual({ '👍': 2, '😆': 3 });
		expect(capture.reactionCount).toBe(5);
	}

	// Stale self echo while outbox request is still pending must be shielded.
	mocks.connection.emit('noteUpdated', { id: note.id, type: 'reacted', body: { userId: 'viewer', reaction: '👍' } });
	expect(view.$appearNote.myReaction).toBe('😆');
	expect(view.$appearNote.reactions).toEqual({ '👍': 2, '😆': 3 });

	complete();
	await Promise.resolve();
	await Promise.resolve();
	await nextTick();
	expect(isReactionPending(note.id)).toBe(false);
	expect(api).toHaveBeenCalledExactlyOnceWith(
		'notes/reactions/create',
		{ noteId: note.id, reaction: '😆' },
		undefined,
		expect.any(AbortSignal),
		expect.objectContaining({
			idempotencyKey: expect.any(String),
			timeoutMs: expect.any(Number),
			keepalive: false,
			silent: true,
		}),
	);

	// Trailing self echoes after HTTP convergence must not double-count.
	mocks.connection.emit('noteUpdated', { id: note.id, type: 'unreacted', body: { userId: 'viewer', reaction: '👍' } });
	mocks.connection.emit('noteUpdated', { id: note.id, type: 'reacted', body: { userId: 'viewer', reaction: '😆' } });
	for (const capture of [view.$appearNote, other.$appearNote]) {
		expect(capture.reactions).toEqual({ '👍': 2, '😆': 3 });
		expect(capture.myReaction).toBe('😆');
		expect(capture.reactionCount).toBe(5);
	}
});

test('keeps optimistic viewer reaction without visual rollback on transient error and reconciles UI on terminal 4xx rejection', async () => {
	const note = editableNote('failed-switch', { myReaction: ':old:', reactions: { ':old:': 1 }, reactionCount: 1 });
	const { view } = mountInteractiveNote(note);
	vi.mocked(misskeyApi).mockRejectedValueOnce(new TypeError('Failed to fetch'));

	await view.react('😆');
	await nextTick();
	expect(view.$appearNote.myReaction).toBe('😆');
	expect(view.$appearNote.reactions).toEqual({ '😆': 1 });
	expect(isReactionPending(note.id)).toBe(true);

	noteEvents.emit('reacted:failed-switch', { userId: 'other', reaction: '😆' });
	await nextTick();
	expect(view.$appearNote.myReaction).toBe('😆');
	expect(view.$appearNote.reactions).toEqual({ '😆': 2 });
	expect(view.$appearNote.reactionCount).toBe(2);

	// Deterministic terminal 4xx stops retrying, clears outbox, and reconciles UI back to confirmed baseline.
	const terminalNote = editableNote('terminal-blocked', { myReaction: null, reactions: {}, reactionCount: 0 });
	const { view: terminalView } = mountInteractiveNote(terminalNote);
	vi.mocked(misskeyApi).mockRejectedValueOnce({
		code: 'YOU_HAVE_BEEN_BLOCKED',
		id: 'e70412a4-7197-4726-8e74-f3e0deb92aa7',
		httpStatus: 400,
	});
	await terminalView.react('❤️');
	await Promise.resolve();
	await Promise.resolve();
	await nextTick();
	expect(terminalView.$appearNote.myReaction).toBeNull();
	expect(terminalView.$appearNote.reactionCount).toBe(0);
	expect(isReactionPending(terminalNote.id)).toBe(false);
});

test('coalesces rapid in-flight reaction switches and hydrates pending localStorage outbox on remount', async () => {
	const baseNote = editableNote('optimistic-coalesce');
	const { view } = mountInteractiveNote(baseNote);
	const api = vi.mocked(misskeyApi).mockClear();

	let resolveHeart!: () => void;
	let resolveUndo!: () => void;
	api
		.mockImplementationOnce(() => new Promise<never>((resolve) => {
			resolveHeart = () => resolve(undefined as never);
		}))
		.mockImplementationOnce(() => new Promise<never>((resolve) => {
			resolveUndo = () => resolve(undefined as never);
		}));

	await view.react('❤️');
	expect(view.$appearNote.myReaction).toBe('❤');
	expect(view.$appearNote.reactionCount).toBe(1);
	expect(api).toHaveBeenCalledTimes(1);

	// Rapid switch to 🎉 then immediate undo while create('❤️') is still in flight:
	// intermediate 🎉 is coalesced out and final intent is delete (null).
	await view.react('🎉');
	expect(view.$appearNote.myReaction).toBe('🎉');
	expect(view.$appearNote.reactions).toEqual({ '🎉': 1 });

	view.toggleReact();
	expect(view.$appearNote.myReaction).toBeNull();
	expect(view.$appearNote.reactionCount).toBe(0);
	expect(api).toHaveBeenCalledTimes(1);

	// Simulating a stale server note hydrated before outbox drains must overlay desired=null on frame 0.
	const staleServerNote = editableNote('optimistic-coalesce', {
		myReaction: '❤️',
		reactions: { '❤️': 1 },
		reactionCount: 1,
	});
	expect(mergeLiveNoteCapture(staleServerNote).myReaction).toBeNull();
	expect(mergeLiveNoteCapture(staleServerNote).reactions).toEqual({});

	resolveHeart();
	for (let i = 0; i < 5; i++) await Promise.resolve();
	expect(api).toHaveBeenCalledTimes(2);
	expect(api).toHaveBeenLastCalledWith(
		'notes/reactions/delete',
		{ noteId: baseNote.id },
		undefined,
		expect.any(AbortSignal),
		expect.objectContaining({ idempotencyKey: expect.any(String), silent: true }),
	);

	resolveUndo();
	for (let i = 0; i < 5; i++) await Promise.resolve();
	expect(isReactionPending(baseNote.id)).toBe(false);
	expect(view.$appearNote.myReaction).toBeNull();
	expect(view.$appearNote.reactionCount).toBe(0);
});

test('normalizes hyphen, plus, and unicode local custom emoji reactions without duplicate pills', async () => {
	for (const [raw, canonical] of [
		[':blob-heart:', ':blob-heart@.:'],
		[':c++:', ':c++@.:'],
		[':草:', ':草@.:'],
		[':草\ufe0f:', ':草\ufe0f@.:'],
	] as const) {
		const note = editableNote(`local-emoji-${raw}`);
		const { view } = mountInteractiveNote(note);
		vi.mocked(misskeyApi).mockResolvedValueOnce(undefined as never);

		await view.react(raw);
		expect(view.$appearNote.myReaction).toBe(canonical);
		expect(view.$appearNote.reactions).toEqual({ [canonical]: 1 });
		expect(view.$appearNote.reactionCount).toBe(1);

		mocks.connection.emit('noteUpdated', {
			id: note.id,
			type: 'reacted',
			body: { userId: 'viewer', reaction: canonical },
		});
		expect(view.$appearNote.reactions).toEqual({ [canonical]: 1 });
		expect(view.$appearNote.reactionCount).toBe(1);
	}
});

test('applyNoteCaptureDiff isolates reactions per capture instance, normalizes keys, and respects preserveReactions', () => {
	const first = mountCapture({ note: makeNote() });
	const second = mountCapture({ note: makeNote() });
	const sharedDiff = {
		reactions: { ':blob-heart:': 1, '❤️': 2 },
		reactionEmojis: { 'blob-heart': 'https://example.test/blob-heart.png' },
		repliesCount: 4,
		renoteCount: 5,
	};

	applyNoteCaptureDiff(first.state, sharedDiff);
	applyNoteCaptureDiff(second.state, sharedDiff);

	expect(first.state.reactions).toEqual({ ':blob-heart@.:': 1, '❤': 2 });
	expect(first.state.reactionCount).toBe(3);
	expect(first.state.reactions).not.toBe(second.state.reactions);
	expect(first.state.reactionEmojis).not.toBe(second.state.reactionEmojis);

	noteEvents.emit(`reacted:${first.note.id}`, { userId: 'other-user', reaction: ':blob-heart:' });
	expect(first.state.reactions[':blob-heart@.:']).toBe(2);
	expect(second.state.reactions[':blob-heart@.:']).toBe(2);
	expect(first.state.reactionCount).toBe(4);
	expect(second.state.reactionCount).toBe(4);

	applyNoteCaptureDiff(first.state, {
		reactions: { ':blob-heart@.:': 1 },
		reactionEmojis: { extra: 'https://example.test/extra.png' },
		repliesCount: 9,
		renoteCount: 10,
	}, { preserveReactions: true });
	expect(first.state.reactions[':blob-heart@.:']).toBe(2);
	expect(first.state.reactionCount).toBe(4);
	expect(first.state.repliesCount).toBe(9);
	expect(first.state.renoteCount).toBe(10);
	expect(first.state.reactionEmojis).toMatchObject({
		'blob-heart': 'https://example.test/blob-heart.png',
		extra: 'https://example.test/extra.png',
	});
});

test('ignores pollVoted events when pollChoices is empty without throwing or poisoning dedupe key', () => {
	const note = { ...makeNote(), id: 'reply-poll-summary', poll: null };
	const { capture, state } = mountCapture({ note });

	expect(() => {
		noteEvents.emit('pollVoted:reply-poll-summary', { userId: 'voter-1', choice: 0 });
	}).not.toThrow();
	expect(state.pollChoices).toEqual([]);

	capture.refresh({
		...note,
		poll: {
			multiple: false,
			expiresAt: null,
			choices: [{ text: 'Yes', votes: 1, isVoted: false }],
		},
	});
	noteEvents.emit('pollVoted:reply-poll-summary', { userId: 'voter-1', choice: 0 });
	expect(state.pollChoices[0].votes).toBe(2);
});

test('mergeLiveNoteCapture overlays active and recently mutated reactions onto cached notes', async () => {
	const cachedNote = editableNote('live-merge-note');
	const { view, app } = mountInteractiveNote(cachedNote);
	vi.mocked(misskeyApi).mockResolvedValueOnce(undefined as never);

	await view.react('👍');
	const mergedWhileMounted = mergeLiveNoteCapture(cachedNote);
	expect(mergedWhileMounted.myReaction).toBe('👍');
	expect(mergedWhileMounted.reactions).toEqual({ '👍': 1 });
	expect(mergedWhileMounted.reactionCount).toBe(1);

	app.unmount();
	const mergedAfterUnmount = mergeLiveNoteCapture(cachedNote);
	expect(mergedAfterUnmount.myReaction).toBe('👍');
	expect(mergedAfterUnmount.reactions).toEqual({ '👍': 1 });
	expect(mergedAfterUnmount.reactionCount).toBe(1);
});

test('detail refresh broadcasts to mounted timeline captures and preserves consistent counts, reactions, and polls', async () => {
	const timelineNote = editableNote('version-order-note', {
		reactions: { '👍': 1 },
		reactionCount: 1,
		myReaction: null,
		poll: { multiple: false, expiresAt: null, choices: [{ text: 'A', votes: 0, isVoted: false }] },
	});
	const { view: timelineView } = mountInteractiveNote(timelineNote);

	const { rerender } = mountCachedDetail(timelineNote);
	await rerender({
		note: {
			...timelineNote,
			reactions: { '👍': 4, '🎉': 2 },
			reactionCount: 6,
			myReaction: '🎉',
			poll: { multiple: false, expiresAt: null, choices: [{ text: 'A', votes: 5, isVoted: true }] },
		},
	});
	cleanup();

	// Mounted timeline capture must already reflect the refreshed snapshot
	expect(timelineView.$appearNote.myReaction).toBe('🎉');
	expect(timelineView.$appearNote.reactionCount).toBe(6);
	expect(timelineView.$appearNote.pollChoices[0]).toEqual({ text: 'A', votes: 5, isVoted: true });

	// Later other-user events increment on top of the synced baseline rather than reverting it
	noteEvents.emit(`repliesCountChanged:${timelineNote.id}`, { delta: 1 });
	noteEvents.emit(`reacted:${timelineNote.id}`, { userId: 'another-user', reaction: '👍' });
	noteEvents.emit(`pollVoted:${timelineNote.id}`, { userId: 'another-voter', choice: 0 });

	const merged = mergeLiveNoteCapture(timelineNote);
	expect(merged.myReaction).toBe('🎉');
	expect(merged.reactions).toEqual({ '👍': 5, '🎉': 2 });
	expect(merged.reactionCount).toBe(7);
	expect(merged.poll?.choices[0]).toEqual({ text: 'A', votes: 6, isVoted: true });
	expect(merged.repliesCount).toBe(3);

	// Refreshing with server-omitted myReaction (undefined) clears a cached myReaction to null
	const clearedCache = editableNote('cleared-my-reaction', {
		reactions: { '👍': 1 },
		reactionCount: 1,
		myReaction: '👍',
	});
	const { rerender: rerenderCleared } = mountCachedDetail(clearedCache);
	await rerenderCleared({
		note: {
			...clearedCache,
			reactions: {},
			reactionCount: 0,
			myReaction: undefined,
		},
	});
	cleanup();
	const mergedCleared = mergeLiveNoteCapture(clearedCache);
	expect(mergedCleared.reactions).toEqual({});
	expect(mergedCleared.reactionCount).toBe(0);
	expect(mergedCleared.myReaction).toBeNull();
});

test('useNote detail refresh syncs visibility, reactive canRenote, renote, reply, channel, and isHidden', async () => {
	const partialQuote = editableNote('quote-summary', {
		visibility: 'followers',
		userId: 'other-author',
		renoteId: 'quoted-1',
		renote: undefined,
		replyId: 'parent-1',
		reply: undefined,
		channelId: 'ch-1',
		channel: undefined,
		isHidden: false,
	});
	const { view, rerender } = mountCachedDetail(partialQuote);
	expect(view.appearNote.renote).toBeUndefined();
	expect(view.canRenote.value).toBe(false);

	const fullNote = editableNote('quote-summary', {
		visibility: 'public',
		userId: 'other-author',
		renoteId: 'quoted-1',
		renote: editableNote('quoted-1', { text: 'quoted body' }),
		replyId: 'parent-1',
		reply: editableNote('parent-1', { text: 'parent body' }),
		channelId: 'ch-1',
		channel: { id: 'ch-1', name: 'General', color: '#86b300', isSensitive: false, allowRenoteToExternal: true, userId: 'author' },
		isHidden: true,
	});
	await rerender({ note: fullNote });

	expect(view.appearNote.renote?.id).toBe('quoted-1');
	expect(view.appearNote.reply?.id).toBe('parent-1');
	expect(view.appearNote.channel?.id).toBe('ch-1');
	expect(view.appearNote.isHidden).toBe(true);
	expect(view.appearNote.visibility).toBe('public');
	expect(view.canRenote.value).toBe(true);
});

test('reverts optimistic reaction and clears recentCaptureSnapshots when outbox drops a terminal 4xx error', async () => {
	const rejectGate = Promise.withResolvers<never>();
	vi.mocked(misskeyApi).mockImplementationOnce(() => rejectGate.promise);

	const blockedNote = editableNote('blocked-reaction-note', {
		reactions: {},
		reactionCount: 0,
		myReaction: null,
	});
	const { view } = mountCachedDetail(blockedNote);

	await submitNoteReaction(blockedNote.id, null, '❤️');
	await nextTick();
	expect(view.$appearNote.myReaction).toBe('❤');
	expect(view.$appearNote.reactionCount).toBe(1);

	rejectGate.reject({
		code: 'YOU_HAVE_BEEN_BLOCKED',
		httpStatus: 400,
		kind: 'client',
	});
	await Promise.resolve();
	await Promise.resolve();
	await nextTick();

	expect(isReactionPending(blockedNote.id)).toBe(false);
	expect(view.$appearNote.myReaction).toBeNull();
	expect(view.$appearNote.reactionCount).toBe(0);
	expect(view.$appearNote.reactions).toEqual({});

	const remountMerged = mergeLiveNoteCapture(blockedNote);
	expect(remountMerged.myReaction).toBeNull();
	expect(remountMerged.reactionCount).toBe(0);
});

test('caps offscreen retained captures at 64, flushes counts on eviction, and preserves UI state on remount', async () => {
	const total = 80;
	const list = Array.from({ length: total }, (_, idx) => editableNote(`lru-${String(idx).padStart(3, '0')}`, idx === 0
		? {
			poll: {
				multiple: false,
				expiresAt: null,
				choices: [
					{ text: 'A', votes: 0, isVoted: false },
					{ text: 'B', votes: 0, isVoted: false },
				],
			},
		}
		: {}));
	const notes = shallowRef(list);
	const mountedIndices = ref<number[]>(Array.from({ length: total }, (_, idx) => idx));
	const views = new Map<number, ReturnType<typeof useNote>>();
	let cache!: ReturnType<typeof useNoteViewStateCache>;

	const Row = defineComponent({
		props: { idx: { type: Number, required: true } },
		setup(props) {
			views.set(props.idx, useNote({ note: list[props.idx], mock: true }));
			return () => h('div');
		},
	});
	const app = createApp(defineComponent({
		setup() {
			cache = useNoteViewStateCache(notes);
			provide(DI.noteViewStateCache, cache);
			return () => mountedIndices.value.map(idx => h(Row, { key: list[idx].id, idx }));
		},
	}));
	app.mount(document.createElement('div'));
	mountedApps.push(app);

	const firstView = views.get(0)!;
	firstView.showContent.value = true;
	firstView.$appearNote.pollChoices = [
		{ text: 'A', votes: 5, isVoted: true },
		{ text: 'B', votes: 1, isVoted: false },
	];
	noteEvents.emit(`reacted:${list[0].id}`, { userId: 'other', reaction: '❤️' });
	expect(firstView.$appearNote.reactionCount).toBe(1);

	mountedIndices.value = [];
	await nextTick();

	expect(cache.offscreenCaptureCount).toBe(64);
	expect(cache.get(list[0].id)?.capture).toBeNull();
	expect(noteEvents.listenerCount(`reacted:${list[0].id}`)).toBe(0);
	expect(cache.get(list[16].id)?.capture).not.toBeNull();
	expect(noteEvents.listenerCount(`reacted:${list[16].id}`)).toBe(1);

	mountedIndices.value = [0];
	await nextTick();

	const remounted = views.get(0)!;
	expect(remounted.showContent.value).toBe(true);
	expect(remounted.$appearNote.reactionCount).toBe(1);
	expect(remounted.$appearNote.pollChoices).toEqual([
		{ text: 'A', votes: 5, isVoted: true },
		{ text: 'B', votes: 1, isVoted: false },
	]);
	expect(remounted.$appearNote).not.toBe(firstView.$appearNote);

	app.unmount();
	mountedApps.splice(mountedApps.indexOf(app), 1);
	expect(cache.size).toBe(0);
	expect(noteEvents.listenerCount(`reacted:${list[16].id}`)).toBe(0);
});

test('sweeps and unsubscribes expired auto-captured notes after 5 minutes', async () => {
	vi.useFakeTimers();
	mocks.realtimeMode = true;
	try {
		const now = new Date('2026-01-01T00:00:00.000Z');
		vi.setSystemTime(now);
		const note = editableNote('ttl-expire-note', { createdAt: now.toISOString() });
		const manualNote = editableNote('ttl-manual-note', { createdAt: now.toISOString() });
		let manualCapture!: ReturnType<typeof useNoteCapture>;
		const comp = defineComponent({
			setup() {
				useNoteCapture({ note, parentNote: note, mock: false });
				manualCapture = useNoteCapture({ note: manualNote, parentNote: manualNote, mock: false });
				manualCapture.subscribe();
				return () => h('div');
			},
		});
		const app = createApp(comp);
		app.mount(document.createElement('div'));
		mountedApps.push(app);

		expect(mocks.connection.send).toHaveBeenCalledWith('sr', { id: note.id });
		expect(mocks.connection.send).toHaveBeenCalledWith('sr', { id: manualNote.id });
		mocks.connection.send.mockClear();

		await vi.advanceTimersByTimeAsync(1000 * 60 * 5 + 30_000);
		expect(mocks.connection.send).toHaveBeenCalledWith('un', { id: note.id });
		expect(mocks.connection.send).not.toHaveBeenCalledWith('un', { id: manualNote.id });

		app.unmount();
		mountedApps.splice(mountedApps.indexOf(app), 1);
	} finally {
		vi.useRealTimers();
	}
});

test('R1 & NC4: preserves live reactions and poll votes across >64 offscreen renote eviction and revalidates deleted or updated notes via show-partial-bulk', async () => {
	mocks.realtimeMode = true;
	const targetNote: Misskey.entities.Note = {
		...makeNote(),
		id: 'target-y',
		userId: 'author-1',
		user: { id: 'author-1', name: null, username: 'author', host: null, avatarUrl: '', avatarBlurhash: null, avatarDecorations: [], emojis: {}, onlineStatus: 'online' } as Misskey.entities.UserLite,
		visibility: 'public',
		text: 'Original Y',
		poll: {
			expiresAt: null,
			multiple: false,
			choices: [
				{ text: 'Opt 1', votes: 0, isVoted: false },
				{ text: 'Opt 2', votes: 0, isVoted: false },
			],
		},
	} as Misskey.entities.Note;
	const pureRenoteX: Misskey.entities.Note = {
		...makeNote(),
		id: 'renote-x',
		userId: 'renoter-1',
		user: { id: 'renoter-1', name: null, username: 'renoter', host: null, avatarUrl: '', avatarBlurhash: null, avatarDecorations: [], emojis: {}, onlineStatus: 'online' } as Misskey.entities.UserLite,
		visibility: 'public',
		text: null,
		cw: null,
		fileIds: [],
		files: [],
		poll: null,
		renoteId: targetNote.id,
		renote: {
			...targetNote,
			poll: {
				...targetNote.poll!,
				choices: targetNote.poll!.choices.map((c) => ({ ...c })),
			},
		},
	} as Misskey.entities.Note;
	const fillers = Array.from({ length: 65 }, (_, i) => ({
		...makeNote(),
		id: `filler-${i}`,
		userId: 'author-1',
		user: targetNote.user,
		visibility: 'public',
		text: `Filler ${i}`,
	} as Misskey.entities.Note));

	const list = [pureRenoteX, ...fillers, targetNote];
	const notes = shallowRef(list);
	const mountedIndices = ref<number[]>([0, ...fillers.map((_, i) => i + 1), list.length - 1]);
	const views = new Map<number, ReturnType<typeof useNote>>();
	let cache!: ReturnType<typeof useNoteViewStateCache>;

	let serverMyReaction: string | null = null;
	let editedPhase = false;
	vi.mocked(misskeyApi).mockImplementation(async (endpoint, data) => {
		if (endpoint === 'notes/reactions/create') {
			serverMyReaction = ((data as { reaction: string }).reaction) ?? null;
			return undefined as never;
		}
		if (endpoint === 'notes/reactions/delete') {
			serverMyReaction = null;
			return undefined as never;
		}
		if (endpoint === 'notes/show-partial-bulk') {
			const ids = ((data as { noteIds: string[] }).noteIds) ?? [];
			return ids
				.filter((id) => id !== 'deleted-offscreen')
				.map((id) => ({
					id,
					reactions: id === targetNote.id && serverMyReaction != null ? { [serverMyReaction]: 1 } : {},
					reactionEmojis: {},
					repliesCount: id === targetNote.id ? 9 : 2,
					renoteCount: 3,
					updatedAt: id === targetNote.id && editedPhase ? '2026-03-15T11:30:00.000Z' : null,
					myReaction: id === targetNote.id ? serverMyReaction : null,
				})) as never;
		}
		if (endpoint === 'notes/show') {
			const noteId = (data as { noteId: string }).noteId;
			if (noteId === targetNote.id) {
				return {
					...targetNote,
					text: 'Edited while unsubscribed',
					updatedAt: '2026-03-15T11:30:00.000Z',
				} as never;
			}
		}
		return undefined as never;
	});

	const Row = defineComponent({
		props: { idx: { type: Number, required: true } },
		setup(props) {
			const view = useNote({ note: list[props.idx]! }, {}, { inTimeline: true });
			views.set(props.idx, view);
			return () => h('div');
		},
	});
	const app = createApp(defineComponent({
		setup() {
			cache = useNoteViewStateCache(notes);
			provide(DI.noteViewStateCache, cache);
			return () => mountedIndices.value.map((idx) => h(Row, { key: list[idx]!.id, idx }));
		},
	}));
	app.mount(document.createElement('div'));
	mountedApps.push(app);

	mountedIndices.value = [list.length - 1];
	await nextTick();
	expect(cache.has(pureRenoteX.id)).toBe(false);

	await submitNoteReaction(targetNote.id, null, '👍');
	await Promise.resolve();
	await Promise.resolve();
	noteEvents.emit(`pollVoted:${targetNote.id}`, { userId: 'viewer', choice: 0 });

	const targetView = views.get(list.length - 1)!;
	expect(targetView.$appearNote.myReaction).toBe('👍');
	expect(targetView.$appearNote.pollChoices[0]?.isVoted).toBe(true);

	mountedIndices.value = [0, list.length - 1];
	await nextTick();
	await Promise.resolve();
	await Promise.resolve();

	const remountedRenote = views.get(0)!;
	expect(remountedRenote.$appearNote.myReaction).toBe('👍');
	expect(remountedRenote.$appearNote.reactionCount).toBe(1);
	expect(remountedRenote.$appearNote.pollChoices[0]).toEqual({ text: 'Opt 1', votes: 1, isVoted: true });

	await submitNoteReaction(targetNote.id, '👍', null);
	await Promise.resolve();
	await Promise.resolve();
	expect(targetView.$appearNote.myReaction).toBeNull();

	const deletedEvents: string[] = [];
	const updatedIds: string[] = [];
	const onDeleted = (id: string) => deletedEvents.push(id);
	const onUpdated = (n: Misskey.entities.Note) => updatedIds.push(`${n.id}:${n.text ?? ''}`);
	globalEvents.on('noteDeleted', onDeleted);
	globalEvents.on('noteUpdated', onUpdated);
	try {
		const prioritizedFirstIds = [...cache.prioritizedStates()].slice(0, 2).map((s) => s.note.id);
		expect(new Set(prioritizedFirstIds)).toEqual(new Set([pureRenoteX.id, targetNote.id]));
		editedPhase = true;
		await revalidateUnsubscribedNotes(['deleted-offscreen', targetNote.id]);
		expect(deletedEvents).toEqual(['deleted-offscreen']);
		expect(updatedIds).toEqual([`${targetNote.id}:Edited while unsubscribed`]);
		expect(targetView.$appearNote.repliesCount).toBe(9);

		const quoteParentProp = ref<Misskey.entities.Note>({
			...makeNote(),
			id: 'quote-parent-1',
			userId: 'author-1',
			user: targetNote.user,
			visibility: 'public',
			text: 'Quoting target',
			renoteId: 'nested-del-1',
			renote: { ...targetNote, id: 'nested-del-1', text: 'Nested secret' },
		} as Misskey.entities.Note);
		let quoteView!: ReturnType<typeof useNote>;
		const quoteApp = createApp(defineComponent({
			setup() {
				quoteView = useNote({
					get note() {
						return quoteParentProp.value;
					},
				}, {}, { inTimeline: true });
				return () => h('div');
			},
		}));
		quoteApp.mount(document.createElement('div'));
		mountedApps.push(quoteApp);
		expect(quoteView.appearNote.renote?.text).toBe('Nested secret');
		quoteParentProp.value = { ...quoteParentProp.value, renote: undefined };
		await nextTick();
		expect(quoteView.appearNote.renote).toBeUndefined();
		quoteApp.unmount();
		mountedApps.splice(mountedApps.indexOf(quoteApp), 1);

		const oldNote: Misskey.entities.Note = {
			...targetNote,
			id: 'hour-old-1',
			createdAt: '2026-03-15T08:00:00.000Z',
			updatedAt: '2026-03-15T08:10:00.000Z',
		} as Misskey.entities.Note;
		const oldList = shallowRef([oldNote]);
		const showOld = ref(true);
		let oldCache!: ReturnType<typeof useNoteViewStateCache>;
		let oldView!: ReturnType<typeof useNote>;
		let showDeferred = Promise.withResolvers<Misskey.entities.Note>();
		let partialCountForOld = 0;
		vi.mocked(misskeyApi).mockImplementation(async (endpoint, data) => {
			if (endpoint === 'notes/show-partial-bulk') {
				const ids = ((data as { noteIds: string[] }).noteIds) ?? [];
				if (ids.includes('hour-old-1')) partialCountForOld++;
				return ids.map((id) => ({
					id,
					reactions: {},
					reactionEmojis: {},
					repliesCount: 0,
					renoteCount: 0,
					updatedAt: id === 'hour-old-1' ? '2026-03-15T08:20:00.000Z' : null,
					myReaction: null,
					hasPoll: id === 'hour-old-1',
				})) as never;
			}
			if (endpoint === 'notes/show') {
				return showDeferred.promise as never;
			}
			return undefined as never;
		});
		const OldRow = defineComponent({
			setup() {
				oldView = useNote({ note: oldNote }, {}, { inTimeline: true });
				return () => h('div');
			},
		});
		const oldApp = createApp(defineComponent({
			setup() {
				oldCache = useNoteViewStateCache(oldList);
				provide(DI.noteViewStateCache, oldCache);
				return () => (showOld.value ? h(OldRow, { key: oldNote.id }) : null);
			},
		}));
		oldApp.mount(document.createElement('div'));
		mountedApps.push(oldApp);

		await new Promise((resolve) => window.setTimeout(resolve, 120));
		vi.useFakeTimers();
		try {
			showOld.value = false;
			await nextTick();
			showOld.value = true;
			await nextTick();
			await vi.advanceTimersByTimeAsync(150);
			expect(partialCountForOld).toBe(1);

			noteEvents.emit('pollVoted:hour-old-1', { userId: 'viewer', choice: 1 });
			expect(oldView.$appearNote.pollChoices[1]).toEqual({ text: 'Opt 2', votes: 1, isVoted: true });

			showDeferred.resolve({
				...oldNote,
				text: 'Edited hour-old note',
				updatedAt: '2026-03-15T08:20:00.000Z',
				poll: {
					expiresAt: null,
					multiple: false,
					choices: [
						{ text: 'Opt 1', votes: 0, isVoted: false },
						{ text: 'Opt 2', votes: 0, isVoted: false },
					],
				},
			});
			for (let i = 0; i < 6; i++) await Promise.resolve();
			expect(oldView.appearNote.text).toBe('Edited hour-old note');
			expect(oldView.$appearNote.pollChoices[1]).toEqual({ text: 'Opt 2', votes: 1, isVoted: true });

			showDeferred = Promise.withResolvers<Misskey.entities.Note>();
			showDeferred.resolve({
				...oldNote,
				text: 'Edited hour-old note',
				updatedAt: '2026-03-15T08:20:00.000Z',
			});
			await vi.advanceTimersByTimeAsync(20_100);
			showOld.value = false;
			await nextTick();
			showOld.value = true;
			await nextTick();
			await vi.advanceTimersByTimeAsync(150);
			expect(partialCountForOld).toBe(2);
		} finally {
			vi.useRealTimers();
		}

		oldApp.unmount();
		mountedApps.splice(mountedApps.indexOf(oldApp), 1);
	} finally {
		globalEvents.off('noteDeleted', onDeleted);
		globalEvents.off('noteUpdated', onUpdated);
		app.unmount();
		mountedApps.splice(mountedApps.indexOf(app), 1);
	}
});

test('revalidateUnsubscribedNotes honors caller updatedAt baselines, deduplicates interleaved own poll votes, and merges or scrubs nested threadRoot', async () => {
	mocks.realtimeMode = true;
	const showCalls: string[] = [];
	vi.mocked(misskeyApi).mockImplementation(async (endpoint, data) => {
		if (endpoint === 'notes/show-partial-bulk') {
			const ids = ((data as { noteIds: string[] }).noteIds) ?? [];
			return ids.map((id) => ({
				id,
				reactions: {},
				reactionEmojis: {},
				repliesCount: 0,
				renoteCount: 0,
				updatedAt: id === 'evicted-unchanged'
					? '2026-12-20T10:00:00.000Z'
					: id === 'evicted-edited'
						? '2026-12-27T12:00:00.000Z'
						: null,
				myReaction: null,
				hasPoll: false,
			})) as never;
		}
		if (endpoint === 'notes/show') {
			const id = (data as { noteId: string }).noteId;
			showCalls.push(id);
			return editableNote(id, {
				text: 'Freshly edited body',
				updatedAt: '2026-12-27T12:00:00.000Z',
			}) as never;
		}
		return undefined as never;
	});

	const baselines = new Map<string, string | null>([
		['evicted-unchanged', '2026-12-20T10:00:00.000Z'],
		['evicted-edited', '2026-12-20T10:00:00.000Z'],
	]);
	await revalidateUnsubscribedNotes(['evicted-unchanged', 'evicted-edited'], baselines);
	expect(showCalls).toEqual(['evicted-edited']);

	const skewedNewerCopy = editableNote('skewed-renote-target', {
		text: 'V2 from pure renote',
		updatedAt: '2026-12-27T12:00:00.000Z',
	});
	const { capture: skewedMountedCapture } = mountCapture({ note: skewedNewerCopy });
	const emittedUpdates: Misskey.entities.Note[] = [];
	const onNoteUpdated = (updated: Misskey.entities.Note) => emittedUpdates.push(updated);
	globalEvents.on('noteUpdated', onNoteUpdated);
	try {
		vi.mocked(misskeyApi).mockImplementation(async (endpoint, params) => {
			if (endpoint === 'notes/show-partial-bulk') {
				return [
					{
						id: 'skewed-renote-target',
						reactions: {},
						reactionEmojis: {},
						repliesCount: 0,
						renoteCount: 1,
						updatedAt: '2026-12-27T12:00:00.000Z',
						hasPoll: false,
						myReaction: null,
					},
				] as never;
			}
			if (endpoint === 'notes/show' && (params as { noteId: string }).noteId === 'skewed-renote-target') {
				return skewedNewerCopy as never;
			}
			return undefined as never;
		});
		await revalidateUnsubscribedNotes(
			['skewed-renote-target'],
			new Map([['skewed-renote-target', null]]),
			new Set(['skewed-renote-target']),
		);
		expect(emittedUpdates.map((n) => n.id)).toEqual(['skewed-renote-target']);
	} finally {
		globalEvents.off('noteUpdated', onNoteUpdated);
		skewedMountedCapture.dispose();
	}

	const pollNote = editableNote('interleaved-poll-note', {
		poll: {
			multiple: true,
			expiresAt: null,
			choices: [
				{ text: 'Choice A', votes: 0, isVoted: false },
				{ text: 'Choice B', votes: 0, isVoted: false },
			],
		},
	});
	const { state: pollState, capture: pollCapture } = mountCapture({ note: pollNote });

	noteEvents.emit('pollVoted:interleaved-poll-note', { userId: 'viewer', choice: 0 });
	noteEvents.emit('pollVoted:interleaved-poll-note', { userId: 'other-user', choice: 0 });
	noteEvents.emit('pollVoted:interleaved-poll-note', { userId: 'viewer', choice: 1 });
	noteEvents.emit('pollVoted:interleaved-poll-note', { userId: 'viewer', choice: 0 });

	expect(pollState.pollChoices[0]).toEqual({ text: 'Choice A', votes: 2, isVoted: true });
	expect(pollState.pollChoices[1]).toEqual({ text: 'Choice B', votes: 1, isVoted: true });

	noteEvents.emit('updated:interleaved-poll-note', {
		cw: null,
		text: 'Reset poll',
		updatedAt: '2026-12-27T13:00:00.000Z',
		pollVotesReset: true,
		poll: {
			multiple: true,
			expiresAt: null,
			choices: [
				{ text: 'Choice A', votes: 0, isVoted: false },
				{ text: 'Choice B', votes: 0, isVoted: false },
			],
		},
	});
	noteEvents.emit('pollVoted:interleaved-poll-note', { userId: 'viewer', choice: 0 });
	expect(pollState.pollChoices[0]).toEqual({ text: 'Choice A', votes: 1, isVoted: true });
	pollCapture.dispose();

	const rootNote = editableNote('thread-root-live', { text: 'Root original' });
	const midNote = editableNote('thread-mid-live', { text: 'Mid reply', replyId: rootNote.id });
	const leafNote = editableNote('thread-leaf-live', {
		text: 'Leaf reply',
		replyId: midNote.id,
		threadId: rootNote.id,
		reply: midNote,
		threadRoot: rootNote,
	});
	globalEvents.emit('noteUpdated', {
		...rootNote,
		text: 'Root edited live',
		updatedAt: '2026-12-27T14:00:00.000Z',
	});
	expect(mergeLiveNoteCapture(leafNote).threadRoot?.text).toBe('Root edited live');

	globalEvents.emit('noteDeleted', rootNote.id);
	expect(mergeLiveNoteCapture(leafNote).threadRoot).toBeNull();
});

test('coalesces scheduled unsubscribed revalidation, enforces cooldown, pauses when hidden, and skips connected WS subscriptions', async () => {
	vi.useFakeTimers();
	mocks.realtimeMode = true;
	const calls: string[][] = [];
	vi.mocked(misskeyApi).mockImplementation(async (endpoint, data) => {
		if (endpoint === 'notes/show-partial-bulk') {
			const ids = (data as { noteIds: string[] }).noteIds;
			calls.push(ids);
			return ids.map((id) => ({
				id,
				reactions: {},
				reactionEmojis: {},
				repliesCount: 0,
				renoteCount: 0,
			})) as never;
		}
		return [] as never;
	});

	const origVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
	const setVisibility = (state: DocumentVisibilityState) => {
		Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
		document.dispatchEvent(new Event('visibilitychange'));
	};

	const wsCoveredNote = {
		...makeNote(new Date(Date.now() - 5_000).toISOString()),
		id: 'ws-covered-note',
	} as Misskey.entities.Note;
	const { capture } = mountCapture({ note: wsCoveredNote, mock: false });
	try {
		setVisibility('visible');
		scheduleUnsubscribedNoteRevalidation('ws-covered-note');
		scheduleUnsubscribedNoteRevalidation('stale-1');
		scheduleUnsubscribedNoteRevalidation('stale-2');
		await vi.advanceTimersByTimeAsync(120);
		expect(calls).toEqual([['stale-1', 'stale-2']]);

		scheduleUnsubscribedNoteRevalidation('stale-1');
		await vi.advanceTimersByTimeAsync(150);
		expect(calls).toHaveLength(1);

		await vi.advanceTimersByTimeAsync(20_100);
		setVisibility('hidden');
		scheduleUnsubscribedNoteRevalidation('stale-1');
		scheduleUnsubscribedNoteRevalidation('stale-3');
		await vi.advanceTimersByTimeAsync(5_000);
		expect(calls).toHaveLength(1);

		setVisibility('visible');
		await vi.advanceTimersByTimeAsync(200);
		expect(calls).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(150);
		expect(calls).toEqual([['stale-1', 'stale-2'], ['stale-1', 'stale-3']]);

		scheduleUnsubscribedNoteRevalidation('evicted-then-resub');
		mountCapture({ note: { ...makeNote(new Date(Date.now() - 5_000).toISOString()), id: 'evicted-then-resub' }, mock: false });
		await vi.advanceTimersByTimeAsync(150);
		expect(calls).toEqual([['stale-1', 'stale-2'], ['stale-1', 'stale-3'], ['evicted-then-resub']]);
	} finally {
		capture.dispose();
		if (origVisibility) {
			Object.defineProperty(document, 'visibilityState', origVisibility);
		} else {
			Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
		}
		vi.useRealTimers();
	}
});

test('adaptive fallback polling relaxes interval, pauses when hidden, backs off on unchanged responses, and resets on diff change', async () => {
	vi.useFakeTimers();
	mocks.realtimeMode = false;
	const calls: Array<{ ids: string[]; options: unknown }> = [];
	let replyCount = 2;
	vi.mocked(misskeyApi).mockImplementation(async (endpoint, data, _sig, _tok, options) => {
		if (endpoint === 'notes/show-partial-bulk') {
			const ids = (data as { noteIds: string[] }).noteIds;
			calls.push({ ids, options });
			return ids.map((id) => ({
				id,
				reactions: {},
				reactionEmojis: {},
				repliesCount: replyCount,
				renoteCount: 3,
			})) as never;
		}
		return [] as never;
	});

	const origVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
	const setVisibility = (state: DocumentVisibilityState) => {
		Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
		document.dispatchEvent(new Event('visibilitychange'));
	};

	const freshNote = {
		...makeNote(new Date(Date.now() - 5_000).toISOString()),
		id: 'poll-note-1',
	} as Misskey.entities.Note;
	setVisibility('visible');
	const { capture } = mountCapture({ note: freshNote, mock: false });
	try {
		await vi.advanceTimersByTimeAsync(19_000);
		expect(calls).toHaveLength(0);

		await vi.advanceTimersByTimeAsync(1_500);
		expect(calls).toHaveLength(1);
		expect(calls[0]!.options).toEqual({ silent: true, priority: 'low' });

		await vi.advanceTimersByTimeAsync(20_500);
		expect(calls).toHaveLength(2);

		await vi.advanceTimersByTimeAsync(25_000);
		expect(calls).toHaveLength(2);
		await vi.advanceTimersByTimeAsync(5_500);
		expect(calls).toHaveLength(3);

		replyCount = 4;
		await vi.advanceTimersByTimeAsync(45_500);
		expect(calls).toHaveLength(4);

		await vi.advanceTimersByTimeAsync(20_500);
		expect(calls).toHaveLength(5);

		setVisibility('hidden');
		await vi.advanceTimersByTimeAsync(60_000);
		expect(calls).toHaveLength(5);

		setVisibility('visible');
		await vi.advanceTimersByTimeAsync(1_000);
		expect(calls).toHaveLength(5);
		await vi.advanceTimersByTimeAsync(600);
		expect(calls).toHaveLength(6);
	} finally {
		capture.dispose();
		if (origVisibility) {
			Object.defineProperty(document, 'visibilityState', origVisibility);
		} else {
			Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
		}
		vi.useRealTimers();
	}
});

test('P1-4: evicts pure-default offscreen NoteViewState entries while retaining dirty views and revalidating evicted notes on remount', async () => {
	vi.useFakeTimers();
	mocks.realtimeMode = true;
	try {
		const longText = 'x'.repeat(600);
		const cleanLong = { ...makeNote(), id: 'clean-long', text: longText } as Misskey.entities.Note;
		const cleanPoll = {
			...makeNote(),
			id: 'clean-poll',
			text: 'Untouched poll',
			poll: { expiresAt: null, multiple: false, choices: [{ text: 'Yes', votes: 1, isVoted: false }] },
		} as Misskey.entities.Note;
		const dirtyCollapsed = { ...makeNote(), id: 'dirty-collapsed', text: longText } as Misskey.entities.Note;
		const dirtyRenoteCollapsed = { ...makeNote(), id: 'dirty-renote-collapsed', text: 'renote toggle' } as Misskey.entities.Note;
		const dirtyReplyCollapsed = { ...makeNote(), id: 'dirty-reply-collapsed', text: 'reply toggle' } as Misskey.entities.Note;
		const dirtyMuted = { ...makeNote(), id: 'dirty-muted', text: 'muted toggle' } as Misskey.entities.Note;
		const dirtyShowContent = { ...makeNote(), id: 'dirty-cw', cw: 'warn', text: 'hidden' } as Misskey.entities.Note;
		const dirtyTranslation = { ...makeNote(), id: 'dirty-translation', text: 'hello' } as Misskey.entities.Note;
		const dirtyPollResult = {
			...makeNote(),
			id: 'dirty-poll-result',
			text: 'poll result toggle',
			poll: { expiresAt: null, multiple: false, choices: [{ text: 'A', votes: 2, isVoted: false }] },
		} as Misskey.entities.Note;
		const dirtyMediaHidden = { ...makeNote(), id: 'dirty-media', text: 'media toggle' } as Misskey.entities.Note;
		const dirtyVotedPoll = {
			...makeNote(),
			id: 'dirty-voted-poll',
			text: 'voted poll',
			poll: { expiresAt: null, multiple: false, choices: [{ text: 'Opt', votes: 0, isVoted: false }] },
		} as Misskey.entities.Note;
		const fillers = Array.from({ length: 66 }, (_, i) => ({
			...makeNote(),
			id: `clean-filler-${i}`,
			text: `Filler ${i}`,
		} as Misskey.entities.Note));

		const list = [
			cleanLong,
			cleanPoll,
			dirtyCollapsed,
			dirtyRenoteCollapsed,
			dirtyReplyCollapsed,
			dirtyMuted,
			dirtyShowContent,
			dirtyTranslation,
			dirtyPollResult,
			dirtyMediaHidden,
			dirtyVotedPoll,
			...fillers,
		];
		const notes = shallowRef(list);
		const mountedIndices = ref<number[]>(list.map((_, i) => i));
		const views = new Map<string, ReturnType<typeof useNote>>();
		const pollMaps = new Map<string, Map<string, ReturnType<typeof ref<boolean>>>>();
		const mediaMaps = new Map<string, Map<string, boolean>>();
		let cache!: ReturnType<typeof useNoteViewStateCache>;
		const revalidatedIds: string[] = [];

		vi.mocked(misskeyApi).mockImplementation(async (endpoint, data) => {
			if (endpoint === 'notes/show-partial-bulk') {
				const ids = ((data as { noteIds: string[] }).noteIds) ?? [];
				revalidatedIds.push(...ids);
				return ids.map((id) => ({
					id,
					reactions: {},
					reactionEmojis: {},
					repliesCount: 0,
					renoteCount: 0,
					updatedAt: null,
					myReaction: null,
				})) as never;
			}
			return undefined as never;
		});

		const Row = defineComponent({
			props: { idx: { type: Number, required: true } },
			setup(props) {
				const item = list[props.idx]!;
				const view = useNote({ note: item }, {}, { inTimeline: true });
				views.set(item.id, view);
				const state = cache.get(item.id);
				if (state) {
					pollMaps.set(item.id, state.pollResults);
					mediaMaps.set(item.id, state.mediaHidden);
				}
				return () => h('div');
			},
		});
		const app = createApp(defineComponent({
			setup() {
				cache = useNoteViewStateCache(notes);
				provide(DI.noteViewStateCache, cache);
				return () => mountedIndices.value.map((idx) => h(Row, { key: list[idx]!.id, idx }));
			},
		}));
		app.mount(document.createElement('div'));
		mountedApps.push(app);

		views.get(dirtyCollapsed.id)!.collapsed.value = false;
		views.get(dirtyRenoteCollapsed.id)!.renoteCollapsed.value = true;
		views.get(dirtyReplyCollapsed.id)!.inReplyToCollapsed.value = true;
		views.get(dirtyMuted.id)!.muted.value = 'sensitiveMute';
		views.get(dirtyShowContent.id)!.showContent.value = true;
		views.get(dirtyTranslation.id)!.translation.value = { sourceLang: 'en', text: 'translated' };
		cache.get(dirtyTranslation.id)!.translationVersion.value = '\0hello\0';
		pollMaps.get(dirtyPollResult.id)!.set(dirtyPollResult.id, ref(true));
		mediaMaps.get(dirtyMediaHidden.id)!.set('file-1', false);
		noteEvents.emit(`pollVoted:${dirtyVotedPoll.id}`, { userId: 'viewer', choice: 0 });
		noteEvents.emit(`reacted:${cleanLong.id}`, { userId: 'alice', reaction: '🎉' });

		mountedIndices.value = [];
		await nextTick();

		expect(cache.offscreenCaptureCount).toBe(64);
		expect(cache.has(cleanLong.id)).toBe(false);
		expect(cache.has(cleanPoll.id)).toBe(false);
		expect(cache.has(dirtyCollapsed.id)).toBe(true);
		expect(cache.has(dirtyRenoteCollapsed.id)).toBe(true);
		expect(cache.has(dirtyReplyCollapsed.id)).toBe(true);
		expect(cache.has(dirtyMuted.id)).toBe(true);
		expect(cache.has(dirtyShowContent.id)).toBe(true);
		expect(cache.has(dirtyTranslation.id)).toBe(true);
		expect(cache.has(dirtyPollResult.id)).toBe(true);
		expect(cache.has(dirtyMediaHidden.id)).toBe(true);
		expect(cache.has(dirtyVotedPoll.id)).toBe(true);

		revalidatedIds.length = 0;
		mountedIndices.value = [0, 2, 3, 4, 5, 6, 7, 8, 9, 10];
		await nextTick();
		expect(views.get(cleanLong.id)!.$appearNote.reactionCount).toBe(1);

		await vi.advanceTimersByTimeAsync(200);
		expect(revalidatedIds).toContain(cleanLong.id);
		expect(views.get(dirtyCollapsed.id)!.collapsed.value).toBe(false);
		expect(views.get(dirtyRenoteCollapsed.id)!.renoteCollapsed.value).toBe(true);
		expect(views.get(dirtyReplyCollapsed.id)!.inReplyToCollapsed.value).toBe(true);
		expect(views.get(dirtyMuted.id)!.muted.value).toBe('sensitiveMute');
		expect(views.get(dirtyShowContent.id)!.showContent.value).toBe(true);
		expect(views.get(dirtyTranslation.id)!.translation.value?.text).toBe('translated');
		expect(views.get(dirtyVotedPoll.id)!.$appearNote.pollChoices[0]).toEqual({ text: 'Opt', votes: 1, isVoted: true });
		expect(cache.get(dirtyPollResult.id)?.pollResults.get(dirtyPollResult.id)?.value).toBe(true);
		expect(cache.get(dirtyMediaHidden.id)?.mediaHidden.get('file-1')).toBe(false);

		app.unmount();
		mountedApps.splice(mountedApps.indexOf(app), 1);
	} finally {
		vi.useRealTimers();
	}
});
