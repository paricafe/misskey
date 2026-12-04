/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export function getDateText(dateInstance: Date): string {
	return `${(dateInstance.getMonth() + 1).toString()}/${dateInstance.getDate().toString()}`;
}

export function isSeparatorNeeded(prev: string | null, next: string | null): boolean {
	if (prev == null || next == null) return false;
	const prevDate = new Date(prev);
	const nextDate = new Date(next);
	return (
		prevDate.getFullYear() !== nextDate.getFullYear() ||
		prevDate.getMonth() !== nextDate.getMonth() ||
		prevDate.getDate() !== nextDate.getDate()
	);
}

export function getSeparatorInfo(prev: string | null, next: string | null) {
	if (prev == null || next == null) return null;
	const prevDate = new Date(prev);
	const nextDate = new Date(next);
	return {
		prevDate,
		prevText: getDateText(prevDate),
		nextDate,
		nextText: getDateText(nextDate),
	};
}
