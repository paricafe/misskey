/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useState } from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { pakkiStorage } from '../../core/storage.js';
import type * as Misskey from 'misskey-js';

let cachedInstanceMeta: Misskey.entities.MetaLite | null = null;
let inflightInstanceMeta: Promise<Misskey.entities.MetaLite> | null = null;

function readInitialInstanceMeta(): Misskey.entities.MetaLite | null {
	if (cachedInstanceMeta) {
		return cachedInstanceMeta;
	}
	const stored = pakkiStorage.getJson<Misskey.entities.MetaLite>('instance');
	if (stored && typeof stored === 'object') {
		return stored;
	}
	if (typeof window !== 'undefined' && typeof window.document !== 'undefined') {
		const el = window.document.getElementById('misskey_meta');
		if (el?.textContent) {
			try {
				return JSON.parse(el.textContent) as Misskey.entities.MetaLite;
			} catch {
			}
		}
	}
	return null;
}

export async function fetchPakkiInstanceMeta(force = false): Promise<Misskey.entities.MetaLite> {
	if (!force && cachedInstanceMeta) {
		return cachedInstanceMeta;
	}
	if (!force && inflightInstanceMeta) {
		return await inflightInstanceMeta;
	}
	const pending = pakkiApi<Misskey.entities.MetaLite>('meta', { detail: false }).then((res) => {
		cachedInstanceMeta = res;
		return res;
	}).finally(() => {
		if (inflightInstanceMeta === pending) {
			inflightInstanceMeta = null;
		}
	});
	inflightInstanceMeta = pending;
	return await pending;
}

export function resetPakkiInstanceMetaCache(): void {
	cachedInstanceMeta = null;
	inflightInstanceMeta = null;
}

export function usePakkiInstanceMeta(): {
	meta: Misskey.entities.MetaLite | null;
	loading: boolean;
	error: Error | null;
	reload: () => Promise<Misskey.entities.MetaLite | null>;
} {
	const [meta, setMeta] = useState<Misskey.entities.MetaLite | null>(() => readInitialInstanceMeta());
	const [loading, setLoading] = useState<boolean>(() => readInitialInstanceMeta() == null);
	const [error, setError] = useState<Error | null>(null);

	const load = useCallback(async (force: boolean): Promise<Misskey.entities.MetaLite | null> => {
		setLoading(true);
		setError(null);
		try {
			const res = await fetchPakkiInstanceMeta(force);
			setMeta(res);
			return res;
		} catch (err) {
			setError(err instanceof Error ? err : new Error(String(err)));
			return null;
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		let cancelled = false;
		void fetchPakkiInstanceMeta(false).then((res) => {
			if (!cancelled) {
				setMeta(res);
				setLoading(false);
				setError(null);
			}
		}).catch((err) => {
			if (!cancelled) {
				setError(err instanceof Error ? err : new Error(String(err)));
				setLoading(false);
			}
		});
		return () => {
			cancelled = true;
		};
	}, []);

	const reload = useCallback(() => load(true), [load]);

	return { meta, loading, error, reload };
}
