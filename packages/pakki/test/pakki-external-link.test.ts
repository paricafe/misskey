/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, it } from 'vitest';
import { configureSandboxFrame, resolveExternalLink } from '@/runtime/external-link.js';

const base = 'https://local.example/notes/1';

describe('resolveExternalLink', () => {
	it('keeps the path, encoded query and fragment of a remote link', () => {
		const href = 'https://remote.example/a%20b?q=%2B&tag=one&tag=two#part-2';
		expect(resolveExternalLink(href)?.href).toBe(href);
		expect(resolveExternalLink('//remote.example/post', base)?.href).toBe('https://remote.example/post');
	});

	it.each(['', '/notes/2', '../settings', '?query', '#reply', 'https://LOCAL.example:443/path'])(
		'skips same-origin navigation %s', href => {
			expect(resolveExternalLink(href, base)).toBeNull();
		},
	);

	it.each(['http://local.example/', 'https://local.example:8443/', 'https://local.example.other.example/'])(
		'uses the full origin for %s', href => {
			expect(resolveExternalLink(href, base)?.href).toBe(href);
		},
	);

	it.each([
		'https://user:pass@remote.example/', 'https://user@remote.example/', '//:pass@remote.example/',
		'javascript:void(0)', 'data:text/plain,example', 'file:///text', 'blob:https://remote.example/id',
		'mailto:hello@remote.example', 'ftp://remote.example/', 'http://', 'https://bad host/',
		'\nhttps://remote.example/', 'https://rem\tote.example/', 'https://remote.example/\r',
		'https://remote.example/\u0000', 'https://remote.example/\u007f', 'https://remote.example/\u0085',
	])('rejects invalid or disallowed input %j', href => {
		expect(resolveExternalLink(href, base)).toBeNull();
	});

	it('does not guess the local origin when the base is invalid', () => {
		expect(resolveExternalLink('https://remote.example/', 'invalid')).toBeNull();
	});
});

describe('configureSandboxFrame', () => {
	it('replaces prior grants without starting a navigation', () => {
		const frame = window.document.createElement('iframe');
		frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
		frame.setAttribute('allow', 'camera *; fullscreen *');
		frame.setAttribute('allowfullscreen', '');
		frame.setAttribute('allowpaymentrequest', '');
		const supportsCredentialless = 'credentialless' in frame;
		configureSandboxFrame(frame);
		expect(frame.hasAttribute('src')).toBe(false);
		expect(frame.getAttribute('sandbox')).toBe('');
		expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
		expect(frame.hasAttribute('allowfullscreen')).toBe(false);
		expect(frame.hasAttribute('allowpaymentrequest')).toBe(false);
		const policy = frame.getAttribute('allow')?.split('; ');
		for (const feature of ['camera', 'microphone', 'geolocation', 'display-capture', 'payment', 'clipboard-read', 'clipboard-write', 'fullscreen']) {
			expect(policy).toContain(`${feature} 'none'`);
		}
		expect(frame.getAttribute('allow')).not.toContain('*');
		expect('credentialless' in frame).toBe(supportsCredentialless);
	});

	it('enables credentialless mode when supported', () => {
		const frame = window.document.createElement('iframe');
		Object.defineProperty(frame, 'credentialless', { value: false, writable: true });
		configureSandboxFrame(frame);
		expect(frame).toHaveProperty('credentialless', true);
	});
});
