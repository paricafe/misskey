/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { writeJson, writeString } from './storage.js';

export type PakkiContrastLevel = 'high' | 'medium' | 'low';
export type PakkiFontPreset = 'serif' | 'sans' | 'system';

export type PakkiThemeVarMap = Record<string, string>;

export type PakkiBootThemeCache = {
	bg: string;
	fg: string;
	accent: string;
	htmlThemeColor: string;
	colorScheme: 'light' | 'dark';
	contrast: PakkiContrastLevel;
};

type PakkiBaseTokens = {
	bg: string;
	fg: string;
	fgHighlighted: string;
	fgMuted: string;
	accent: string;
	fgOnAccent: string;
	surface: string;
	surfaceHover: string;
	surfaceNested: string;
	surfaceControl: string;
	surfaceControlHover: string;
	surfaceGlass: string;
	dockGlass: string;
	border: string;
	borderStrong: string;
	divider: string;
	popup: string;
	modalBg: string;
	drawerBg: string;
	shadow: string;
	shadowSegment: string;
	shadowStage: string;
	ctaBg: string;
	ctaFg: string;
	ctaHover: string;
	reactionActiveBg: string;
	reactionActiveFg: string;
	reactionActiveBorder: string;
	threadLine: string;
	hashtag: string;
	renote: string;
	infoBg: string;
	infoFg: string;
	infoWarnBg: string;
	infoWarnFg: string;
	htmlThemeColor: string;
	love: string;
	success: string;
	warn: string;
	error: string;
};

