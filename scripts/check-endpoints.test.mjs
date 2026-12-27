/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
	autogenContractFingerprints,
	checkMisskeyJsAutogenParity,
	extractErrorEntries,
	inspectEndpointSource,
	parseEndpointList,
	parseMisskeyJsEndpoints,
} from './check-endpoints.mjs';

const VALID_DOMAIN_MODULE = `
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { err, p, s } from '@/misc/schema-dsl.js';

export const clipsEndpoints = {
	'clips/state': defineEndpoint({
		tags: ['clips'],
		requireCredential: true,
		kind: 'read:account',
		errors: {
			noSuchClip: err('NO_SUCH_CLIP', 'No such clip.', '5b4e1e6c-6c9f-4e1a-9a3f-1234567890ab'),
		},
		res: s.obj({
			isFavorited: s.bool(),
		}),
	}, p.obj({
		clipId: p.id(),
	}, ['clipId']), async () => ({ isFavorited: true })),
};
`;

test('parseEndpointList extracts domain module spreads', () => {
	const parsed = parseEndpointList(`
import { clipsEndpoints } from './endpoints/clips.js';
import { notesCoreEndpoints } from './endpoints/notes-core.js';

export const endpointRegistry = {
	...clipsEndpoints,
	...notesCoreEndpoints,
};
`);
	assert.deepEqual(parsed.errors, []);
	assert.deepEqual(parsed.exported, [
		{ name: 'clips', target: './endpoints/clips.js', ident: 'clipsEndpoints' },
		{ name: 'notes-core', target: './endpoints/notes-core.js', ident: 'notesCoreEndpoints' },
	]);
});

test('inspectEndpointSource passes valid domain endpoint and detects violations', () => {
	assert.deepEqual(inspectEndpointSource('clips.ts', VALID_DOMAIN_MODULE, new Map()), []);

	const bad = VALID_DOMAIN_MODULE
		.replace("'5b4e1e6c-6c9f-4e1a-9a3f-1234567890ab'", "'not-a-uuid'")
		.replace("'NO_SUCH_CLIP'", "'no_such_clip'")
		.replace('s.obj(', 's.bareObj(')
		.replace('p.id()', 'p.str()');

	const errs = inspectEndpointSource('clips.ts', bad, new Map());
	assert.ok(errs.some((e) => e.includes('UUID v4')));
	assert.ok(errs.some((e) => e.includes('SCREAMING_SNAKE_CASE')));
	assert.ok(errs.some((e) => e.includes('missing explicit `optional`')));
	assert.ok(errs.some((e) => e.includes("format: 'misskey:id'")));
});

test('inspectEndpointSource detects error UUID collisions across endpoints', () => {
	const entries = extractErrorEntries(VALID_DOMAIN_MODULE, 'clips.ts');
	assert.equal(entries.length, 1);
	const owners = new Map([[entries[0].id, ['clips/other']]]);
	const errs = inspectEndpointSource('clips.ts', VALID_DOMAIN_MODULE, owners);
	assert.ok(errs.some((e) => e.includes('collides with clips/other')));
});

test('parseMisskeyJsEndpoints & checkMisskeyJsAutogenParity detect missing or stale endpoints', () => {
	const mjsEp = `
export type Endpoints = {
	'clips/show': { req: ClipsShowRequest; res: ClipsShowResponse };
};
`;
	const mjsTypes = `
    clips___show: { responses: {} };
`;
	assert.deepEqual(parseMisskeyJsEndpoints(mjsEp), ['clips/show']);
	assert.deepEqual(checkMisskeyJsAutogenParity(['clips/show'], mjsEp, mjsTypes, ['clips/show'], true, false), []);

	const missing = checkMisskeyJsAutogenParity(['clips/show', 'clips/state'], mjsEp, mjsTypes, ['clips/state'], false, false);
	assert.ok(missing.some((e) => e.includes('clips/state') && e.includes('build-misskey-js-with-types')));

	const stale = checkMisskeyJsAutogenParity([], mjsEp, mjsTypes, [], false, false);
	assert.ok(stale.some((e) => e.includes('removed endpoint') && e.includes('clips/show')));

	const modNoAutogen = checkMisskeyJsAutogenParity(['clips/show'], mjsEp, mjsTypes, ['clips/show'], false, true);
	assert.ok(modNoAutogen.some((e) => e.includes('without regenerating misskey-js autogen')));

	const hyphenatedEp = `
export type Endpoints = {
	'notes/direct-messages': { req: NotesDirectMessagesRequest; res: NotesDirectMessagesResponse };
};
`;
	const hyphenatedTypes = `
    'notes___direct-messages': { responses: {} };
`;
	assert.deepEqual(
		checkMisskeyJsAutogenParity(['notes/direct-messages'], hyphenatedEp, hyphenatedTypes, ['notes/direct-messages'], true, false),
		[],
	);
	const partialCollisionTypes = `
    'x_notes___direct-messages': { responses: {} };
`;
	const missingHyphenated = checkMisskeyJsAutogenParity(
		['notes/direct-messages'],
		hyphenatedEp,
		partialCollisionTypes,
		['notes/direct-messages'],
		true,
		false,
	);
	assert.ok(missingHyphenated.some((e) => e.includes("missing OpenAPI operation for changed endpoint 'notes/direct-messages'")));
});

test('autogenContractFingerprints ignores runtime-only meta keys while tracking OpenAPI fields', () => {
	const withCache = VALID_DOMAIN_MODULE.replace("tags: ['clips'],", "tags: ['clips'],\n\t\tcacheSec: 3600,");
	assert.equal(
		autogenContractFingerprints(VALID_DOMAIN_MODULE).get('clips/state'),
		autogenContractFingerprints(withCache).get('clips/state'),
	);

	const changedRes = VALID_DOMAIN_MODULE.replace('isFavorited: s.bool(),', 'isFavorited: s.boolN(),');
	assert.notEqual(
		autogenContractFingerprints(VALID_DOMAIN_MODULE).get('clips/state'),
		autogenContractFingerprints(changedRes).get('clips/state'),
	);
});
