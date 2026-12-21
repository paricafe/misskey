/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const CHRISTMAS_HAT_WINDOW = {
	month: 11, // December (0-indexed)
	startDay: 20,
	endDay: 27,
} as const;

export function isChristmasHatSeason(now: Date = new Date()): boolean {
	return now.getMonth() === CHRISTMAS_HAT_WINDOW.month
		&& now.getDate() >= CHRISTMAS_HAT_WINDOW.startDay
		&& now.getDate() <= CHRISTMAS_HAT_WINDOW.endDay;
}

export const SANTA_HAT_CHIBI_SVG = {
	viewBox: '0 0 88 72',
	crownPath: 'M13 48 C10 26, 25 10, 46 11 C61 12, 72 22, 72 36 C67 34, 62 34, 58 37 C57 29, 51 25, 44 27 C49 33, 52 40, 53 49 Z',
	highlightArcPath: 'M23 36 C25 25, 33 18, 44 17',
	brimPath: 'M9 49 C8 44.5, 12 41.5, 16.5 42.5 C20 39.8, 26 40, 29.5 42 C33.5 40, 39.5 40, 43.5 42.2 C47.5 41, 53 42.2, 55.5 45.5 C59.5 46, 61 50, 59 53.8 C57 57, 52.5 57.5, 48.5 56 C43 57.5, 36.5 57.2, 31.5 55.8 C26 57.2, 19.5 57, 15 55.6 C10.5 56.5, 8.2 53, 9 49 Z',
	outlineColor: '#4c1824',
} as const;
