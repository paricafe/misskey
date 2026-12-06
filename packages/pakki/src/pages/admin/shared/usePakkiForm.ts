/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useState } from 'react';
import { deepCloneJson, deepEqualJson } from './admin-format.js';

export type PakkiFormController<T extends Record<string, unknown>> = {
	values: T;
	saved: T;
	modifiedStates: Record<keyof T, boolean>;
	modifiedCount: number;
	hasModified: boolean;
	setField: <K extends keyof T>(key: K, value: T[K]) => void;
	setValues: (updater: T | ((prev: T) => T)) => void;
	resetSaved: (nextInitial: T) => void;
	save: () => Promise<boolean>;
	discard: () => void;
	saving: boolean;
};

export function usePakkiForm<T extends Record<string, unknown>>(
	initialState: T,
	onSave: (state: T, modifiedStates: Record<keyof T, boolean>) => Promise<void>,
): PakkiFormController<T> {
	const [saved, setSaved] = useState<T>(() => deepCloneJson(initialState));
	const [values, setValuesState] = useState<T>(() => deepCloneJson(initialState));
	const [saving, setSaving] = useState(false);

	const { modifiedStates, modifiedCount } = useMemo(() => {
		const states = {} as Record<keyof T, boolean>;
		let count = 0;
		const keys = new Set([
			...Object.keys(saved),
			...Object.keys(values),
		]) as Set<keyof T>;
		for (const key of keys) {
			const changed = !deepEqualJson(saved[key], values[key]);
			states[key] = changed;
			if (changed) count += 1;
		}
		return { modifiedStates: states, modifiedCount: count };
	}, [saved, values]);

	const setField = useCallback(<K extends keyof T>(key: K, value: T[K]) => {
		setValuesState((prev) => ({ ...prev, [key]: value }));
	}, []);

	const setValues = useCallback((updater: T | ((prev: T) => T)) => {
		setValuesState((prev) => (typeof updater === 'function' ? updater(prev) : updater));
	}, []);

	const resetSaved = useCallback((nextInitial: T) => {
		const cloned = deepCloneJson(nextInitial);
		setSaved(cloned);
		setValuesState(deepCloneJson(cloned));
	}, []);

	const discard = useCallback(() => {
		setValuesState(deepCloneJson(saved));
	}, [saved]);

	const save = useCallback(async () => {
		if (saving) return false;
		setSaving(true);
		try {
			await onSave(values, modifiedStates);
			setSaved(deepCloneJson(values));
			return true;
		} finally {
			setSaving(false);
		}
	}, [modifiedStates, onSave, saving, values]);

	return {
		values,
		saved,
		modifiedStates,
		modifiedCount,
		hasModified: modifiedCount > 0,
		setField,
		setValues,
		resetSaved,
		save,
		discard,
		saving,
	};
}
