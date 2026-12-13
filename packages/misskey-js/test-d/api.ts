import { describe, expectTypeOf, test } from 'vitest';
import * as Misskey from '../src/index.js';

describe('API', () => {
	test('success', async () => {
		const cli = new Misskey.api.APIClient({
			origin: 'https://misskey.test',
			credential: 'TOKEN'
		});
		const res = await cli.request('meta', { detail: true });
		expectTypeOf(res).toEqualTypeOf<Misskey.entities.MetaResponse>();
	});

	test('conditional response type (meta)', async () => {
		const cli = new Misskey.api.APIClient({
			origin: 'https://misskey.test',
			credential: 'TOKEN'
		});

		const res = await cli.request('meta', { detail: true });
		expectTypeOf(res).toEqualTypeOf<Misskey.entities.MetaResponse>();

		const res2 = await cli.request('meta', { detail: false });
		expectTypeOf(res2).toEqualTypeOf<Misskey.entities.MetaResponse>();

		const res3 = await cli.request('meta', { });
		expectTypeOf(res3).toEqualTypeOf<Misskey.entities.MetaResponse>();

		const res4 = await cli.request('meta', { detail: true as boolean });
		expectTypeOf(res4).toEqualTypeOf<Misskey.entities.MetaResponse>();
	});

	test('conditional response type (users/show)', async () => {
		const cli = new Misskey.api.APIClient({
			origin: 'https://misskey.test',
			credential: 'TOKEN'
		});

		const res = await cli.request('users/show', { userId: 'xxxxxxxx' });
		expectTypeOf(res).toEqualTypeOf<Misskey.entities.UserDetailed>();

		const res2 = await cli.request('users/show', { userIds: ['xxxxxxxx'] });
		expectTypeOf(res2).toEqualTypeOf<Misskey.entities.UserDetailed[]>();
	});

	test('signup approval types', async () => {
		const request: Misskey.entities.SignupRequest = {
			username: 'alice',
			password: 'password',
			reason: 'I would like to join.',
		};
		expectTypeOf(request.reason).toEqualTypeOf<string | undefined>();

		const cli = new Misskey.api.APIClient({
			origin: 'https://misskey.test',
		});
		const response = await cli.request('signup-pending', { code: 'code' });
		if (response.pendingApproval) {
			expectTypeOf(response.pendingApproval).toEqualTypeOf<true>();
		} else {
			expectTypeOf(response.finished).toEqualTypeOf<true>();
			expectTypeOf(response.i).toEqualTypeOf<string>();
		}
	});
});
