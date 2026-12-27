/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { adminAbuseEndpoints } from './endpoints/admin-abuse.js';
import { adminContentEndpoints } from './endpoints/admin-content.js';
import { adminEmojiEndpoints } from './endpoints/admin-emoji.js';
import { adminFederationEndpoints } from './endpoints/admin-federation.js';
import { adminMetaEndpoints } from './endpoints/admin-meta.js';
import { adminQueueEndpoints } from './endpoints/admin-queue.js';
import { adminRolesEndpoints } from './endpoints/admin-roles.js';
import { adminSystemEndpoints } from './endpoints/admin-system.js';
import { adminTelemetryEndpoints } from './endpoints/admin-telemetry.js';
import { adminUsersEndpoints } from './endpoints/admin-users.js';
import { antennasEndpoints } from './endpoints/antennas.js';
import { channelsEndpoints } from './endpoints/channels.js';
import { chartsEndpoints } from './endpoints/charts.js';
import { chatEndpoints } from './endpoints/chat.js';
import { clipsEndpoints } from './endpoints/clips.js';
import { driveEndpoints } from './endpoints/drive.js';
import { federationEndpoints } from './endpoints/federation.js';
import { flashEndpoints } from './endpoints/flash.js';
import { galleryEndpoints } from './endpoints/gallery.js';
import { gamesEndpoints } from './endpoints/games.js';
import { i2faEndpoints } from './endpoints/i-2fa.js';
import { iAppsWebhooksEndpoints } from './endpoints/i-apps-webhooks.js';
import { iCoreEndpoints } from './endpoints/i-core.js';
import { iImportExportEndpoints } from './endpoints/i-import-export.js';
import { iRecapEndpoints } from './endpoints/i-recap.js';
import { notesCoreEndpoints } from './endpoints/notes-core.js';
import { notesDmEndpoints } from './endpoints/notes-dm.js';
import { notesInteractionsEndpoints } from './endpoints/notes-interactions.js';
import { notesSearchEndpoints } from './endpoints/notes-search.js';
import { notesTimelinesEndpoints } from './endpoints/notes-timelines.js';
import { pagesEndpoints } from './endpoints/pages.js';
import { publicAuthEndpoints } from './endpoints/public-auth.js';
import { publicMetaEndpoints } from './endpoints/public-meta.js';
import { relationsEndpoints } from './endpoints/relations.js';
import { userListsEndpoints } from './endpoints/user-lists.js';
import { usersActivityEndpoints } from './endpoints/users-activity.js';
import { usersQueryEndpoints } from './endpoints/users-query.js';
import type { EndpointDef } from './endpoint-base.js';

export const endpointRegistry: Record<string, EndpointDef<any, any>> = {
	...adminAbuseEndpoints,
	...adminContentEndpoints,
	...adminEmojiEndpoints,
	...adminFederationEndpoints,
	...adminMetaEndpoints,
	...adminQueueEndpoints,
	...adminRolesEndpoints,
	...adminSystemEndpoints,
	...adminTelemetryEndpoints,
	...adminUsersEndpoints,
	...antennasEndpoints,
	...channelsEndpoints,
	...chartsEndpoints,
	...chatEndpoints,
	...clipsEndpoints,
	...driveEndpoints,
	...federationEndpoints,
	...flashEndpoints,
	...galleryEndpoints,
	...gamesEndpoints,
	...i2faEndpoints,
	...iAppsWebhooksEndpoints,
	...iCoreEndpoints,
	...iImportExportEndpoints,
	...iRecapEndpoints,
	...notesCoreEndpoints,
	...notesDmEndpoints,
	...notesInteractionsEndpoints,
	...notesSearchEndpoints,
	...notesTimelinesEndpoints,
	...pagesEndpoints,
	...publicAuthEndpoints,
	...publicMetaEndpoints,
	...relationsEndpoints,
	...userListsEndpoints,
	...usersActivityEndpoints,
	...usersQueryEndpoints,
};

export const endpointDefinitions = endpointRegistry;
