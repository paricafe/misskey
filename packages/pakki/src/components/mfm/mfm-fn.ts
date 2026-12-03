/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { clamp } from '../../core/motion.js';
import styles from './mfm.module.scss';
import type { CSSProperties } from 'react';

export type MfmFnPresentation = {
	kind: 'standard' | 'sparkle' | 'blur' | 'ruby' | 'unixtime' | 'clickable';
	className?: string;
	style?: CSSProperties;
	unixtimeSeconds?: number;
};

const HEX_COLOR_RE = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const BORDER_STYLES = new Set([
	'solid',
	'dashed',
	'dotted',
	'double',
	'groove',
	'ridge',
	'inset',
	'outset',
	'none',
]);

function parseTimeSeconds(raw: unknown, fallback: number, min: number, max: number): number {
	if (typeof raw !== 'string') return fallback;
	const trimmed = raw.trim();
	if (trimmed.endsWith('ms')) {
		const num = Number.parseFloat(trimmed.slice(0, -2));
		return Number.isFinite(num) ? clamp(num / 1000, min, max) : fallback;
	}
	if (trimmed.endsWith('s')) {
		const num = Number.parseFloat(trimmed.slice(0, -1));
		return Number.isFinite(num) ? clamp(num, min, max) : fallback;
	}
	const num = Number.parseFloat(trimmed);
	return Number.isFinite(num) ? clamp(num, min, max) : fallback;
}

function parseNumberArg(raw: unknown, fallback: number, min: number, max: number): number {
	if (typeof raw !== 'string') return fallback;
	const num = Number.parseFloat(raw);
	return Number.isFinite(num) ? clamp(num, min, max) : fallback;
}

function parseLoopCount(raw: unknown): string {
	if (typeof raw !== 'string') return 'infinite';
	const num = Number.parseInt(raw, 10);
	if (!Number.isFinite(num) || num < 0) return 'infinite';
	return String(clamp(num, 0, 100));
}

function parseHexColor(raw: unknown): string | null {
	if (typeof raw !== 'string') return null;
	const match = HEX_COLOR_RE.exec(raw.trim());
	return match ? `#${match[1]}` : null;
}

