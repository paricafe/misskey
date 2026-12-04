/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import '@/../test/setup-i18n.js';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { parseDirectParticipantsParam } from '@/core/direct-message.js';
import { idbGet, idbSet } from '@/core/idb.js';
import { getStoreVal, hydrateLegacyAccountDeviceStore, reloadPreferencesFromStorage, setStoreVal } from '@/core/preferences.js';
import { parsePakkiRoute } from '@/core/router.js';
import { NoteReactions } from '@/note/NoteReactions.js';
import { computeInitialPostFormState } from '@/shell/layout-rules.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function installMockIndexedDb(initial: Record<string, unknown> = {}) {
	const store = new Map<string, unknown>(Object.entries(initial));
	const makeReq = (run: () => unknown) => {
		const req: Record<string, unknown> = { result: undefined };
		queueMicrotask(() => {
			req.result = run();
			if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
		});
		return req;
	};
	const db = {
		objectStoreNames: { contains: () => true },
		createObjectStore: () => ({}),
		transaction: () => ({
			objectStore: () => ({
				get: (k: string) => makeReq(() => store.get(k)),
				put: (v: unknown, k: string) => makeReq(() => {
					store.set(k, v);
					return k;
				}),
				clear: () => makeReq(() => {
					store.clear();
					return undefined;
				}),
			}),
		}),
	};
	Object.defineProperty(window, 'indexedDB', {
		configurable: true,
		value: {
			open: () => makeReq(() => db),
		},
	});
	return store;
}

describe('pakki P1 review fixes', () => {
	afterEach(() => {
		window.localStorage.clear();
		vi.restoreAllMocks();
	});

	test('computeInitialPostFormState preserves narrower user visibility when replying to home', () => {
		expect(computeInitialPostFormState({
			rememberNoteVisibility: true,
			storedVisibility: 'followers',
			storedLocalOnly: false,
			defaultVisibility: 'public',
			defaultLocalOnly: false,
			replyVisibility: 'home',
		}).visibility).toBe('followers');

		expect(computeInitialPostFormState({
			rememberNoteVisibility: false,
			storedVisibility: 'public',
			storedLocalOnly: false,
			defaultVisibility: 'specified',
			defaultLocalOnly: false,
			replyVisibility: 'followers',
		}).visibility).toBe('specified');

		expect(computeInitialPostFormState({
			rememberNoteVisibility: false,
			storedVisibility: 'public',
			storedLocalOnly: false,
			defaultVisibility: 'public',
			defaultLocalOnly: false,
			replyVisibility: 'followers',
		}).visibility).toBe('followers');

		expect(computeInitialPostFormState({
			rememberNoteVisibility: false,
			storedVisibility: 'public',
			storedLocalOnly: false,
			defaultVisibility: 'public',
			defaultLocalOnly: false,
			isSilenced: true,
		}).visibility).toBe('home');

		expect(computeInitialPostFormState({
			rememberNoteVisibility: true,
			storedVisibility: 'followers',
			storedLocalOnly: false,
			defaultVisibility: 'followers',
			defaultLocalOnly: false,
			hasChannel: true,
		})).toEqual({ visibility: 'public', localOnly: true });
	});

	test('hydrateLegacyAccountDeviceStore reads per-account pizzax IDB visibility/localOnly and keeps sync on setStoreVal', async () => {
		window.localStorage.setItem('account', JSON.stringify({ id: 'u-acct-1' }));
		const idbStore = installMockIndexedDb({
			'pizzax::base::u-acct-1': { visibility: 'followers', localOnly: true },
		});
		reloadPreferencesFromStorage();
		await hydrateLegacyAccountDeviceStore('u-acct-1');
		expect(getStoreVal('visibility')).toBe('followers');
		expect(getStoreVal('localOnly')).toBe(true);
		expect(window.localStorage.getItem('miux:pakki:visibility:u-acct-1')).toBe('followers');
		expect(window.localStorage.getItem('miux:pakki:localOnly:u-acct-1')).toBe('true');

		setStoreVal('visibility', 'home');
		await new Promise((r) => window.setTimeout(r, 15));
		expect(idbStore.get('pizzax::base::u-acct-1')).toEqual({ visibility: 'home', localOnly: true });
		expect(await idbGet('pizzax::base::u-acct-1')).toEqual({ visibility: 'home', localOnly: true });
		await idbSet('pizzax::base::u-acct-1', { visibility: 'specified', localOnly: false });
		expect(await idbGet('pizzax::base::u-acct-1')).toEqual({ visibility: 'specified', localOnly: false });
	});

	test('parsePakkiRoute and parseDirectParticipantsParam do not throw on malformed percent encodings', () => {
		expect(() => parsePakkiRoute('/tags/%E0%A4%A')).not.toThrow();
		expect(parsePakkiRoute('/tags/%E0%A4%A').name).toBe('tag');
		expect(() => parsePakkiRoute('/@%zz')).not.toThrow();
		expect(() => parseDirectParticipantsParam('%E0%A4%A,u2', 'me')).not.toThrow();
		expect(parseDirectParticipantsParam('%E0%A4%A,u2', 'me')).toEqual([]);
	});

	test('NoteReactions handles missing reactions map without throwing', () => {
		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		const root = createRoot(container);
		act(() => {
			root.render(
				<NoteReactions
					noteId="n1"
					reactions={undefined as unknown as Record<string, number>}
					myReaction={null}
				/>,
			);
		});
		expect(container.innerHTML).toBe('');
		act(() => root.unmount());
		container.remove();
	});
});
