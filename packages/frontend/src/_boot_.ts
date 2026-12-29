/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import 'vite/modulepreload-polyfill';
import 'tabler-icons.css';
import '@/style.scss';
import { mainBoot } from '@/boot/main-boot.js';
import { subBoot } from '@/boot/sub-boot.js';

const bootWindow = window as Window & {
	__MISSKEY_BOOT_ABORTED__?: boolean;
	__MISSKEY_ENTRY_EXECUTING__?: boolean;
};

if (!bootWindow.__MISSKEY_BOOT_ABORTED__ && !bootWindow.__MISSKEY_ENTRY_EXECUTING__) {
	bootWindow.__MISSKEY_ENTRY_EXECUTING__ = true;
	const subBootPaths = ['/share', '/auth', '/miauth', '/oauth', '/signup', '/signup-complete', '/verify-email', '/install-extensions'];

	if (subBootPaths.some(path => window.location.pathname === path || window.location.pathname.startsWith(path + '/'))) {
		await subBoot();
	} else {
		await mainBoot();
	}
}