export function computeMfmFnPresentation(
	name: string,
	args: Record<string, string | true>,
	animatedMfm: boolean,
): MfmFnPresentation {
	const speed = `${parseTimeSeconds(args.speed, 1, 0.1, 10)}s`;
	const delay = `${parseTimeSeconds(args.delay, 0, 0, 10)}s`;
	const loop = parseLoopCount(args.loop);

	switch (name) {
		case 'tada':
			return {
				kind: 'standard',
				className: styles.fnInlineBlock,
				style: animatedMfm
					? {
						fontSize: '150%',
						animation: `global-tada ${speed} linear ${delay} ${loop} both`,
					}
					: { fontSize: '150%' },
			};
		case 'jelly':
			return {
				kind: 'standard',
				className: styles.fnInlineBlock,
				style: animatedMfm
					? { animation: `mfm-rubberBand ${speed} linear ${delay} ${loop} both` }
					: undefined,
			};
		case 'twitch':
			return {
				kind: 'standard',
				className: styles.fnInlineBlock,
				style: animatedMfm
					? { animation: `mfm-twitch ${parseTimeSeconds(args.speed, 0.5, 0.1, 10)}s ease ${delay} ${loop} both` }
					: undefined,
			};
		case 'shake':
			return {
				kind: 'standard',
				className: styles.fnInlineBlock,
				style: animatedMfm
					? { animation: `mfm-shake ${parseTimeSeconds(args.speed, 0.5, 0.1, 10)}s ease ${delay} ${loop} both` }
					: undefined,
			};
		case 'spin': {
			const direction = args.left ? 'reverse' : args.alternate ? 'alternate' : 'normal';
			const keyframe = args.x ? 'mfm-spinX' : args.y ? 'mfm-spinY' : 'mfm-spin';
			const spinSpeed = `${parseTimeSeconds(args.speed, 1.5, 0.1, 10)}s`;
			return {
				kind: 'standard',
				className: styles.fnInlineBlock,
				style: animatedMfm
					? { animation: `${keyframe} ${spinSpeed} linear ${delay} ${loop} ${direction}` }
					: undefined,
			};
		}
		case 'jump':
			return {
				kind: 'standard',
				className: styles.fnInlineBlock,
				style: animatedMfm
					? { animation: `mfm-jump ${parseTimeSeconds(args.speed, 0.75, 0.1, 10)}s linear ${delay} ${loop} both` }
					: undefined,
			};
		case 'bounce':
			return {
				kind: 'standard',
				className: styles.fnInlineBlock,
				style: animatedMfm
					? {
						animation: `mfm-bounce ${parseTimeSeconds(args.speed, 0.75, 0.1, 10)}s linear ${delay} ${loop} both`,
						transformOrigin: 'center bottom',
					}
					: undefined,
			};
		case 'rainbow':
			return {
				kind: 'standard',
				className: 'mfm-rainbow-fallback',
				style: animatedMfm
					? { animation: `mfm-rainbow ${speed} linear ${delay} ${loop}` }
					: undefined,
			};
		case 'sparkle':
			return { kind: animatedMfm ? 'sparkle' : 'standard' };
		case 'flip': {
			const h = Boolean(args.h);
			const v = Boolean(args.v);
			const transform = h && v ? 'scale(-1, -1)' : v ? 'scaleY(-1)' : 'scaleX(-1)';
			return {
				kind: 'standard',
				className: styles.fnInlineBlock,
				style: { transform },
			};
		}
		case 'rotate': {
			const deg = parseNumberArg(args.deg, 90, -3600, 3600);
			return {
				kind: 'standard',
				className: styles.fnInlineBlock,
				style: { transform: `rotate(${deg}deg)`, transformOrigin: 'center center' },
			};
		}
		case 'position': {
			const x = parseNumberArg(args.x, 0, -10, 10);
			const y = parseNumberArg(args.y, 0, -10, 10);
			return {
				kind: 'standard',
				className: styles.fnInlineBlock,
				style: { transform: `translateX(${x}em) translateY(${y}em)` },
			};
		}
		case 'scale': {
			const x = parseNumberArg(args.x, 1, -5, 5);
			const y = parseNumberArg(args.y, 1, -5, 5);
			return {
				kind: 'standard',
				className: styles.fnInlineBlock,
				style: { transform: `scale(${x}, ${y})` },
			};
		}
		case 'x2':
			return { kind: 'standard', className: 'mfm-x2' };
		case 'x3':
			return { kind: 'standard', className: 'mfm-x3' };
		case 'x4':
			return { kind: 'standard', className: 'mfm-x4' };
		case 'font': {
			if (args.serif) return { kind: 'standard', className: styles.fontSerif };
			if (args.monospace) return { kind: 'standard', className: styles.fontMonospace };
			if (args.cursive) return { kind: 'standard', className: styles.fontCursive };
			if (args.fantasy) return { kind: 'standard', className: styles.fontFantasy };
			if (args.emoji) return { kind: 'standard', className: styles.fontEmoji };
			return { kind: 'standard' };
		}
		case 'blur':
			return { kind: 'blur' };
		case 'fg': {
			const color = parseHexColor(args.color);
			return { kind: 'standard', style: color ? { color } : undefined };
		}
		case 'bg': {
			const color = parseHexColor(args.color);
			return {
				kind: 'standard',
				style: color
					? { backgroundColor: color, borderRadius: '4px', padding: '0 3px' }
					: undefined,
			};
		}
		case 'border': {
			const borderWidth = parseNumberArg(args.width, 1, 0, 12);
			const rawStyle = typeof args.style === 'string' && BORDER_STYLES.has(args.style) ? args.style : 'solid';
			const color = parseHexColor(args.color) ?? 'var(--pakki-accent)';
			const radius = parseNumberArg(args.radius, 8, 0, 32);
			return {
				kind: 'standard',
				className: styles.fnBorder,
				style: {
					border: `${borderWidth}px ${rawStyle} ${color}`,
					borderRadius: `${radius}px`,
					overflow: args.noclip ? undefined : 'hidden',
				},
			};
		}
		case 'ruby':
			return { kind: 'ruby' };
		case 'unixtime': {
			const sec = parseNumberArg(args.time, Number.NaN, -62135596800, 253402300799);
			return {
				kind: 'unixtime',
				unixtimeSeconds: Number.isFinite(sec) ? Math.floor(sec) : undefined,
			};
		}
		case 'clickable':
			return { kind: 'clickable' };
		default:
			return { kind: 'standard' };
	}
}
