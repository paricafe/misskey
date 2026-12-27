/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { NOTE_FILE_NOT_FOUND_ERROR_ID, NOTE_HISTORY_LIMIT_ERROR_ID } from '@/core/NoteUpdateService.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { endpointRegistry } from '@/server/api/endpoint-list.js';
import Connection from '@/server/api/stream/Connection.js';

const { meta } = endpointRegistry['notes/update'];

function createEndpoint(
	note: { id: string; userId: string; text: string | null; cw: string | null; fileIds: string[]; hasPoll?: boolean },
	noteUpdateService: { update: ReturnType<typeof vi.fn> },
) {
	return endpointRegistry['notes/update'].create({
		usersRepository: { findOneByOrFail: vi.fn().mockResolvedValue({ id: note.userId }) },
		driveFilesRepository: {},
		getterService: { getNote: vi.fn().mockResolvedValue(note) },
		noteEntityService: { pack: vi.fn() },
		noteUpdateService,
	} as never);
}

describe('api:notes/update', () => {
	test('declares and returns the no-content error when nullable text and files are both empty', async () => {
		expect(meta.errors.noContent).toMatchObject({
			message: 'A note must have text, files, or a poll.',
			code: 'NO_CONTENT',
			kind: 'client',
			httpStatusCode: 400,
		});
		expect(meta.errors.noContent.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);

		const note = {
			id: 'noteid',
			userId: 'userid',
			text: 'old',
			cw: null,
			fileIds: [],
		};
		const noteUpdateService = {
			update: vi.fn(),
		};
		const endpoint = createEndpoint(note, noteUpdateService);

		await expect(endpoint.exec({
			noteId: 'noteid',
			text: null,
			cw: null,
			fileIds: [],
		}, { id: 'userid' } as never, null)).rejects.toMatchObject(meta.errors.noContent);
		expect(noteUpdateService.update).not.toHaveBeenCalled();
	});

	test('forwards a CW edit for a poll-only note', async () => {
		const note = { id: 'noteid', userId: 'userid', text: null, cw: null, fileIds: [], hasPoll: true };
		const noteUpdateService = { update: vi.fn().mockResolvedValue({ ...note, cw: 'New warning' }) };
		await createEndpoint(note, noteUpdateService).exec({ noteId: note.id, text: null, cw: 'New warning' }, { id: note.userId } as never, null);
		expect(noteUpdateService.update).toHaveBeenCalledOnce();
	});

	test('maps the core history bound to a stable native 422 error', async () => {
		const note = {
			id: 'noteid',
			userId: 'userid',
			text: 'old',
			cw: null,
			fileIds: [],
		};
		const noteUpdateService = {
			update: vi.fn().mockRejectedValue(new IdentifiableError(
				NOTE_HISTORY_LIMIT_ERROR_ID,
				'Note edit history limit exceeded.',
			)),
		};
		const endpoint = createEndpoint(note, noteUpdateService);

		await expect(endpoint.exec({
			noteId: 'noteid',
			text: 'edited',
			cw: null,
		}, { id: 'userid' } as never, null)).rejects.toMatchObject({
			code: 'NOTE_HISTORY_LIMIT_EXCEEDED',
			httpStatusCode: 422,
		});
	});

	test('passes undefined files for an omitted attachment field', async () => {
		const note = {
			id: 'noteid',
			userId: 'userid',
			text: 'old',
			cw: null,
			fileIds: ['existingfile'],
		};
		const noteUpdateService = {
			update: vi.fn().mockResolvedValue({ ...note, text: 'edited' }),
		};
		const endpoint = createEndpoint(note, noteUpdateService);

		await endpoint.exec({
			noteId: 'noteid',
			text: 'edited',
			cw: null,
		}, { id: 'userid' } as never, null);

		expect(noteUpdateService.update.mock.calls[0]?.[2].files).toBeUndefined();
	});

	test('passes an empty files array for an explicit attachment removal', async () => {
		const note = {
			id: 'noteid',
			userId: 'userid',
			text: 'old',
			cw: null,
			fileIds: ['existingfile'],
		};
		const noteUpdateService = {
			update: vi.fn().mockResolvedValue({ ...note, text: 'edited', fileIds: [] }),
		};
		const endpoint = createEndpoint(note, noteUpdateService);

		await endpoint.exec({
			noteId: 'noteid',
			text: 'edited',
			cw: null,
			fileIds: [],
		}, { id: 'userid' } as never, null);

		expect(noteUpdateService.update.mock.calls[0]?.[2].files).toEqual([]);
	});

	test('forwards changed fileComments even when text, cw, and fileIds are unchanged and rejects foreign or unattached files', async () => {
		const note = {
			id: '9x00000001',
			userId: '9x00000002',
			text: 'old',
			cw: null,
			fileIds: ['9x00000010'],
		};
		const driveQuery = {
			where: vi.fn().mockReturnThis(),
			getMany: vi.fn().mockResolvedValue([{ id: '9x00000010', userId: '9x00000002', comment: 'old alt' }]),
		};
		const noteUpdateService = {
			update: vi.fn().mockResolvedValue(note),
		};
		const endpoint = endpointRegistry['notes/update'].create({
			usersRepository: { findOneByOrFail: vi.fn().mockResolvedValue({ id: note.userId }) },
			driveFilesRepository: { createQueryBuilder: vi.fn().mockReturnValue(driveQuery) },
			getterService: { getNote: vi.fn().mockResolvedValue(note) },
			noteEntityService: { pack: vi.fn().mockResolvedValue({ id: note.id }) },
			noteUpdateService,
		} as never);

		await endpoint.exec({
			noteId: note.id,
			text: 'old',
			cw: null,
			fileComments: [{ fileId: '9x00000010', comment: 'old alt' }],
		}, { id: note.userId } as never, null);
		expect(noteUpdateService.update).not.toHaveBeenCalled();

		await endpoint.exec({
			noteId: note.id,
			text: 'old',
			cw: null,
			fileComments: [{ fileId: '9x00000010', comment: 'new alt' }],
		}, { id: note.userId } as never, null);
		expect(noteUpdateService.update).toHaveBeenCalledOnce();
		expect(noteUpdateService.update.mock.calls[0]?.[2].fileComments).toEqual([{ fileId: '9x00000010', comment: 'new alt' }]);

		await expect(endpoint.exec({
			noteId: note.id,
			text: 'old',
			cw: null,
			fileComments: [{ fileId: '9x00000099', comment: 'unattached' }],
		}, { id: note.userId } as never, null)).rejects.toMatchObject({ code: 'NO_SUCH_FILE' });

		noteUpdateService.update.mockRejectedValueOnce(new IdentifiableError(NOTE_FILE_NOT_FOUND_ERROR_ID, 'Some files are not found.'));
		await expect(endpoint.exec({
			noteId: note.id,
			text: 'new text',
			cw: null,
			fileComments: [{ fileId: '9x00000010', comment: 'new alt' }],
		}, { id: note.userId } as never, null)).rejects.toMatchObject({ code: 'NO_SUCH_FILE' });
	});

	test('forwards changed fileSensitives alone and enforces read:account token scope on DM notes/show and stream updates', async () => {
		const note = {
			id: '9x00000001',
			userId: '9x00000002',
			text: 'old',
			cw: null,
			fileIds: ['9x00000010'],
		};
		const driveQuery = {
			where: vi.fn().mockReturnThis(),
			getMany: vi.fn().mockResolvedValue([{ id: '9x00000010', userId: '9x00000002', comment: null, isSensitive: false }]),
		};
		const noteUpdateService = { update: vi.fn().mockResolvedValue(note) };
		const roleService = { getUserPolicies: vi.fn().mockResolvedValue({ alwaysMarkNsfw: false }) };
		const updateEndpoint = endpointRegistry['notes/update'].create({
			usersRepository: { findOneByOrFail: vi.fn().mockResolvedValue({ id: note.userId }) },
			driveFilesRepository: { createQueryBuilder: vi.fn().mockReturnValue(driveQuery) },
			getterService: { getNote: vi.fn().mockResolvedValue(note) },
			noteEntityService: { pack: vi.fn().mockResolvedValue({ id: note.id }) },
			roleService,
			noteUpdateService,
		} as never);

		await expect(updateEndpoint.exec({
			noteId: note.id,
			text: 'old',
			cw: null,
			fileSensitives: [{ fileId: '9x00000010', isSensitive: true }],
		}, { id: note.userId } as never, { permission: ['write:notes'] } as never)).rejects.toMatchObject({ code: 'ACCESS_DENIED' });

		await updateEndpoint.exec({
			noteId: note.id,
			text: 'old',
			cw: null,
			fileSensitives: [{ fileId: '9x00000010', isSensitive: true }],
		}, { id: note.userId } as never, null);
		expect(noteUpdateService.update).toHaveBeenCalledOnce();
		expect(noteUpdateService.update.mock.calls[0]?.[2].fileSensitives).toEqual([{ fileId: '9x00000010', isSensitive: true }]);

		driveQuery.getMany.mockResolvedValueOnce([{ id: '9x00000010', userId: '9x00000002', comment: null, isSensitive: true }]);
		roleService.getUserPolicies.mockResolvedValueOnce({ alwaysMarkNsfw: true });
		await expect(updateEndpoint.exec({
			noteId: note.id,
			text: 'old',
			cw: null,
			fileSensitives: [{ fileId: '9x00000010', isSensitive: false }],
		}, { id: note.userId } as never, null)).rejects.toMatchObject({ code: 'RESTRICTED_BY_ROLE' });

		const dmNote = {
			id: '9x00000055',
			userId: '9x00000002',
			userHost: null,
			channelId: null,
			visibility: 'specified',
			visibleUserIds: ['9x00000003'],
			user: { requireSigninToViewContents: false },
		};
		const showEndpoint = endpointRegistry['notes/show'].create({
			getterService: { getNoteWithRelations: vi.fn().mockResolvedValue(dmNote) },
			noteEntityService: { pack: vi.fn().mockResolvedValue({ id: dmNote.id }) },
			serverSettings: { ugcVisibilityForVisitor: 'all' },
		} as never);

		await expect(showEndpoint.exec(
			{ noteId: dmNote.id, withHistory: true },
			{ id: dmNote.userId } as never,
			{ permission: ['write:notes'] } as never,
		)).rejects.toMatchObject({ code: 'NO_SUCH_NOTE' });

		const sendMessageToWs = vi.fn();
		const scopedConn = Object.assign(Object.create(Connection.prototype), {
			user: { id: dmNote.userId },
			token: { permission: ['write:notes'] },
			meta: { ugcVisibilityForVisitor: 'all' },
			following: {},
			userIdsWhoBlockingMe: new Set<string>(),
		});
		Object.defineProperty(scopedConn, 'sendMessageToWs', { value: sendMessageToWs });
		await scopedConn.onNoteStreamMessage({
			type: 'updated',
			body: {
				id: dmNote.id,
				userId: dmNote.userId,
				channelId: null,
				visibility: 'specified',
				visibleUserIds: ['9x00000003'],
				mentions: [],
				replyUserId: null,
				body: { cw: null, text: 'secret', updatedAt: '2025-02-01T00:00:00.000Z' },
			},
		});
		expect(sendMessageToWs).not.toHaveBeenCalled();

		const visitorConn = Object.assign(Object.create(Connection.prototype), {
			user: undefined,
			token: undefined,
			meta: { ugcVisibilityForVisitor: 'local' },
			following: {},
			userIdsWhoBlockingMe: new Set<string>(),
		});
		Object.defineProperty(visitorConn, 'sendMessageToWs', { value: sendMessageToWs });
		await visitorConn.onNoteStreamMessage({
			type: 'updated',
			body: {
				id: '9x00000077',
				userId: '9x00000009',
				userHost: null,
				createdAt: '2025-01-01T00:00:00.000Z',
				authorPolicy: { requireSigninToViewContents: true },
				visibility: 'public',
				visibleUserIds: [],
				mentions: [],
				replyUserId: null,
				body: { cw: null, text: 'signin only', updatedAt: '2025-02-01T00:00:00.000Z' },
			},
		});
		expect(sendMessageToWs).not.toHaveBeenCalled();

		const publicNote = {
			id: '9x00000088',
			userId: '9x00000002',
			channelId: null,
			visibility: 'public',
			text: 'same text',
			cw: null,
			fileIds: [],
		};
		const narrowUpdateSvc = { update: vi.fn().mockResolvedValue({ ...publicNote, visibility: 'followers' }) };
		const narrowEndpoint = endpointRegistry['notes/update'].create({
			usersRepository: { findOneByOrFail: vi.fn().mockResolvedValue({ id: publicNote.userId }) },
			getterService: { getNote: vi.fn().mockResolvedValue(publicNote) },
			noteEntityService: { pack: vi.fn().mockResolvedValue({ id: publicNote.id, visibility: 'followers' }) },
			noteUpdateService: narrowUpdateSvc,
		} as never);

		await narrowEndpoint.exec({
			noteId: publicNote.id,
			text: 'same text',
			cw: null,
			visibility: 'followers',
		}, { id: publicNote.userId } as never, null);
		expect(narrowUpdateSvc.update).toHaveBeenCalledOnce();
		expect(narrowUpdateSvc.update.mock.calls[0]?.[2].visibility).toBe('followers');

		const followersOnlyNote = { ...publicNote, visibility: 'followers' };
		const widenEndpoint = endpointRegistry['notes/update'].create({
			getterService: { getNote: vi.fn().mockResolvedValue(followersOnlyNote) },
		} as never);
		await expect(widenEndpoint.exec({
			noteId: followersOnlyNote.id,
			text: 'same text',
			cw: null,
			visibility: 'home',
		}, { id: followersOnlyNote.userId } as never, null)).rejects.toMatchObject({ code: 'CANNOT_CHANGE_VISIBILITY' });

		const nonFollowerWs = vi.fn();
		const nonFollowerConn = Object.assign(Object.create(Connection.prototype), {
			user: { id: '9x00000099' },
			token: null,
			meta: { ugcVisibilityForVisitor: 'all' },
			following: {},
			userIdsWhoBlockingMe: new Set<string>(),
		});
		Object.defineProperty(nonFollowerConn, 'sendMessageToWs', { value: nonFollowerWs });
		await nonFollowerConn.onNoteStreamMessage({
			type: 'updated',
			body: {
				id: publicNote.id,
				userId: publicNote.userId,
				previousVisibility: 'public',
				visibility: 'followers',
				visibleUserIds: [],
				mentions: [],
				replyUserId: null,
				body: { cw: null, text: 'now private to followers', updatedAt: '2025-02-05T00:00:00.000Z', visibility: 'followers' },
			},
		});
		expect(nonFollowerWs).toHaveBeenCalledWith('noteUpdated', expect.objectContaining({
			id: publicNote.id,
			type: 'deleted',
		}));
	});

	test('validates and forwards poll edits only on existing poll notes while allowing text edits on unchanged expired polls', async () => {
		const nonPollNote = {
			id: '9x00000010',
			userId: '9x00000002',
			channelId: null,
			visibility: 'public',
			text: 'plain note',
			cw: null,
			fileIds: [],
			hasPoll: false,
		};
		const nonPollEndpoint = endpointRegistry['notes/update'].create({
			getterService: { getNote: vi.fn().mockResolvedValue(nonPollNote) },
		} as never);
		await expect(nonPollEndpoint.exec({
			noteId: nonPollNote.id,
			text: 'plain note',
			cw: null,
			poll: { choices: ['A', 'B'] },
		}, { id: nonPollNote.userId } as never, null)).rejects.toMatchObject({ code: 'CANNOT_EDIT_POLL' });

		const pastDate = new Date('2024-01-01T00:00:00.000Z');
		const pollNote = {
			id: '9x00000011',
			userId: '9x00000002',
			channelId: null,
			visibility: 'public',
			text: 'poll note',
			cw: null,
			fileIds: [],
			hasPoll: true,
		};
		const updateSvc = { update: vi.fn().mockResolvedValue(pollNote) };
		const pollEndpoint = endpointRegistry['notes/update'].create({
			usersRepository: { findOneByOrFail: vi.fn().mockResolvedValue({ id: pollNote.userId }) },
			getterService: { getNote: vi.fn().mockResolvedValue(pollNote) },
			pollsRepository: {
				findOneBy: vi.fn().mockResolvedValue({
					noteId: pollNote.id,
					choices: ['A', 'B'],
					multiple: false,
					expiresAt: pastDate,
				}),
			},
			noteEntityService: { pack: vi.fn().mockResolvedValue({ id: pollNote.id }) },
			noteUpdateService: updateSvc,
		} as never);

		await expect(pollEndpoint.exec({
			noteId: pollNote.id,
			text: 'poll note',
			cw: null,
			poll: null,
		}, { id: pollNote.userId } as never, null)).rejects.toMatchObject({ code: 'CANNOT_EDIT_POLL' });

		await expect(pollEndpoint.exec({
			noteId: pollNote.id,
			text: 'poll note',
			cw: null,
			poll: { choices: ['A', 'C'], multiple: false, expiresAt: pastDate.getTime() },
		}, { id: pollNote.userId } as never, null)).rejects.toMatchObject({ code: 'CANNOT_CREATE_ALREADY_EXPIRED_POLL' });

		await pollEndpoint.exec({
			noteId: pollNote.id,
			text: 'edited body on expired poll',
			cw: null,
			poll: { choices: ['A', 'B'], multiple: false, expiresAt: pastDate.getTime() },
		}, { id: pollNote.userId } as never, null);
		expect(updateSvc.update).toHaveBeenCalledOnce();
		expect(updateSvc.update.mock.calls[0]?.[2].poll).toBeUndefined();

		updateSvc.update.mockClear();
		const futureMs = Date.now() + 3600_000;
		await pollEndpoint.exec({
			noteId: pollNote.id,
			text: 'poll note',
			cw: null,
			poll: { choices: ['X', 'Y', 'Z'], multiple: true, expiresAt: futureMs },
		}, { id: pollNote.userId } as never, null);
		expect(updateSvc.update).toHaveBeenCalledOnce();
		expect(updateSvc.update.mock.calls[0]?.[2].poll).toEqual({
			choices: ['X', 'Y', 'Z'],
			multiple: true,
			expiresAt: new Date(futureMs),
		});
	});
});
