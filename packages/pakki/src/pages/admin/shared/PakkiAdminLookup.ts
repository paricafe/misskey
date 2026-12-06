/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { userPage } from '@@/js/user.js';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import {
	pakkiAlert,
	pakkiApiWithDialog,
	pakkiInputText,
	pakkiPromiseDialog,
} from '../../../overlays/PakkiOverlayHost.js';
import type { PakkiApShowResponse } from '../../tools/tools-helpers.js';

function resolveApObjectPath(res: PakkiApShowResponse): string {
	return res.type === 'User' ? userPage(res.object) : `/notes/${res.object.id}`;
}

const AP_LOOKUP_ERROR_TITLES: Record<string, keyof typeof pakkiI18n.ts._remoteLookupErrors> = {
	'89f1b9b5-9717-429e-a762-975664974680': '_requestFailed',
	'6a095b3b-74b9-4e14-964a-d480565c2901': '_responseInvalid',
	'288d21e8-e9cb-453f-9d5a-34f44c7785b1': '_noSuchObject',
	'd83d251b-4449-47c3-9562-97b25f89611b': '_federationNotAllowed',
	'b736f0b9-b11a-4161-99e7-e2a173d4455d': '_uriInvalid',
};

export async function pakkiLookupUser(onNavigate?: (path: string) => void): Promise<void> {
	const { canceled, result } = await pakkiInputText({
		title: pakkiI18n.ts.usernameOrUserId,
	});
	if (canceled || !result) return;

	const open = (user: Misskey.entities.UserDetailed) => {
		onNavigate?.(`/admin/user/${user.id}`);
	};

	let oneFailed = false;
	const markFailed = () => {
		if (oneFailed) {
			void pakkiAlert({ type: 'error', text: pakkiI18n.ts.noSuchUser });
		} else {
			oneFailed = true;
		}
	};

	const parsed = Misskey.acct.parse(result);
	const byAcct = pakkiApi<Misskey.entities.UserDetailed>('users/show', parsed).then(open, markFailed);
	const byId = pakkiApi<Misskey.entities.UserDetailed>('users/show', { userId: result }).then(open, markFailed);
	await Promise.all([byAcct, byId]);
}

export async function pakkiLookupUserByEmail(onNavigate?: (path: string) => void): Promise<void> {
	const { canceled, result } = await pakkiInputText({
		title: pakkiI18n.ts.emailAddress,
		type: 'email',
	});
	if (canceled || !result) return;

	try {
		const user = await pakkiApiWithDialog<Misskey.entities.UserDetailed>(
			'admin/accounts/find-by-email',
			{ email: result },
			{
				'cb865949-8af5-4062-a88c-ef55e8786d1d': {
					text: pakkiI18n.ts.noSuchUser,
				},
			},
		);
		onNavigate?.(`/admin/user/${user.id}`);
	} catch {
	}
}

export async function pakkiLookupFile(onNavigate?: (path: string) => void): Promise<void> {
	const { canceled, result } = await pakkiInputText({
		title: pakkiI18n.ts.fileIdOrUrl,
		minLength: 1,
	});
	if (canceled || !result) return;

	const trimmed = result.trim();
	const params = trimmed.startsWith('http://') || trimmed.startsWith('https://')
		? { url: trimmed }
		: { fileId: trimmed };

	try {
		const file = await pakkiApi<Misskey.entities.DriveFile>('admin/drive/show-file', params);
		onNavigate?.(`/admin/file/${file.id}`);
	} catch (err) {
		const code = err && typeof err === 'object' ? (err as { code?: string }).code : undefined;
		if (code === 'NO_SUCH_FILE') {
			await pakkiAlert({ type: 'error', text: pakkiI18n.ts.notFound });
		}
	}
}

export async function pakkiLookupApObject(onNavigate?: (path: string) => void): Promise<void> {
	const { canceled, result } = await pakkiInputText({
		title: pakkiI18n.ts.lookup,
		minLength: 1,
	});
	if (canceled || !result) return;

	const q = result.trim();
	if (q.startsWith('@') && !q.includes(' ')) {
		onNavigate?.(`/${q}`);
		return;
	}
	if (q.startsWith('#') && !q.includes(' ')) {
		onNavigate?.(`/tags/${encodeURIComponent(q.slice(1))}`);
		return;
	}

	try {
		const res = await pakkiPromiseDialog(
			pakkiApi<PakkiApShowResponse>('ap/show', { uri: q }),
			pakkiI18n.ts.fetchingAsApObject,
		);
		onNavigate?.(resolveApObjectPath(res));
	} catch (err) {
		const errId = err && typeof err === 'object' ? (err as { id?: string }).id : undefined;
		const key = errId ? AP_LOOKUP_ERROR_TITLES[errId] : undefined;
		const entry = key ? pakkiI18n.ts._remoteLookupErrors[key] : null;
		await pakkiAlert({
			type: 'error',
			title: entry?.title ?? pakkiI18n.ts.error,
			text: entry?.description ?? (err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened),
		});
	}
}
