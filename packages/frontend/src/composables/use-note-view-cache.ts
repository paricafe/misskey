/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { onUnmounted, watch } from 'vue';
import type { Ref } from 'vue';
import * as Misskey from 'misskey-js';
import type { NoteViewState } from '@/composables/use-note.js';
import { scheduleUnsubscribedNoteRevalidation } from '@/composables/use-note-capture.js';
import type { NoteCapture } from '@/composables/use-note-capture.js';

export const MAX_OFFSCREEN_CAPTURES = 64;

function getAppearTarget(note: Misskey.entities.Note): Misskey.entities.Note {
	if (!note.isHidden && Misskey.note.isPureRenote(note) && note.renote != null) {
		return note.renote;
	}
	return note;
}

function isRetainedOffscreenViewState(state: NoteViewState): boolean {
	return state.dirtyView
		|| state.showContent
		|| state.translation.value != null
		|| state.translating.value
		|| state.pollResults.size > 0
		|| state.mediaHidden.size > 0
		|| state.flushedPollChoices != null;
}

function flushCaptureSnapshot(state: NoteViewState, capture: NoteCapture): void {
	const target = getAppearTarget(state.note);
	const snap = capture.$note;
	target.repliesCount = snap.repliesCount;
	target.renoteCount = snap.renoteCount;
	target.reactionCount = snap.reactionCount;
	target.myReaction = snap.myReaction;
	target.reactions = { ...snap.reactions };
	target.reactionEmojis = { ...snap.reactionEmojis };
	if (
		target.poll != null
		&& snap.pollChoices.length === target.poll.choices.length
		&& (state.flushedPollChoices != null || snap.pollChoices.some((c, i) => {
			const b = target.poll!.choices[i];
			return !b || c.votes !== b.votes || c.isVoted !== b.isVoted || c.text !== b.text;
		}))
	) {
		state.flushedPollChoices = snap.pollChoices.map(choice => ({ ...choice }));
		state.dirtyView = true;
	}
}

export class NoteViewStateCache extends Map<string, NoteViewState> {
	private readonly mountedCounts = new Map<string, number>();
	private readonly offscreenLru = new Map<string, NoteCapture>();
	private readonly evictedIds = new Set<string>();

	constructor(private readonly maxOffscreenCaptures = MAX_OFFSCREEN_CAPTURES) {
		super();
	}

	public get offscreenCaptureCount(): number {
		return this.offscreenLru.size;
	}

	public *prioritizedStates(): IterableIterator<NoteViewState> {
		const yielded = new Set<string>();
		for (const id of this.mountedCounts.keys()) {
			const state = this.get(id);
			if (state != null) {
				yielded.add(id);
				yield state;
			}
		}
		const offscreenIds = [...this.offscreenLru.keys()];
		for (let i = offscreenIds.length - 1; i >= 0; i--) {
			const id = offscreenIds[i]!;
			if (yielded.has(id)) continue;
			const state = this.get(id);
			if (state != null) {
				yielded.add(id);
				yield state;
			}
		}
		for (const [id, state] of this) {
			if (yielded.has(id)) continue;
			yielded.add(id);
			yield state;
		}
	}

	public acquireCapture(id: string, factory: () => NoteCapture, appearTargetId?: string): NoteCapture {
		this.mountedCounts.set(id, (this.mountedCounts.get(id) ?? 0) + 1);
		this.offscreenLru.delete(id);
		const wasEvicted = this.evictedIds.delete(id);
		const existing = this.get(id);
		if (existing?.capture != null) {
			if (existing.capture.needsRevalidation?.()) {
				scheduleUnsubscribedNoteRevalidation(id);
				const target = getAppearTarget(existing.note);
				if (target.id !== id) {
					scheduleUnsubscribedNoteRevalidation(target.id);
				}
			}
			return existing.capture;
		}
		if (existing != null) {
			scheduleUnsubscribedNoteRevalidation(id);
			const target = getAppearTarget(existing.note);
			if (target.id !== id) {
				scheduleUnsubscribedNoteRevalidation(target.id);
			}
		} else if (wasEvicted) {
			scheduleUnsubscribedNoteRevalidation(id);
			if (appearTargetId != null && appearTargetId !== id) {
				scheduleUnsubscribedNoteRevalidation(appearTargetId);
			}
		}
		const capture = factory();
		if (existing != null) {
			existing.capture = capture;
		}
		return capture;
	}

	public releaseCapture(id: string, state: NoteViewState): void {
		const prevCount = this.mountedCounts.get(id) ?? 0;
		const nextCount = prevCount - 1;
		if (!this.has(id)) {
			if (nextCount <= 0) {
				this.mountedCounts.delete(id);
				this.offscreenLru.delete(id);
				state.capture?.dispose();
				state.capture = null;
			} else {
				this.mountedCounts.set(id, nextCount);
			}
			return;
		}
		this.set(id, state);
		if (nextCount > 0) {
			this.mountedCounts.set(id, nextCount);
			return;
		}
		this.mountedCounts.delete(id);
		if (state.capture == null) {
			this.offscreenLru.delete(id);
			return;
		}
		this.offscreenLru.delete(id);
		this.offscreenLru.set(id, state.capture);
		while (this.offscreenLru.size > this.maxOffscreenCaptures) {
			const oldest = this.offscreenLru.entries().next().value;
			if (oldest === undefined) break;
			const [evictId, evictCapture] = oldest;
			this.offscreenLru.delete(evictId);
			const evictState = this.get(evictId);
			if (evictState != null) {
				flushCaptureSnapshot(evictState, evictCapture);
				if (evictState.capture === evictCapture) {
					evictState.capture = null;
				}
			}
			evictCapture.dispose();
			if (evictState != null && !this.mountedCounts.has(evictId) && !isRetainedOffscreenViewState(evictState)) {
				this.delete(evictId);
				this.evictedIds.add(evictId);
			}
		}
	}

	public prune(retained: ReadonlySet<string>): void {
		for (const id of this.evictedIds) {
			if (!retained.has(id)) this.evictedIds.delete(id);
		}
		for (const [id, state] of this) {
			if (retained.has(id)) continue;
			this.offscreenLru.delete(id);
			this.mountedCounts.delete(id);
			state.capture?.dispose();
			state.capture = null;
			this.delete(id);
		}
	}

	public disposeAll(): void {
		const disposed = new Set<NoteCapture>();
		for (const state of this.values()) {
			if (state.capture != null && !disposed.has(state.capture)) {
				disposed.add(state.capture);
				state.capture.dispose();
			}
			state.capture = null;
		}
		for (const capture of this.offscreenLru.values()) {
			if (!disposed.has(capture)) {
				disposed.add(capture);
				capture.dispose();
			}
		}
		this.offscreenLru.clear();
		this.mountedCounts.clear();
		this.evictedIds.clear();
		this.clear();
	}
}

export function useNoteViewStateCache(
	notes: Readonly<Ref<Misskey.entities.Note[]>>,
	maxOffscreenCaptures = MAX_OFFSCREEN_CAPTURES,
): NoteViewStateCache {
	const cache = new NoteViewStateCache(maxOffscreenCaptures);
	watch(() => notes.value.map(note => note.id), ids => {
		cache.prune(new Set(ids));
	}, { flush: 'post' });
	onUnmounted(() => {
		cache.disposeAll();
	});
	return cache;
}
