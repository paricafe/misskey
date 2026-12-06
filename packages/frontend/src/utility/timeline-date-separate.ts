/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed } from 'vue';
import type { Ref, ShallowRef } from 'vue';

type DayStamp = {
	date: Date;
	year: number;
	month: number;
	day: number;
	text: string;
};

const MAX_DAY_STAMP_CACHE = 2048;
const dayStampCache = new Map<string, DayStamp>();

function getDayStamp(iso: string): DayStamp {
	const cached = dayStampCache.get(iso);
	if (cached !== undefined) return cached;
	const date = new Date(iso);
	const month = date.getMonth();
	const day = date.getDate();
	const stamp: DayStamp = {
		date,
		year: date.getFullYear(),
		month,
		day,
		text: `${(month + 1).toString()}/${day.toString()}`,
	};
	if (dayStampCache.size >= MAX_DAY_STAMP_CACHE) {
		dayStampCache.clear();
	}
	dayStampCache.set(iso, stamp);
	return stamp;
}

export function getDateText(dateInstance: Date) {
	const date = dateInstance.getDate();
	const month = dateInstance.getMonth() + 1;
	return `${month.toString()}/${date.toString()}`;
}

export function isSeparatorNeeded(
	prev: string | null,
	next: string | null,
) {
	if (prev == null || next == null) return false;
	const prevStamp = getDayStamp(prev);
	const nextStamp = getDayStamp(next);
	return (
		prevStamp.year !== nextStamp.year ||
		prevStamp.month !== nextStamp.month ||
		prevStamp.day !== nextStamp.day
	);
}

export function getSeparatorInfo(
	prev: string | null,
	next: string | null,
) {
	if (prev == null || next == null) return null;
	const prevStamp = getDayStamp(prev);
	const nextStamp = getDayStamp(next);
	return {
		prevDate: prevStamp.date,
		prevText: prevStamp.text,
		nextDate: nextStamp.date,
		nextText: nextStamp.text,
	};
}

export type DateSeparetedTimelineItem<T> = {
	id: string;
	type: 'item';
	data: T;
} | {
	id: string;
	type: 'date';
	prev: Date;
	prevText: string;
	next: Date;
	nextText: string;
};

export function makeDateSeparatedTimelineComputedRef<T extends { id: string; createdAt: string; }>(items: Ref<T[]> | ShallowRef<T[]>) {
	return computed<DateSeparetedTimelineItem<T>[]>(() => {
		const tl: DateSeparetedTimelineItem<T>[] = [];
		for (let i = 0; i < items.value.length; i++) {
			const item = items.value[i];

			const date = new Date(item.createdAt);
			const nextDate = items.value[i + 1] ? new Date(items.value[i + 1].createdAt) : null;

			tl.push({
				id: item.id,
				type: 'item',
				data: item,
			});

			if (
				i !== items.value.length - 1 &&
					nextDate != null && (
					date.getFullYear() !== nextDate.getFullYear() ||
						date.getMonth() !== nextDate.getMonth() ||
						date.getDate() !== nextDate.getDate()
				)
			) {
				tl.push({
					id: `date-${item.id}`,
					type: 'date',
					prev: date,
					prevText: getDateText(date),
					next: nextDate,
					nextText: getDateText(nextDate),
				});
			}
		}
		return tl;
	});
}

export type DateGroupedTimelineItem<T> = {
	date: Date;
	items: T[];
};

export function makeDateGroupedTimelineComputedRef<T extends { id: string; createdAt: string; }>(items: Ref<T[]> | ShallowRef<T[]>, span: 'day' | 'month' = 'day') {
	return computed<DateGroupedTimelineItem<T>[]>(() => {
		const tl: DateGroupedTimelineItem<T>[] = [];
		for (let i = 0; i < items.value.length; i++) {
			const item = items.value[i];
			const date = new Date(item.createdAt);
			const _nextDate = items.value[i + 1] ? new Date(items.value[i + 1].createdAt) : null;

			if (tl.length === 0 || (
				span === 'day' && tl[tl.length - 1].date.getTime() !== date.getTime()
			) || (
				span === 'month' && (
					tl[tl.length - 1].date.getFullYear() !== date.getFullYear() ||
					tl[tl.length - 1].date.getMonth() !== date.getMonth()
				)
			)) {
				tl.push({
					date,
					items: [],
				});
			}
			tl[tl.length - 1].items.push(item);
		}
		return tl;
	});
}
