/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
	extractErrorEntries,
	inspectEndpointSource,
	parseEndpointList,
} from './check-endpoints.mjs';

const VALID_ENDPOINT = `
import { Inject, Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';

export const meta = {
	tags: ['clips'],
	requireCredential: true,
	kind: 'read:account',
	errors: {
		noSuchClip: {
			message: 'No such clip.',
			code: 'NO_SUCH_CLIP',
			id: '5b4e1e6c-6c9f-4e1a-9a3f-1234567890ab',
		},
	},
	res: {
		type: 'object',
		optional: false,
		nullable: false,
		properties: {
			isFavorited: { type: 'boolean', optional: false, nullable: false },
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		clipId: { type: 'string', format: 'misskey:id' },
	},
	required: ['clipId'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> {
	constructor(@Inject('x') private x: unknown) {
		super(meta, paramDef, async () => ({ isFavorited: true }));
	}
}
`;

test('parseEndpointList extracts namespace exports', () => {
	const parsed = parseEndpointList(`
export * as 'clips/show' from './endpoints/clips/show.js';
export * as 'notes/state' from './endpoints/notes/state.js';
`);
	assert.deepEqual(parsed.errors, []);
	assert.deepEqual(parsed.exported, [
		{ name: 'clips/show', target: './endpoints/clips/show.js' },
		{ name: 'notes/state', target: './endpoints/notes/state.js' },
	]);
});

test('inspectEndpointSource passes valid endpoint and detects violations', () => {
	assert.deepEqual(inspectEndpointSource('clips/state.ts', VALID_ENDPOINT, new Map()), []);

	const bad = VALID_ENDPOINT
		.replace('@Injectable()\n', '')
		.replace("id: '5b4e1e6c-6c9f-4e1a-9a3f-1234567890ab'", "id: 'not-a-uuid'")
		.replace("code: 'NO_SUCH_CLIP'", "code: 'no_such_clip'")
		.replace('optional: false, nullable: false', 'nullable: false')
		.replace("format: 'misskey:id'", "minLength: 1");

	const errs = inspectEndpointSource('clips/bad.ts', bad, new Map());
	assert.ok(errs.some((e) => e.includes('@Injectable()')));
	assert.ok(errs.some((e) => e.includes('UUID v4')));
	assert.ok(errs.some((e) => e.includes('SCREAMING_SNAKE_CASE')));
	assert.ok(errs.some((e) => e.includes('missing explicit `optional`')));
	assert.ok(errs.some((e) => e.includes("format: 'misskey:id'")));
});

test('inspectEndpointSource detects error UUID collisions across endpoints', () => {
	const entries = extractErrorEntries(VALID_ENDPOINT, 'clips/state.ts');
	assert.equal(entries.length, 1);
	const owners = new Map([[entries[0].id, ['clips/other.ts']]]);
	const errs = inspectEndpointSource('clips/state.ts', VALID_ENDPOINT, owners);
	assert.ok(errs.some((e) => e.includes('collides with clips/other.ts')));
});
