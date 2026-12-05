/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { prefersReducedMotion } from '@@/js/config.js';
import { prefer } from '@/preferences.js';
import { setPakkiMotionEnabledGetter } from '@pakki/core/pakki-motion.js';

setPakkiMotionEnabledGetter(() => Boolean(prefer.s.animation) && !prefersReducedMotion);

export * from '@pakki/core/pakki-motion.js';
