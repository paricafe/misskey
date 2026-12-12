/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import './setup-runtime-i18n.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockDriveFile } from './drive-file-fixture.js';
import type { entities } from 'misskey-js';
import { isPakkiNoteDeleted } from '@/core/entity-store.js';
import { buildNoteMenuItems, buildUserMenuItems } from '@/host/note-and-user-menus.js';
import * as externalLink from '@/overlays/PakkiExternalLink.js';
import * as overlays from '@/overlays/PakkiOverlayHost.js';
import type { PakkiMenuButtonItem } from '@/overlays/pakki-menu-types.js';
import * as api from '@/runtime/api.js';
import * as events from '@/runtime/global-events.js';
import { i18n } from '@/runtime/i18n.js';
import * as session from '@/runtime/session.js';

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe('Pakki note and user menus', () => {
	it('keeps a cancelled or failed deletion visible and only shows progress for slow requests', async () => {
		vi.useFakeTimers();
		const me = { id: 'me', username: 'alice', host: null } as session.AccountWithToken;
		vi.spyOn(session, 'getAccount').mockReturnValue(me);
		const pending = Promise.withResolvers<void>();
		const request = vi.spyOn(api, 'pakkiApi').mockResolvedValueOnce({}) // notes/state
			.mockRejectedValueOnce(new Error('Not deleted'))
			.mockResolvedValueOnce(undefined)
			.mockReturnValueOnce(pending.promise);
		vi.spyOn(overlays, 'pakkiConfirm').mockResolvedValueOnce({ canceled: true }).mockResolvedValue({ canceled: false });
		const onError = vi.spyOn(overlays, 'showPakkiApiError').mockResolvedValue(undefined);
		const done = vi.fn();
		const progress = vi.spyOn(overlays, 'pakkiWaiting').mockReturnValue(done);
		const deleted = vi.spyOn(events, 'emitGlobalEvent').mockImplementation(() => {});
		const note: entities.Note = {
			id: 'delete-local', userId: me.id, user: me, text: 'Sample', createdAt: '2026-03-15T10:00:00.000Z',
			visibility: 'public', reactionAcceptance: null, reactionEmojis: {}, reactions: {},
			reactionCount: 0, renoteCount: 0, repliesCount: 0,
		};
		const button = buildNoteMenuItems(note, {}).find((item): item is PakkiMenuButtonItem =>
			item != null && 'action' in item && 'text' in item && item.text === i18n.ts.delete);
		if (!button) throw new Error('Missing delete action');
		const remove = () => button.action({} as Parameters<PakkiMenuButtonItem['action']>[0]);
		await remove();
		expect(request).not.toHaveBeenCalledWith('notes/delete', expect.anything());
		await remove();
		expect(onError).toHaveBeenCalledWith('notes/delete', expect.objectContaining({ message: 'Not deleted' }));
		expect(deleted).not.toHaveBeenCalled();
		expect(isPakkiNoteDeleted(note.id)).toBe(false);
		await remove();
		expect(deleted).toHaveBeenCalledWith('noteDeleted', note.id);
		expect(isPakkiNoteDeleted(note.id)).toBe(true);
		await vi.advanceTimersByTimeAsync(500);
		expect(progress).not.toHaveBeenCalled();
		const job = remove();
		await vi.advanceTimersByTimeAsync(310);
		expect(progress).toHaveBeenCalledOnce();
		expect(deleted).toHaveBeenCalledOnce();
		pending.resolve();
		await job;
		expect(done).toHaveBeenCalledWith();
		expect(deleted).toHaveBeenCalledTimes(2);
	});

	it('opens the link menu from the selected remote user or note action, including URI-only profiles', () => {
		vi.spyOn(session, 'getAccount').mockReturnValue(null);
		const open = vi.spyOn(externalLink, 'openExternalLinkMenu').mockReturnValue(true);
		const user = { id: 'u', username: 'bob', host: 'remote.example', uri: 'https://remote.example/users/u' } as entities.UserDetailed;
		const note = { id: 'n', uri: 'https://remote.example/notes/n' } as entities.Note;
		const anchor: HTMLElement = window.document.createElement('button');
		for (const items of [buildUserMenuItems(user), buildNoteMenuItems(note, {})]) {
			const action = items.find((item): item is PakkiMenuButtonItem =>
				item != null && 'action' in item && 'text' in item && item.text === i18n.ts.showOnRemote,
			);
			if (!action) throw new Error('Missing remote link action');
			action.action({ currentTarget: anchor } as Parameters<PakkiMenuButtonItem['action']>[0]);
		}
		expect(open.mock.calls).toEqual([[user.uri, anchor], [note.uri, anchor]]);
	});

	it('keeps links but skips copying missing text, including on a media-only quote', () => {
		vi.spyOn(session, 'getAccount').mockReturnValue(null);
		const original = { id: 'original', text: 'Original post' } as entities.Note;
		const image = { id: 'photo', files: [createMockDriveFile()], text: null } as entities.Note;
		const copy = expect.objectContaining({ text: i18n.ts.copyContent });
		const link = expect.objectContaining({ text: i18n.ts.copyLink });
		expect(buildNoteMenuItems(image, {})).not.toContainEqual(copy);
		expect(buildNoteMenuItems(image, {})).toContainEqual(link);
		expect(buildNoteMenuItems({ ...image, renote: original }, {})).not.toContainEqual(copy);
		expect(buildNoteMenuItems({ ...image, files: [], renote: original }, {})).toContainEqual(copy);
	});

	it('omits only the action already shown on the profile and keeps cross-server chat elsewhere', () => {
		const me = { id: 'me', username: 'alice', host: null } as session.AccountWithToken;
		const remote = { id: 'other', username: 'bob', host: 'remote.example' } as entities.UserDetailed;
		vi.spyOn(session, 'getAccount').mockReturnValue(me);
		const instance = session.getInstance();
		const getInstance = vi.spyOn(session, 'getInstance').mockReturnValue({ ...instance, federation: 'all' });
		const edit = expect.objectContaining({ text: i18n.ts.editProfile });
		const chat = expect.objectContaining({ to: '/chat/user/other' });
		expect(buildUserMenuItems(me)).toContainEqual(edit);
		expect(buildUserMenuItems(me, undefined, 'editProfile')).not.toContainEqual(edit);
		expect(buildUserMenuItems(remote)).toContainEqual(chat);
		expect(buildUserMenuItems(remote, undefined, 'chat')).not.toContainEqual(chat);
		getInstance.mockReturnValue({ ...instance, federation: 'none' });
		expect(buildUserMenuItems(remote)).not.toContainEqual(chat);
		expect(buildUserMenuItems({ ...remote, host: null })).toContainEqual(chat);
	});
});
