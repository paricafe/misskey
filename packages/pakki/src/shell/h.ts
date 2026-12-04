/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Fragment, createElement as h } from 'react';

export { Fragment, h };

export function cx(...parts: Array<string | false | null | undefined>): string {
	return parts.filter((part): part is string => typeof part === 'string' && part.length > 0).join(' ');
}
