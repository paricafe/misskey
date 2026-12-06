/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { permissions } from 'misskey-js';
import type { KeyOf, Schema } from '@/misc/json-schema.js';

import { endpointRegistry } from './endpoint-list.js';
import type { EndpointDef } from './endpoint-base.js';

interface IEndpointMetaBase {
	readonly stability?: 'deprecated' | 'experimental' | 'stable';

	readonly tags?: ReadonlyArray<string>;

	readonly errors?: {
		readonly [key: string]: {
			readonly message: string;
			readonly code: string;
			readonly id: string;
		};
	};

	readonly res?: Schema;

	readonly requireCredential?: boolean;

	readonly requireModerator?: boolean;

	readonly requireAdmin?: boolean;

	readonly requiredRolePolicy?: KeyOf<'RolePolicies'>;

	readonly prohibitMoved?: boolean;

	readonly limit?: ({
		readonly key?: string;
		readonly duration: number;
		readonly max: number;
		readonly minInterval?: number;
	} | {
		readonly key?: string;
		readonly minInterval: number;
		readonly duration?: never;
		readonly max?: never;
	});

	readonly requireFile?: boolean;

	readonly secure?: boolean;

	readonly kind?: string;

	readonly description?: string;

	readonly allowGet?: boolean;

	readonly allowWhenSuspended?: boolean;

	readonly cacheSec?: number;
}

export type IEndpointMeta = (Omit<IEndpointMetaBase, 'requireCredential' | 'requireModerator' | 'requireAdmin'> & {
	requireCredential?: false,
	requireAdmin?: false,
	requireModerator?: false,
}) | (Omit<IEndpointMetaBase, 'secure'> & {
	secure: true,
}) | (Omit<IEndpointMetaBase, 'requireCredential' | 'kind'> & {
	requireCredential: true,
	kind: (typeof permissions)[number],
}) | (Omit<IEndpointMetaBase, 'requireModerator' | 'kind'> & {
	requireModerator: true,
	kind: (typeof permissions)[number],
}) | (Omit<IEndpointMetaBase, 'requireAdmin' | 'kind'> & {
	requireAdmin: true,
	kind: (typeof permissions)[number],
});

export interface IEndpoint {
	name: string;
	meta: IEndpointMeta;
	params: Schema;
	create?: EndpointDef['create'];
}

const endpoints: IEndpoint[] = Object.entries(endpointRegistry).map(([name, ep]) => ({
	name,
	meta: ep.meta ?? {},
	params: ep.paramDef,
	create: ep.create,
}));

// eslint-disable-next-line import/no-default-export
export default endpoints;
