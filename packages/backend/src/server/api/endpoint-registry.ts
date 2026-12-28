/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { EndpointDef, EndpointExec } from './endpoint-base.js';
import { endpointDefinitions } from './endpoint-list.js';
import type { IEndpoint, IEndpointMeta } from './endpoints.js';

export interface EndpointHandler {
	exec(...args: Parameters<EndpointExec<IEndpointMeta>>): Promise<unknown>;
	getEtag?: () => Promise<string | null> | string | null;
}

export type RegisteredEndpoint = IEndpoint & {
	create?: EndpointDef['create'];
};

export const endpointRegistry: RegisteredEndpoint[] = Object.entries(endpointDefinitions)
	.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
	.map(([name, ep]) => ({
		name,
		meta: ep.meta ?? {},
		params: ep.paramDef,
		create: ep.create,
	}));
