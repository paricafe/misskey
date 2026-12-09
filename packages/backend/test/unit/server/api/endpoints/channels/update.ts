/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, test } from 'vitest';
import { mock } from 'vitest-mock-extended';
import { channelsEndpoints } from '@/server/api/endpoints/channels.js';
import type { BackendContext } from '@/server/api/endpoint-context.js';
import type { EndpointInstance } from '@/server/api/endpoint-base.js';
import type { ChannelsRepository, DriveFilesRepository, MiChannel } from '@/models/_.js';
import type { MiLocalUser } from '@/models/User.js';
import type { ChannelEntityService } from '@/core/entities/social-content-entities.js';
import type { RoleService } from '@/core/RoleService.js';

describe('channels/update pinned notes', () => {
	const channelId = 'channel1';
	const owner = mock<MiLocalUser>({ id: 'owner1' });
	const pinIds = Array.from({ length: 50 }, (_, i) => `note${i}`);

	let channels: ReturnType<typeof mock<ChannelsRepository>>;
	let endpoint: EndpointInstance;

	beforeEach(() => {
		channels = mock<ChannelsRepository>();
		channels.findOneBy.mockResolvedValue(mock<MiChannel>({ id: channelId, userId: owner.id }));
		const roles = mock<RoleService>();
		roles.isModerator.mockResolvedValue(false);
		endpoint = channelsEndpoints['channels/update'].create({
			channelsRepository: channels,
			driveFilesRepository: mock<DriveFilesRepository>(),
			channelEntityService: mock<ChannelEntityService>(),
			roleService: roles,
		} as unknown as BackendContext);
	});

	test('accepts a list at the limit without changing its order', async () => {
		await endpoint.exec({ channelId, pinnedNoteIds: pinIds }, owner, null);

		expect(channels.update).toHaveBeenCalledWith(channelId, { pinnedNoteIds: pinIds });
	});

	test('rejects a list above the limit before saving it', async () => {
		await expect(endpoint.exec({ channelId, pinnedNoteIds: [...pinIds, 'extra'] }, owner, null))
			.rejects.toMatchObject({ code: 'INVALID_PARAM' });
		expect(channels.update).not.toHaveBeenCalled();
	});

	test('rejects duplicate pins before saving them', async () => {
		await expect(endpoint.exec({ channelId, pinnedNoteIds: ['note1', 'note1'] }, owner, null))
			.rejects.toMatchObject({ code: 'INVALID_PARAM' });
		expect(channels.update).not.toHaveBeenCalled();
	});

	test('allows the owner to clear all pins', async () => {
		await endpoint.exec({ channelId, pinnedNoteIds: [] }, owner, null);

		expect(channels.update).toHaveBeenCalledWith(channelId, { pinnedNoteIds: [] });
	});
});
