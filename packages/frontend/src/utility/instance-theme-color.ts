/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { CSSProperties } from 'vue';

function parseColorChannelHex(hex: string): [number, number, number] | null {
	const raw = hex.trim().replace(/^#/, '');
	if (raw.length === 3 || raw.length === 4) {
		const r = Number.parseInt(raw[0] + raw[0], 16);
		const g = Number.parseInt(raw[1] + raw[1], 16);
		const b = Number.parseInt(raw[2] + raw[2], 16);
		return [r, g, b].every(Number.isFinite) ? [r, g, b] : null;
	}
	if (raw.length === 6 || raw.length === 8) {
		const r = Number.parseInt(raw.slice(0, 2), 16);
		const g = Number.parseInt(raw.slice(2, 4), 16);
		const b = Number.parseInt(raw.slice(4, 6), 16);
		return [r, g, b].every(Number.isFinite) ? [r, g, b] : null;
	}
	return null;
}

export function parseCssColorRgb(color: string | null | undefined): [number, number, number] | null {
	if (!color || typeof color !== 'string') return null;
	const trimmed = color.trim();
	if (trimmed.startsWith('#')) {
		return parseColorChannelHex(trimmed);
	}
	const rgbMatch = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(trimmed);
	if (!rgbMatch) return null;
	const channels = [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
	if (channels.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) return null;
	return [channels[0], channels[1], channels[2]];
}

function linearizeChannel(channel255: number): number {
	const s = channel255 / 255;
	return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function getRelativeLuminance(rgb: [number, number, number]): number {
	const [r, g, b] = rgb;
	return 0.2126 * linearizeChannel(r) + 0.7152 * linearizeChannel(g) + 0.0722 * linearizeChannel(b);
}

export function getInstanceDomainStyle(themeColor: string | null | undefined): CSSProperties | null {
	const rgb = parseCssColorRgb(themeColor);
	if (!rgb) return null;
	const luminance = getRelativeLuminance(rgb);
	const isLightColor = luminance > 0.55;
	const edgeColor = isLightColor ? 'rgba(0, 0, 0, 0.78)' : 'rgba(255, 255, 255, 0.78)';
	const haloColor = isLightColor ? 'rgba(0, 0, 0, 0.4)' : 'rgba(255, 255, 255, 0.32)';
	return {
		color: themeColor!.trim(),
		WebkitTextStroke: `0.45px ${edgeColor}`,
		textShadow: `0 0 1.5px ${edgeColor}, 0 0 3px ${haloColor}`,
		paintOrder: 'stroke fill',
		opacity: 1,
	};
}
