/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { reactive } from 'vue';
import * as Misskey from 'misskey-js';
import { miLocalStorage } from '@/local-storage.js';

type AccountWithToken = Misskey.entities.MeDetailed & { token: string };

function parseStoredAccount(raw: string | null): AccountWithToken | null {
	if (!raw) return null;
	const parsed = JSON.parse(raw) as Partial<AccountWithToken> | null;
	if (!parsed || typeof parsed !== 'object') return null;
	if (parsed.policies == null || typeof parsed.policies !== 'object') {
		parsed.policies = {} as Misskey.entities.RolePolicies;
	}
	return parsed as AccountWithToken;
}

const accountData = miLocalStorage.getItem('account');
const parsedAccount = parseStoredAccount(accountData);

export const $i = parsedAccount ? reactive(parsedAccount) : null;

export const iAmModerator = $i != null && ($i.isAdmin === true || $i.isModerator === true);
export const iAmAdmin = $i != null && $i.isAdmin;

export function ensureSignin() {
	if ($i == null) throw new Error('signin required');
	return $i;
}

export let notesCount = $i == null ? 0 : $i.notesCount;
export function incNotesCount() {
	notesCount++;
}

if (_DEV_) {
	(window as any).$i = $i;
}