const PALETTES: Record<'light' | 'dark', Record<PakkiContrastLevel, PakkiBaseTokens>> = {
	light: {
		high: {
			bg: '#ffffff',
			fg: '#111113',
			fgHighlighted: '#000000',
			fgMuted: '#62626c',
			accent: '#111113',
			fgOnAccent: '#ffffff',
			surface: '#f5f5f7',
			surfaceHover: '#ebebf0',
			surfaceNested: '#ffffff',
			surfaceControl: '#f2f2f5',
			surfaceControlHover: '#e6e6ec',
			surfaceGlass: 'rgba(255, 255, 255, 0.82)',
			dockGlass: 'rgba(255, 255, 255, 0.64)',
			border: 'rgba(17, 17, 19, 0.06)',
			borderStrong: 'rgba(17, 17, 19, 0.14)',
			divider: 'rgba(17, 17, 19, 0.06)',
			popup: '#ffffff',
			modalBg: 'rgba(17, 17, 19, 0.42)',
			drawerBg: '#f5f5f7',
			shadow: '0 12px 36px rgba(17, 17, 19, 0.09), 0 2px 8px rgba(17, 17, 19, 0.04)',
			shadowSegment: '0 1px 4px rgba(17, 17, 19, 0.08), 0 0.5px 1px rgba(17, 17, 19, 0.04)',
			shadowStage: '-14px 0 36px rgba(17, 17, 19, 0.16), -2px 0 8px rgba(17, 17, 19, 0.08)',
			ctaBg: '#111113',
			ctaFg: '#ffffff',
			ctaHover: '#2a2a2f',
			reactionActiveBg: '#111113',
			reactionActiveFg: '#ffffff',
			reactionActiveBorder: 'transparent',
			threadLine: 'rgba(17, 17, 19, 0.14)',
			hashtag: '#4a4a55',
			renote: '#3d3d46',
			infoBg: '#f5f5f7',
			infoFg: '#52525c',
			infoWarnBg: '#f8f4ee',
			infoWarnFg: '#7a4d12',
			htmlThemeColor: '#ffffff',
			love: '#d63342',
			success: '#2e5a44',
			warn: '#8c5a18',
			error: '#b3261e',
		},
		medium: {
			bg: '#f8f8fa',
			fg: '#26262c',
			fgHighlighted: '#141418',
			fgMuted: '#6d6d78',
			accent: '#2b2b33',
			fgOnAccent: '#f8f8fa',
			surface: '#efeff3',
			surfaceHover: '#e4e4ea',
			surfaceNested: '#fafafc',
			surfaceControl: '#eaeaef',
			surfaceControlHover: '#dedee5',
			surfaceGlass: 'rgba(248, 248, 250, 0.84)',
			dockGlass: 'rgba(248, 248, 250, 0.64)',
			border: 'rgba(24, 24, 30, 0.055)',
			borderStrong: 'rgba(24, 24, 30, 0.12)',
			divider: 'rgba(24, 24, 30, 0.055)',
			popup: '#fafafc',
			modalBg: 'rgba(17, 17, 19, 0.40)',
			drawerBg: '#ededf2',
			shadow: '0 12px 36px rgba(24, 24, 30, 0.08), 0 2px 8px rgba(24, 24, 30, 0.035)',
			shadowSegment: '0 1px 4px rgba(17, 17, 19, 0.08), 0 0.5px 1px rgba(17, 17, 19, 0.04)',
			shadowStage: '-14px 0 36px rgba(17, 17, 19, 0.14), -2px 0 8px rgba(17, 17, 19, 0.06)',
			ctaBg: '#2b2b33',
			ctaFg: '#f8f8fa',
			ctaHover: '#3c3c46',
			reactionActiveBg: '#2b2b33',
			reactionActiveFg: '#f8f8fa',
			reactionActiveBorder: 'transparent',
			threadLine: 'rgba(24, 24, 30, 0.12)',
			hashtag: '#595964',
			renote: '#4e4e58',
			infoBg: '#efeff3',
			infoFg: '#5c5c68',
			infoWarnBg: '#f8f4ee',
			infoWarnFg: '#7a4d12',
			htmlThemeColor: '#f8f8fa',
			love: '#d63342',
			success: '#2e5a44',
			warn: '#8c5a18',
			error: '#b3261e',
		},
		low: {
			bg: '#f0f0f4',
			fg: '#3b3b44',
			fgHighlighted: '#26262e',
			fgMuted: '#777784',
			accent: '#454550',
			fgOnAccent: '#f2f2f6',
			surface: '#e5e5eb',
			surfaceHover: '#dadae2',
			surfaceNested: '#f4f4f7',
			surfaceControl: '#e0e0e7',
			surfaceControlHover: '#d4d4dd',
			surfaceGlass: 'rgba(240, 240, 244, 0.84)',
			dockGlass: 'rgba(240, 240, 244, 0.66)',
			border: 'rgba(38, 38, 48, 0.05)',
			borderStrong: 'rgba(38, 38, 48, 0.10)',
			divider: 'rgba(38, 38, 48, 0.05)',
			popup: '#f3f3f6',
			modalBg: 'rgba(24, 24, 28, 0.38)',
			drawerBg: '#e2e2e9',
			shadow: '0 10px 30px rgba(38, 38, 48, 0.065), 0 2px 8px rgba(38, 38, 48, 0.03)',
			shadowSegment: '0 1px 3px rgba(38, 38, 48, 0.07), 0 0.5px 1px rgba(38, 38, 48, 0.035)',
			shadowStage: '-12px 0 32px rgba(38, 38, 48, 0.12), -2px 0 8px rgba(38, 38, 48, 0.05)',
			ctaBg: '#454550',
			ctaFg: '#f2f2f6',
			ctaHover: '#545460',
			reactionActiveBg: '#454550',
			reactionActiveFg: '#f2f2f6',
			reactionActiveBorder: 'transparent',
			threadLine: 'rgba(38, 38, 48, 0.10)',
			hashtag: '#686874',
			renote: '#5e5e6a',
			infoBg: '#e5e5eb',
			infoFg: '#6c6c78',
			infoWarnBg: '#f3ede5',
			infoWarnFg: '#7a5220',
			htmlThemeColor: '#f0f0f4',
			love: '#bd4b56',
			success: '#3e6652',
			warn: '#886330',
			error: '#9d3d37',
		},
	},
	dark: {
		high: {
			bg: '#000000',
			fg: '#f4f4f6',
			fgHighlighted: '#ffffff',
			fgMuted: '#8e8e98',
			accent: '#f4f4f6',
			fgOnAccent: '#000000',
			surface: '#141416',
			surfaceHover: '#1d1d21',
			surfaceNested: '#1f1f24',
			surfaceControl: '#18181c',
			surfaceControlHover: '#24242a',
			surfaceGlass: 'rgba(10, 10, 12, 0.78)',
			dockGlass: 'rgba(14, 14, 18, 0.60)',
			border: 'rgba(245, 245, 247, 0.07)',
			borderStrong: 'rgba(245, 245, 247, 0.16)',
			divider: 'rgba(245, 245, 247, 0.07)',
			popup: '#1c1c1f',
			modalBg: 'rgba(24, 24, 28, 0.64)',
			drawerBg: '#0f0f12',
			shadow: '0 18px 48px rgba(0, 0, 0, 0.62), inset 0 0.5px 0 rgba(255, 255, 255, 0.08)',
			shadowSegment: '0 1px 4px rgba(0, 0, 0, 0.42), inset 0 0.5px 0 rgba(255, 255, 255, 0.08)',
			shadowStage: '-18px 0 44px rgba(0, 0, 0, 0.72), -1px 0 0 rgba(255, 255, 255, 0.08)',
			ctaBg: '#f4f4f6',
			ctaFg: '#000000',
			ctaHover: '#dcdce2',
			reactionActiveBg: '#a4a4b0',
			reactionActiveFg: '#111114',
			reactionActiveBorder: 'rgba(255, 255, 255, 0.14)',
			threadLine: 'rgba(245, 245, 247, 0.18)',
			hashtag: '#b4b4be',
			renote: '#c6c6d0',
			infoBg: '#141416',
			infoFg: '#a1a1ac',
			infoWarnBg: '#1c1813',
			infoWarnFg: '#d4b27d',
			htmlThemeColor: '#000000',
			love: '#ef5b67',
			success: '#7da68d',
			warn: '#c9a26b',
			error: '#e06c65',
		},
		medium: {
			bg: '#0c0c0e',
			fg: '#dcdce2',
			fgHighlighted: '#ececf0',
			fgMuted: '#868692',
			accent: '#d4d4dc',
			fgOnAccent: '#111114',
			surface: '#18181c',
			surfaceHover: '#222227',
			surfaceNested: '#232329',
			surfaceControl: '#1e1e23',
			surfaceControlHover: '#292930',
			surfaceGlass: 'rgba(14, 14, 18, 0.78)',
			dockGlass: 'rgba(18, 18, 22, 0.60)',
			border: 'rgba(220, 220, 230, 0.06)',
			borderStrong: 'rgba(220, 220, 230, 0.13)',
			divider: 'rgba(220, 220, 230, 0.06)',
			popup: '#1f1f24',
			modalBg: 'rgba(18, 18, 22, 0.64)',
			drawerBg: '#131317',
			shadow: '0 18px 44px rgba(0, 0, 0, 0.44), inset 0 0.5px 0 rgba(255, 255, 255, 0.07)',
			shadowSegment: '0 1px 4px rgba(0, 0, 0, 0.36), inset 0 0.5px 0 rgba(255, 255, 255, 0.07)',
			shadowStage: '-18px 0 44px rgba(0, 0, 0, 0.64), -1px 0 0 rgba(255, 255, 255, 0.07)',
			ctaBg: '#d4d4dc',
			ctaFg: '#111114',
			ctaHover: '#c0c0ca',
			reactionActiveBg: '#9c9ca8',
			reactionActiveFg: '#141418',
			reactionActiveBorder: 'rgba(255, 255, 255, 0.12)',
			threadLine: 'rgba(220, 220, 230, 0.15)',
			hashtag: '#a0a0ac',
			renote: '#b4b4c0',
			infoBg: '#18181c',
			infoFg: '#9696a2',
			infoWarnBg: '#1c1813',
			infoWarnFg: '#d4b27d',
			htmlThemeColor: '#0c0c0e',
			love: '#ef5b67',
			success: '#7da68d',
			warn: '#c9a26b',
			error: '#e06c65',
		},
		low: {
			bg: '#16161a',
			fg: '#c2c2cc',
			fgHighlighted: '#d4d4de',
			fgMuted: '#7a7a87',
			accent: '#b8b8c4',
			fgOnAccent: '#18181d',
			surface: '#202026',
			surfaceHover: '#292930',
			surfaceNested: '#282830',
			surfaceControl: '#25252c',
			surfaceControlHover: '#2f2f38',
			surfaceGlass: 'rgba(22, 22, 28, 0.78)',
			dockGlass: 'rgba(24, 24, 30, 0.62)',
			border: 'rgba(200, 200, 212, 0.055)',
			borderStrong: 'rgba(200, 200, 212, 0.11)',
			divider: 'rgba(200, 200, 212, 0.055)',
			popup: '#26262d',
			modalBg: 'rgba(18, 18, 22, 0.58)',
			drawerBg: '#1a1a20',
			shadow: '0 16px 38px rgba(0, 0, 0, 0.36), inset 0 0.5px 0 rgba(255, 255, 255, 0.06)',
			shadowSegment: '0 1px 4px rgba(0, 0, 0, 0.30), inset 0 0.5px 0 rgba(255, 255, 255, 0.06)',
			shadowStage: '-16px 0 38px rgba(0, 0, 0, 0.52), -1px 0 0 rgba(255, 255, 255, 0.06)',
			ctaBg: '#b8b8c4',
			ctaFg: '#18181d',
			ctaHover: '#a5a5b2',
			reactionActiveBg: '#92929e',
			reactionActiveFg: '#18181d',
			reactionActiveBorder: 'rgba(255, 255, 255, 0.10)',
			threadLine: 'rgba(200, 200, 212, 0.12)',
			hashtag: '#8e8e9b',
			renote: '#a0a0ad',
			infoBg: '#202026',
			infoFg: '#868693',
			infoWarnBg: '#221d17',
			infoWarnFg: '#c5a574',
			htmlThemeColor: '#16161a',
			love: '#d16b74',
			success: '#789984',
			warn: '#b89668',
			error: '#c9746e',
		},
	},
};

