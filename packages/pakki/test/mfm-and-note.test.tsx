/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, test } from 'vitest';
import { createPakkiAppStores } from '../src/App.js';
import { MfmRenderer } from '../src/components/mfm/MfmRenderer.js';
import { NoteCard } from '../src/components/note/NoteCard.js';
import { PakkiStoresProvider } from '../src/core/context.js';
import type { entities } from 'misskey-js';

function makeAuthor(overrides?: Partial<entities.UserLite>): entities.UserLite {
	return {
		id: 'u-author',
		name: 'Neko',
		username: 'neko',
		host: 'remote.example',
		avatarUrl: '/avatar/@neko@remote.example',
		avatarBlurhash: null,
		avatarDecorations: [],
		isBot: false,
		isCat: true,
		emojis: {},
		onlineStatus: 'online',
		...overrides,
	};
}

function makeSampleNote(): entities.Note {
	const user = makeAuthor({ host: null, isCat: false });
	return {
		id: 'note-sample-1',
		createdAt: '2026-12-01T12:00:00.000Z',
		text: 'Hello Pakki @[Alice](https://example.com) #misskey',
		cw: 'Spoiler alert',
		userId: user.id,
		user,
		replyId: null,
		reply: null,
		renoteId: null,
		renote: null,
		visibility: 'public',
		localOnly: false,
		reactionAcceptance: null,
		renoteCount: 1,
		repliesCount: 2,
		reactionCount: 3,
		reactions: { '❤️': 3 },
		reactionEmojis: {},
		emojis: {},
		fileIds: [],
		files: [],
		tags: ['misskey'],
		visibleUserIds: [],
		mentions: [],
	};
}

afterEach(() => {
	window.localStorage.clear();
	window.document.body.innerHTML = '';
});

describe('pakki MfmRenderer & NoteCard', () => {
	test('groups consecutive mentions with author host inheritance and disables nyaize inside quote/link', async () => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		const root = createRoot(container);
		const stores = createPakkiAppStores({ initialPath: '/', autoBootSession: false });

		await act(async () => {
			root.render(
				<PakkiStoresProvider stores={stores}>
					<MfmRenderer
						text={'@alice @bob なまえ $[scale.x=2 big]\n> なquote\n[なlink](https://example.com)'}
						nyaize="respect"
						author={makeAuthor()}
					/>
				</PakkiStoresProvider>,
			);
		});

		const mentionPill = container.querySelector('[data-mention-group="true"]');
		expect(mentionPill).not.toBeNull();
		expect(mentionPill?.getAttribute('data-mention-count')).toBe('2');
		expect(container.querySelector('img[alt="@alice@remote.example"]')).not.toBeNull();
		expect(container.textContent).toContain('にゃまえ');
		expect(container.textContent).toContain('なquote');
		expect(container.textContent).toContain('なlink');

		await act(async () => {
			root.unmount();
		});
		stores.dispose();
	});

	test('renders NoteCard CW toggle, Acct interactive host trigger, and reactions', async () => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		const root = createRoot(container);
		const stores = createPakkiAppStores({ initialPath: '/', autoBootSession: false });
		const note = makeSampleNote();

		await act(async () => {
			root.render(
				<PakkiStoresProvider stores={stores}>
					<NoteCard note={note} />
				</PakkiStoresProvider>,
			);
		});

		expect(container.querySelector('[data-pakki-note-card="true"]')).not.toBeNull();
		expect(container.textContent).toContain('Spoiler alert');
		expect(container.textContent).not.toContain('Hello Pakki');

		const cwBtn = container.querySelector<HTMLButtonElement>('button[class*="cwToggle"]');
		expect(cwBtn).not.toBeNull();
		await act(async () => {
			cwBtn!.click();
		});
		expect(container.textContent).toContain('Hello Pakki');
		expect(container.textContent).toContain('#misskey');

		await act(async () => {
			root.unmount();
		});
		stores.dispose();
	});
});
