/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pakkiI18n } from '../core/runtime.js';
import { PakkiSystemIcon } from '../overlays/PakkiSystemIcon.js';
import { cx, h } from '../shell/h.js';
import { PakkiButton } from '../ui/PakkiButton.js';
import { PakkiInput } from '../ui/PakkiInput.js';
import { PakkiSelect } from '../ui/PakkiSelect.js';
import { PakkiSwitch } from '../ui/PakkiSwitch.js';
import styles from './pakki-poll-editor.module.scss';
import type { PakkiPollDraft } from '../core/types.js';
import type { DragEvent as ReactDragEvent } from 'react';

export type PakkiPollEditorValue = PakkiPollDraft;

export type PollEditorResult = PakkiPollEditorValue;

export type PakkiPollExpirationMode = 'infinite' | 'at' | 'after';
export type PakkiPollDurationUnit = 'second' | 'minute' | 'hour' | 'day';

export type PakkiPollEditorProps = {
	value: PakkiPollEditorValue;
	maxChoices?: number;
	onChange?: (next: PakkiPollEditorValue) => void;
	onUpdateValue?: (next: PakkiPollEditorValue) => void;
	onDestroyed?: () => void;
	className?: string;
};

function pad2(n: number): string {
	return String(n).padStart(2, '0');
}

