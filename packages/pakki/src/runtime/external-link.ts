/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { tryParseUrl } from '@@/js/url.js';

const deniedPermissions = [
	'accelerometer', 'autoplay', 'camera', 'clipboard-read', 'clipboard-write',
	'display-capture', 'encrypted-media', 'fullscreen', 'geolocation', 'gyroscope',
	'hid', 'magnetometer', 'microphone', 'midi', 'payment', 'picture-in-picture',
	'publickey-credentials-get', 'screen-wake-lock', 'serial', 'usb', 'web-share',
	'xr-spatial-tracking',
].map(feature => `${feature} 'none'`).join('; ');

export function resolveExternalLink(href: string, base: string = window.location.href): URL | null {
	// URL parsing silently strips tabs and newlines, so check the original input.
	if (/\p{Cc}/u.test(href)) return null;
	const local = tryParseUrl(base);
	if (!local) return null;
	const target = tryParseUrl(href, local);
	if (!target || (target.protocol !== 'http:' && target.protocol !== 'https:')) return null;
	if (target.origin === local.origin || target.username || target.password) return null;
	return target;
}

export function configureSandboxFrame(frame: HTMLIFrameElement): void {
	frame.setAttribute('sandbox', '');
	frame.setAttribute('referrerpolicy', 'no-referrer');
	frame.removeAttribute('allowfullscreen');
	frame.removeAttribute('allowpaymentrequest');
	frame.setAttribute('allow', deniedPermissions);
	if ('credentialless' in frame) frame.credentialless = true;
}
