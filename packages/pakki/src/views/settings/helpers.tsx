/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, type ReactNode } from 'react';
import { i18n } from '@/core/i18n.js';
import { copyToClipboard, pk } from '@/core/pakki-copy.js';
import { showToast } from '@/core/overlay.js';
import { isPakkiLockedPrefKey } from '@/core/pakki-locks.js';
import { cx } from '@/shell/h.js';
import { Icon, Spinner } from '@/ui/index.js';
import styles from '@/views/settings/settings.module.scss';

export function formatBytes(raw: number): string {
	if (!Number.isFinite(raw) || raw <= 0) return '0 B';
	const units = ['B', 'KB', 'MB', 'GB', 'TB'];
	const idx = Math.min(units.length - 1, Math.floor(Math.log(raw) / Math.log(1024)));
	const value = raw / Math.pow(1024, idx);
	return `${value.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function normalizeApiError(err: unknown): string {
	if (err instanceof Error && err.message) return err.message;
	if (typeof err === 'string' && err) return err;
	return i18n.ts.somethingHappened;
}

export function copyTextWithToast(text: string, message?: string): void {
	copyToClipboard(text);
	showToast(message ?? i18n.ts.copiedToClipboard, 'success');
}

export function downloadTextFile(filename: string, content: string, mime = 'application/json'): void {
	const blob = new Blob([content], { type: mime });
	const url = window.URL.createObjectURL(blob);
	const link = window.document.createElement('a');
	link.href = url;
	link.download = filename;
	link.click();
	window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
}

export const InfoBanner = memo(({
	tone = 'default',
	icon,
	actions,
	children,
}: {
	tone?: 'default' | 'warn' | 'error' | 'success';
	icon?: string;
	actions?: ReactNode;
	children: ReactNode;
}) => {
	const toneClass = tone === 'warn'
		? styles.bannerWarn
		: tone === 'error'
			? styles.bannerError
			: tone === 'success'
				? styles.bannerSuccess
				: undefined;
	const resolvedIcon = icon ?? (
		tone === 'warn'
			? 'alert-triangle'
			: tone === 'error'
				? 'exclamation-circle'
				: tone === 'success'
					? 'circle-check'
					: 'info-circle'
	);

	return (
		<div className={cx(styles.banner, toneClass)}>
			<Icon name={resolvedIcon} size={17} className={styles.bannerIcon} />
			<div className={styles.bannerBody}>
				<div>{children}</div>
				{actions && <div className={styles.bannerActions}>{actions}</div>}
			</div>
		</div>
	);
});

export const StatusBadge = memo(({
	tone = 'neutral',
	icon,
	children,
}: {
	tone?: 'neutral' | 'success' | 'warn' | 'error';
	icon?: string;
	children: ReactNode;
}) => {
	const toneClass = tone === 'success'
		? styles.badgeSuccess
		: tone === 'warn'
			? styles.badgeWarn
			: tone === 'error'
				? styles.badgeError
				: undefined;
	return (
		<span className={cx(styles.badge, toneClass)}>
			{icon && <Icon name={icon} size={13} />}
			<span>{children}</span>
		</span>
	);
});

export const KeyValueRow = memo(({
	label,
	value,
	monospace = false,
}: {
	label: ReactNode;
	value: ReactNode;
	monospace?: boolean;
}) => (
	<div className={styles.kvRow}>
		<span className={styles.kvKey}>{label}</span>
		<span className={cx(styles.kvVal, monospace && '_monospace')}>{value}</span>
	</div>
));

export const CenterLoading = memo(() => (
	<div className={styles.centerLoading}>
		<Spinner size="md" />
	</div>
));

export function prefLockCaption(prefKey: string, fallbackCaption?: string): string | undefined {
	if (isPakkiLockedPrefKey(prefKey)) {
		const managed = pk('由 Pakki 托管', 'Pakki managed', 'Pakki 管理');
		return fallbackCaption ? `${fallbackCaption} (${managed})` : managed;
	}
	return fallbackCaption;
}
