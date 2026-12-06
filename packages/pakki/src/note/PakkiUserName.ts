/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { PakkiMfm } from '../mfm/PakkiMfm.js';
import { h } from '../shell/h.js';
import type * as Misskey from 'misskey-js';

export type PakkiUserNameProps = {
	user: Misskey.entities.UserLite;
	nowrap?: boolean;
};

export function PakkiUserName({ user, nowrap = true }: PakkiUserNameProps) {
	return h(PakkiMfm, {
		text: user.name ?? user.username,
		author: user,
		plain: true,
		nowrap,
		emojiUrls: user.emojis,
	});
}