function formatLocalDate(date: Date): string {
	return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function formatLocalTime(date: Date): string {
	return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function parseLocalDateTime(dateStr: string, timeStr: string): number | null {
	if (!dateStr || !timeStr) return null;
	const ts = new Date(`${dateStr}T${timeStr}`).getTime();
	if (Number.isFinite(ts)) return ts;
	const fallback = new Date(`${dateStr} ${timeStr}`).getTime();
	return Number.isFinite(fallback) ? fallback : null;
}

function computeExpiredAfter(amount: number, unit: PakkiPollDurationUnit): number | null {
	let base = Number.parseInt(String(amount), 10);
	if (!Number.isFinite(base)) return null;
	switch (unit) {
		case 'day':
			base *= 24 * 60 * 60 * 1000;
			return base;
		case 'hour':
			base *= 60 * 60 * 1000;
			return base;
		case 'minute':
			base *= 60 * 1000;
			return base;
		case 'second':
			base *= 1000;
			return base;
		default:
			return null;
	}
}

function deriveInitialExpiration(val: PakkiPollEditorValue): {
	expiration: PakkiPollExpirationMode;
	atDate: string;
	atTime: string;
	after: number;
	unit: PakkiPollDurationUnit;
} {
	const tomorrow = new Date(Date.now() + 86400000);
	let expiration: PakkiPollExpirationMode = 'infinite';
	let atDate = formatLocalDate(tomorrow);
	let atTime = '00:00';
	let after = 0;
	let unit: PakkiPollDurationUnit = 'second';

	if (val.expiresAt) {
		expiration = 'at';
		const d = new Date(val.expiresAt);
		atDate = formatLocalDate(d);
		atTime = formatLocalTime(d);
	} else if (typeof val.expiredAfter === 'number') {
		expiration = 'after';
		after = val.expiredAfter / 1000;
		if (after > 0 && after % 86400 === 0) {
			unit = 'day';
			after /= 86400;
		} else if (after > 0 && after % 3600 === 0) {
			unit = 'hour';
			after /= 3600;
		} else if (after > 0 && after % 60 === 0) {
			unit = 'minute';
			after /= 60;
		}
	}

	return { expiration, atDate, atTime, after, unit };
}

export function PakkiPollEditor({
	value,
	maxChoices = 10,
	onChange,
	onUpdateValue,
	className,
}: PakkiPollEditorProps) {
	const initial = useMemo(() => deriveInitialExpiration(value), []);
	const [choices, setChoices] = useState<string[]>(() => [...value.choices]);
	const [multiple, setMultiple] = useState<boolean>(value.multiple);
	const [expiration, setExpiration] = useState<PakkiPollExpirationMode>(initial.expiration);
	const [atDate, setAtDate] = useState<string>(initial.atDate);
	const [atTime, setAtTime] = useState<string>(initial.atTime);
	const [after, setAfter] = useState<number>(initial.after);
	const [unit, setUnit] = useState<PakkiPollDurationUnit>(initial.unit);
	const dragIndexRef = useRef<number | null>(null);

	const latestRef = useRef({
		choices,
		multiple,
		expiration,
		atDate,
		atTime,
		after,
		unit,
	});
	latestRef.current = {
		choices,
		multiple,
		expiration,
		atDate,
		atTime,
		after,
		unit,
	};

	const onChangeRef = useRef(onChange);
	onChangeRef.current = onChange;
	const onUpdateValueRef = useRef(onUpdateValue);
	onUpdateValueRef.current = onUpdateValue;
	const lastExternalValueRef = useRef<PakkiPollEditorValue>(value);

	useEffect(() => {
		const prevExt = lastExternalValueRef.current;
		lastExternalValueRef.current = value;
		if (prevExt === value) return;
		const cur = latestRef.current;
		const sameChoices = cur.choices.length === value.choices.length
			&& cur.choices.every((c, idx) => c === value.choices[idx]);
		if (!sameChoices) {
			setChoices([...value.choices]);
		}
		if (cur.multiple !== value.multiple) {
			setMultiple(value.multiple);
		}
	}, [value]);

	const commitSnapshot = useCallback((nextState: {
		choices?: string[];
		multiple?: boolean;
		expiration?: PakkiPollExpirationMode;
		atDate?: string;
		atTime?: string;
		after?: number;
		unit?: PakkiPollDurationUnit;
	}) => {
		const merged = { ...latestRef.current, ...nextState };
		latestRef.current = merged;
		const snapshot: PakkiPollEditorValue = {
			choices: merged.choices,
			multiple: merged.multiple,
			expiresAt: merged.expiration === 'at' ? parseLocalDateTime(merged.atDate, merged.atTime) : null,
			expiredAfter: merged.expiration === 'after' ? computeExpiredAfter(merged.after, merged.unit) : null,
		};
		onChangeRef.current?.(snapshot);
		onUpdateValueRef.current?.(snapshot);
	}, []);

	const expirationItems = useMemo(() => [
		{ label: pakkiI18n.ts._poll.infinite, value: 'infinite' as const },
		{ label: pakkiI18n.ts._poll.at, value: 'at' as const },
		{ label: pakkiI18n.ts._poll.after, value: 'after' as const },
	], []);

	const unitItems = useMemo(() => [
		{ label: pakkiI18n.ts._time.second, value: 'second' as const },
		{ label: pakkiI18n.ts._time.minute, value: 'minute' as const },
		{ label: pakkiI18n.ts._time.hour, value: 'hour' as const },
		{ label: pakkiI18n.ts._time.day, value: 'day' as const },
	], []);

	const handleChoiceInput = useCallback((index: number, nextVal: string) => {
		const nextChoices = latestRef.current.choices.map((c, idx) => (idx === index ? nextVal : c));
		setChoices(nextChoices);
		commitSnapshot({ choices: nextChoices });
	}, [commitSnapshot]);

	const addChoice = useCallback(() => {
		if (latestRef.current.choices.length >= maxChoices) return;
		const nextChoices = [...latestRef.current.choices, ''];
		setChoices(nextChoices);
		commitSnapshot({ choices: nextChoices });
	}, [commitSnapshot, maxChoices]);

	const removeChoice = useCallback((index: number) => {
		const nextChoices = latestRef.current.choices.filter((_, idx) => idx !== index);
		setChoices(nextChoices);
		commitSnapshot({ choices: nextChoices });
	}, [commitSnapshot]);

	const reorderChoice = useCallback((fromIdx: number, toIdx: number) => {
		const cur = latestRef.current.choices;
		if (fromIdx === toIdx || fromIdx < 0 || fromIdx >= cur.length || toIdx < 0 || toIdx >= cur.length) return;
		const copy = cur.slice();
		const [moved] = copy.splice(fromIdx, 1);
		if (moved === undefined) return;
		copy.splice(toIdx, 0, moved);
		setChoices(copy);
		commitSnapshot({ choices: copy });
	}, [commitSnapshot]);

	return h('div', { className: cx(styles.root, className), 'data-pakki-poll-editor': 'true' },
		choices.length < 2 && h('p', { className: styles.caution },
			h(PakkiSystemIcon, { type: 'warn', inline: true }),
			pakkiI18n.ts._poll.noOnlyOneChoice,
		),
		h('ul', { className: styles.choices },
			choices.map((choice, i) => h('li', {
				key: i,
				className: styles.choiceItem,
				draggable: true,
				onDragStart: (ev: ReactDragEvent<HTMLLIElement>) => {
					dragIndexRef.current = i;
					if (ev.dataTransfer) {
						ev.dataTransfer.effectAllowed = 'move';
						ev.dataTransfer.setData('text/plain', String(i));
					}
				},
				onDragOver: (ev: ReactDragEvent<HTMLLIElement>) => {
					ev.preventDefault();
				},
				onDrop: (ev: ReactDragEvent<HTMLLIElement>) => {
					ev.preventDefault();
					const fromStr = ev.dataTransfer?.getData('text/plain');
					const fromIdx = dragIndexRef.current ?? (fromStr ? Number.parseInt(fromStr, 10) : -1);
					dragIndexRef.current = null;
					if (Number.isInteger(fromIdx) && fromIdx >= 0) {
						reorderChoice(fromIdx, i);
					}
				},
			},
			h(PakkiInput, {
				className: styles.choiceInput,
				small: true,
				value: choice,
				placeholder: pakkiI18n.tsx._poll.choiceN({ n: i + 1 }),
				onChange: (val) => handleChoiceInput(i, String(val)),
			}),
			i > 0 && h('button', {
				type: 'button',
				className: cx('_button', styles.actionBtn),
				'data-pakki-poll-action': 'move-up',
				'aria-label': pakkiI18n.tsx._pakki.moveUpItem({ n: i + 1 }),
				onClick: () => reorderChoice(i, i - 1),
			}, h('i', { className: 'ti ti-chevron-up' })),
			i < choices.length - 1 && h('button', {
				type: 'button',
				className: cx('_button', styles.actionBtn),
				'data-pakki-poll-action': 'move-down',
				'aria-label': pakkiI18n.tsx._pakki.moveDownItem({ n: i + 1 }),
				onClick: () => reorderChoice(i, i + 1),
			}, h('i', { className: 'ti ti-chevron-down' })),
			h('button', {
				type: 'button',
				className: cx('_button', styles.actionBtn),
				'data-pakki-poll-action': 'remove',
				'aria-label': pakkiI18n.ts.remove,
				onClick: () => removeChoice(i),
			}, h('i', { className: 'ti ti-x' })),
			)),
		),
		choices.length < maxChoices
			? h(PakkiButton, {
				className: styles.add,
				dataTestId: 'poll-add-choice',
				onClick: addChoice,
			}, pakkiI18n.ts.add)
			: h(PakkiButton, {
				className: styles.add,
				dataTestId: 'poll-add-choice',
				disabled: true,
			}, pakkiI18n.ts._poll.noMore),
		h(PakkiSwitch, {
			checked: multiple,
			label: pakkiI18n.ts._poll.canMultipleVote,
			ariaLabel: pakkiI18n.ts._poll.canMultipleVote,
			onChange: (next) => {
				setMultiple(next);
				commitSnapshot({ multiple: next });
			},
		}),
		h('section', { className: styles.expirationSection },
			h('div', { className: styles.expirationRow },
				h(PakkiSelect<PakkiPollExpirationMode>, {
					value: expiration,
					items: expirationItems,
					small: true,
					label: pakkiI18n.ts._poll.expiration,
					ariaLabel: pakkiI18n.ts._poll.expiration,
					onChange: (next) => {
						setExpiration(next);
						commitSnapshot({ expiration: next });
					},
				}),
				expiration === 'at' && h('section', { className: styles.expirationDetail },
					h(PakkiInput, {
						className: styles.detailInput,
						small: true,
						type: 'date',
						value: atDate,
						label: pakkiI18n.ts._poll.deadlineDate,
						ariaLabel: pakkiI18n.ts._poll.deadlineDate,
						onChange: (next) => {
							const str = String(next);
							setAtDate(str);
							commitSnapshot({ atDate: str });
						},
					}),
					h(PakkiInput, {
						className: styles.detailInput,
						small: true,
						type: 'time',
						value: atTime,
						label: pakkiI18n.ts._poll.deadlineTime,
						ariaLabel: pakkiI18n.ts._poll.deadlineTime,
						onChange: (next) => {
							const str = String(next);
							setAtTime(str);
							commitSnapshot({ atTime: str });
						},
					}),
				),
				expiration === 'after' && h('section', { className: styles.expirationDetail },
					h(PakkiInput, {
						className: styles.detailInput,
						small: true,
						type: 'number',
						min: 1,
						value: after,
						label: pakkiI18n.ts._poll.duration,
						ariaLabel: pakkiI18n.ts._poll.duration,
						onChange: (next) => {
							const parsed = Number(next);
							const safeVal = Number.isFinite(parsed) ? parsed : 0;
							setAfter(safeVal);
							commitSnapshot({ after: safeVal });
						},
					}),
					h(PakkiSelect<PakkiPollDurationUnit>, {
						value: unit,
						items: unitItems,
						small: true,
						ariaLabel: pakkiI18n.ts._poll.duration,
						onChange: (next) => {
							setUnit(next);
							commitSnapshot({ unit: next });
						},
					}),
				),
			),
		),
	);
}