export function getPakkiThemeVars(darkMode: boolean, contrast: PakkiContrastLevel = 'medium'): PakkiThemeVarMap {
	const scheme = darkMode ? 'dark' : 'light';
	const t = PALETTES[scheme][contrast];
	return {
		'--MI_THEME-bg': t.bg,
		'--MI_THEME-fg': t.fg,
		'--MI_THEME-fgHighlighted': t.fgHighlighted,
		'--MI_THEME-accent': t.accent,
		'--MI_THEME-fgOnAccent': t.fgOnAccent,
		'--MI_THEME-panel': t.surface,
		'--MI_THEME-panelHighlight': t.surfaceHover,
		'--MI_THEME-divider': t.divider,
		'--MI_THEME-popup': t.popup,
		'--MI_THEME-modalBg': t.modalBg,
		'--MI_THEME-htmlThemeColor': t.htmlThemeColor,
		'--MI_THEME-love': t.love,
		'--MI_THEME-success': t.success,
		'--MI_THEME-warn': t.warn,
		'--MI_THEME-error': t.error,
		'--MI_THEME-link': t.accent,
		'--MI_THEME-hashtag': t.hashtag,
		'--MI_THEME-mention': t.accent,
		'--MI_THEME-mentionMe': t.accent,
		'--MI_THEME-renote': t.renote,
		'--MI_THEME-infoBg': t.infoBg,
		'--MI_THEME-infoFg': t.infoFg,
		'--MI_THEME-infoWarnBg': t.infoWarnBg,
		'--MI_THEME-infoWarnFg': t.infoWarnFg,
		'--pakki-bg': t.bg,
		'--pakki-fg': t.fg,
		'--pakki-fg-strong': t.fgHighlighted,
		'--pakki-fg-muted': t.fgMuted,
		'--pakki-accent': t.accent,
		'--pakki-accent-fg': t.fgOnAccent,
		'--pakki-surface': t.surface,
		'--pakki-surface-hover': t.surfaceHover,
		'--pakki-surface-nested': t.surfaceNested,
		'--pakki-surface-control': t.surfaceControl,
		'--pakki-surface-control-hover': t.surfaceControlHover,
		'--pakki-surface-glass': t.surfaceGlass,
		'--pakki-glass': t.surfaceGlass,
		'--pakki-dock-glass': t.dockGlass,
		'--pakki-border': t.border,
		'--pakki-border-strong': t.borderStrong,
		'--pakki-divider': t.divider,
		'--pakki-popup': t.popup,
		'--pakki-modal-bg': t.modalBg,
		'--pakki-drawer-bg': t.drawerBg,
		'--pakki-shadow-floating': t.shadow,
		'--pakki-shadow-segment': t.shadowSegment,
		'--pakki-shadow-stage': t.shadowStage,
		'--pakki-cta-bg': t.ctaBg,
		'--pakki-cta-fg': t.ctaFg,
		'--pakki-cta-hover': t.ctaHover,
		'--pakki-reaction-active-bg': t.reactionActiveBg,
		'--pakki-reaction-active-fg': t.reactionActiveFg,
		'--pakki-reaction-active-border': t.reactionActiveBorder,
		'--pakki-thread-line': t.threadLine,
		'--pakki-love': t.love,
		'--pakki-success': t.success,
		'--pakki-warn': t.warn,
		'--pakki-error': t.error,
	};
}

