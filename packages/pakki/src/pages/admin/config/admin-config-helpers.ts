/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Fragment, useCallback, useEffect, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { PakkiFormFooter } from '../shared/PakkiFormFooter.js';
import styles from './pakki-admin-config.module.scss';
import type { PakkiFormFooterForm } from '../shared/PakkiFormFooter.js';
import type * as Misskey from 'misskey-js';
import type { ReactNode } from 'react';

export function useRefreshInstanceMeta(): () => Promise<void> {
	const bridge = useOptionalPakkiBridge();
	return useCallback(async () => {
		await bridge?.actions.refreshInstanceMeta?.(true);
	}, [bridge]);
}

export function useAdminMeta(): {
	meta: Misskey.entities.AdminMetaResponse | null;
	loading: boolean;
	error: Error | null;
	reload: () => void;
} {
	const [meta, setMeta] = useState<Misskey.entities.AdminMetaResponse | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<Error | null>(null);
	const [reloadSeq, setReloadSeq] = useState(0);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		setError(null);
		void pakkiApi<Misskey.entities.AdminMetaResponse>('admin/meta', {})
			.then((res) => {
				if (cancelled) return;
				setMeta(res);
				setLoading(false);
			})
			.catch((err) => {
				if (cancelled) return;
				setError(err instanceof Error ? err : new Error(extractAdminApiErrorMessage(err)));
				setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [reloadSeq]);

	const reload = useCallback(() => {
		setReloadSeq((n) => n + 1);
	}, []);

	return { meta, loading, error, reload };
}

export function extractAdminApiErrorCode(err: unknown): string | undefined {
	if (err && typeof err === 'object') {
		const code = (err as { code?: unknown }).code;
		if (typeof code === 'string' && code.length > 0) return code;
	}
	return undefined;
}

export function extractAdminApiErrorMessage(err: unknown, fallback = pakkiI18n.ts.somethingHappened): string {
	if (err instanceof Error && err.message) return err.message;
	if (err && typeof err === 'object') {
		const message = (err as { message?: unknown }).message;
		if (typeof message === 'string' && message.length > 0) return message;
	}
	if (typeof err === 'string' && err.length > 0) return err;
	return fallback;
}

export function AdminModifiedBadge({ modified }: { modified?: boolean }): ReactNode {
	if (!modified) return null;
	return h('span', { className: styles.modifiedBadge }, pakkiI18n.ts.modified);
}

export function AdminBetaBadge(): ReactNode {
	return h('span', { className: styles.betaBadge }, pakkiI18n.ts.beta);
}

export function renderInlineStrongAndBreaks(raw: string): ReactNode {
	const tokenPattern = /(<strong>[\s\S]*?<\/strong>|<br\s*\/?>|\n)/gi;
	const parts = raw.split(tokenPattern);
	if (parts.length <= 1) return raw;
	return h(Fragment, null, parts.map((part, idx) => {
		if (!part) return null;
		if (part === '\n' || /^<br\s*\/?>$/i.test(part)) {
			return h('br', { key: `br-${idx}` });
		}
		const strongMatch = part.match(/^<strong>([\s\S]*?)<\/strong>$/i);
		if (strongMatch) {
			return h('strong', { key: `strong-${idx}` }, strongMatch[1] ?? '');
		}
		return part;
	}));
}

export function renderAdminLoadFallback({
	loading,
	error,
	onRetry,
}: {
	loading: boolean;
	error: Error | null;
	onRetry: () => void;
}): ReactNode {
	if (loading) {
		return h('div', { className: styles.stateBox }, h(PakkiLoading));
	}
	if (error) {
		return h('div', { className: styles.stateBox },
			h(PakkiResult, { type: 'error', text: error.message },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					onClick: onRetry,
				}, pakkiI18n.ts.retry),
			),
		);
	}
	return null;
}

export function AdminFormFooter({
	form,
	canSaving,
	fixed,
	className,
}: {
	form: PakkiFormFooterForm;
	canSaving?: boolean;
	fixed?: boolean;
	className?: string;
}): ReactNode {
	const safeForm: PakkiFormFooterForm = {
		hasModified: form.hasModified,
		modifiedCount: form.modifiedCount,
		saving: form.saving,
		discard: form.discard,
		save: async () => {
			try {
				return await form.save();
			} catch {
				// Error dialog is already presented by pakkiApiWithDialog; return false to avoid unhandled rejection.
				return false;
			}
		},
	};
	return h(PakkiFormFooter, { form: safeForm, canSaving, fixed, className });
}

export function normalizeNullableNumber(value: unknown): number | null {
	const parsed = typeof value === 'number' ? value : Number.parseFloat(String(value));
	return Number.isFinite(parsed) ? parsed : null;
}
