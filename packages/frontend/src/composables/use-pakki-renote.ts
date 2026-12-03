/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, reactive, ref } from 'vue';
import type * as Misskey from 'misskey-js';

type Visibility = (typeof Misskey.noteVisibilities)[number];

const myRenotedMap = reactive<Record<string, boolean>>({});

export function getPakkiMyRenoted(noteId: string): boolean | undefined {
	return myRenotedMap[noteId];
}

export function setPakkiMyRenoted(noteId: string, value: boolean): void {
	myRenotedMap[noteId] = value;
}

export function resetPakkiRenoteTracker(): void {
	for (const key of Object.keys(myRenotedMap)) {
		delete myRenotedMap[key];
	}
}

export function smallerRenoteVisibility(a: Visibility, b: Visibility): Visibility {
	if (a === 'specified' || b === 'specified') return 'specified';
	if (a === 'followers' || b === 'followers') return 'followers';
	if (a === 'home' || b === 'home') return 'home';
	return 'public';
}

export type UsePakkiRenoteOptions = {
	getNoteId: () => string;
	getRenoteCount: () => number;
	canRenote: () => boolean;
	initialIsMyPureRenote?: boolean;
	checkServerRenoteState: () => Promise<boolean>;
	onCreateRenote: () => Promise<boolean | void>;
	onDeleteRenote: () => Promise<boolean | void>;
};

export function usePakkiRenote(options: UsePakkiRenoteOptions) {
	if (options.initialIsMyPureRenote) {
		const initialId = options.getNoteId();
		if (getPakkiMyRenoted(initialId) === undefined) {
			setPakkiMyRenoted(initialId, true);
		}
	}

	const busy = ref(false);
	const isRenoted = computed(() => getPakkiMyRenoted(options.getNoteId()) === true);

	const hydrateServerState = async (): Promise<void> => {
		const noteId = options.getNoteId();
		if (busy.value || getPakkiMyRenoted(noteId) !== undefined || options.getRenoteCount() <= 0) {
			return;
		}
		const state = await options.checkServerRenoteState();
		if (getPakkiMyRenoted(noteId) === undefined) {
			setPakkiMyRenoted(noteId, state);
		}
	};

	const toggle = async (): Promise<void> => {
		if (busy.value || !options.canRenote()) {
			return;
		}
		busy.value = true;
		try {
			const noteId = options.getNoteId();
			let known = getPakkiMyRenoted(noteId);
			if (known === undefined) {
				if (options.getRenoteCount() > 0) {
					known = await options.checkServerRenoteState();
					setPakkiMyRenoted(noteId, known);
				} else {
					known = false;
				}
			}

			if (known) {
				const result = await options.onDeleteRenote();
				if (result !== false) {
					setPakkiMyRenoted(noteId, false);
				}
			} else {
				const result = await options.onCreateRenote();
				if (result !== false) {
					setPakkiMyRenoted(noteId, true);
				}
			}
		} finally {
			busy.value = false;
		}
	};

	return {
		isRenoted,
		busy,
		hydrateServerState,
		toggle,
	};
}