export function getPakkiBootThemeCache(darkMode: boolean, contrast: PakkiContrastLevel = 'medium'): PakkiBootThemeCache {
	const scheme = darkMode ? 'dark' : 'light';
	const t = PALETTES[scheme][contrast];
	return {
		bg: t.bg,
		fg: t.fg,
		accent: t.accent,
		htmlThemeColor: t.htmlThemeColor,
		colorScheme: scheme,
		contrast,
	};
}

export function clampPakkiFontSizeStep(value: unknown): number {
	const num = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 1;
	return Math.max(0, Math.min(10, num));
}

export function applyPakkiThemeToDocument(opts: {
	darkMode: boolean;
	contrast: PakkiContrastLevel;
	font: PakkiFontPreset;
	fontSize?: number;
	animation: boolean;
}): void {
	if (typeof window === 'undefined') return;
	const doc = window.document;
	const htmlEl = doc.documentElement;
	const bodyEl = doc.body;
	const scheme = opts.darkMode ? 'dark' : 'light';
	const vars = getPakkiThemeVars(opts.darkMode, opts.contrast);
	const fontStep = clampPakkiFontSizeStep(opts.fontSize);

	htmlEl.dataset.ui = 'pakki';
	htmlEl.dataset.colorScheme = scheme;
	htmlEl.dataset.pakkiContrast = opts.contrast;
	htmlEl.dataset.pakkiFont = opts.font;
	htmlEl.dataset.pakkiStandalone = 'true';
	htmlEl.style.setProperty('color-scheme', scheme);

	for (let step = 0; step <= 10; step++) {
		htmlEl.classList.toggle(`f-${step}`, step === fontStep);
	}

	for (const [key, value] of Object.entries(vars)) {
		htmlEl.style.setProperty(key, value);
	}

	if (bodyEl) {
		bodyEl.dataset.ui = 'pakki';
		bodyEl.dataset.colorScheme = scheme;
		bodyEl.dataset.pakkiContrast = opts.contrast;
		bodyEl.dataset.pakkiFont = opts.font;
		bodyEl.dataset.pakkiAnimate = opts.animation ? 'true' : 'false';
	}

	const themeMeta = doc.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
	if (themeMeta) {
		themeMeta.setAttribute('content', vars['--MI_THEME-htmlThemeColor']);
	}

	writeJson('pakkiBootTheme', getPakkiBootThemeCache(opts.darkMode, opts.contrast));
	writeString('colorScheme', scheme);
	writeString('darkMode', opts.darkMode ? 'true' : 'false');
	writeString('fontSize', String(fontStep));
}
