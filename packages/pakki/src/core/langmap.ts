/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { LANGMAP_A } from '@/core/langmap-a.js';
import { LANGMAP_B } from '@/core/langmap-b.js';

export const langmap: Record<string, { nativeName: string }> = {
	...LANGMAP_A,
	...LANGMAP_B,
};
