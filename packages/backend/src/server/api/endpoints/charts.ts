/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { schema as activeUsersSchema } from '@/core/chart/charts/entities/active-users.js';
import { schema as apRequestSchema } from '@/core/chart/charts/entities/ap-request.js';
import { schema as driveSchema } from '@/core/chart/charts/entities/drive.js';
import { schema as federationSchema } from '@/core/chart/charts/entities/federation.js';
import { schema as instanceSchema } from '@/core/chart/charts/entities/instance.js';
import { schema as notesSchema } from '@/core/chart/charts/entities/notes.js';
import { schema as perUserDriveSchema } from '@/core/chart/charts/entities/per-user-drive.js';
import { schema as perUserFollowingSchema } from '@/core/chart/charts/entities/per-user-following.js';
import { schema as perUserNotesSchema } from '@/core/chart/charts/entities/per-user-notes.js';
import { schema as perUserPvSchema } from '@/core/chart/charts/entities/per-user-pv.js';
import { schema as perUserReactionsSchema } from '@/core/chart/charts/entities/per-user-reactions.js';
import { schema as usersSchema } from '@/core/chart/charts/entities/users.js';
import { getJsonSchema } from '@/core/chart/core.js';
import { p } from '@/misc/schema-dsl.js';
import { chartEndpoint } from '@/server/api/endpoint-helpers.js';

export const chartsEndpoints = {
	'charts/active-users': chartEndpoint(['charts', 'users'], getJsonSchema(activeUsersSchema), c => c.activeUsersChart),
	'charts/ap-request': chartEndpoint(['charts'], getJsonSchema(apRequestSchema), c => c.apRequestChart),
	'charts/drive': chartEndpoint(['charts', 'drive'], getJsonSchema(driveSchema), c => c.driveChart),
	'charts/federation': chartEndpoint(['charts'], getJsonSchema(federationSchema), c => c.federationChart),
	'charts/instance': chartEndpoint(['charts'], getJsonSchema(instanceSchema), c => c.instanceChart, { host: p.str() }),
	'charts/notes': chartEndpoint(['charts', 'notes'], getJsonSchema(notesSchema), c => c.notesChart),
	'charts/user/drive': chartEndpoint(['charts', 'drive', 'users'], getJsonSchema(perUserDriveSchema), c => c.perUserDriveChart, { userId: p.id() }),
	'charts/user/following': chartEndpoint(['charts', 'users', 'following'], getJsonSchema(perUserFollowingSchema), c => c.perUserFollowingChart, { userId: p.id() }),
	'charts/user/notes': chartEndpoint(['charts', 'users', 'notes'], getJsonSchema(perUserNotesSchema), c => c.perUserNotesChart, { userId: p.id() }),
	'charts/user/pv': chartEndpoint(['charts', 'users'], getJsonSchema(perUserPvSchema), c => c.perUserPvChart, { userId: p.id() }),
	'charts/user/reactions': chartEndpoint(['charts', 'users', 'reactions'], getJsonSchema(perUserReactionsSchema), c => c.perUserReactionsChart, { userId: p.id() }),
	'charts/users': chartEndpoint(['charts', 'users'], getJsonSchema(usersSchema), c => c.usersChart),
};
