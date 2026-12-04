/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo } from 'react';
import { i18n } from '@/core/i18n.js';
import { navigateTo } from '@/core/router.js';
import { useSession } from '@/core/session.js';
import { isThemePreviewMode, setPreviewTheme } from '@/core/theme.js';
import styles from '@/shell/pakki-banners.module.scss';

export const PakkiBanners = memo(() => {
	const session = useSession();
	const account = session.account;
	const unreadBanners = account?.unreadAnnouncements?.filter((a) => a.display === 'banner') ?? [];
	const previewing = isThemePreviewMode();

	if (!account && !previewing) {
		return null;
	}

	return (
		<>
			{previewing && (
				<div className={styles.themeBanner}>
					<span>{i18n.ts.previewingTheme}</span>
					<button
						type="button"
						className={styles.themeClearBtn}
						onClick={() => setPreviewTheme(null)}
					>
						{i18n.ts.previewingThemeRestore}
					</button>
				</div>
			)}
			{account && (
				<div className={styles.root}>
					{unreadBanners.map((announcement) => (
						<a
							key={announcement.id}
							href={`/announcements/${announcement.id}`}
							className={styles.item}
							onClick={(ev) => {
								if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
								ev.preventDefault();
								navigateTo(`/announcements/${announcement.id}`);
							}}
						>
							<span className={styles.icon}>
								{announcement.icon === 'info' && <i className="ti ti-info-circle" />}
								{announcement.icon === 'warning' && (
									<i className="ti ti-alert-triangle" style={{ color: 'var(--MI_THEME-warn)' }} />
								)}
								{announcement.icon === 'error' && (
									<i className="ti ti-circle-x" style={{ color: 'var(--MI_THEME-error)' }} />
								)}
								{announcement.icon === 'success' && (
									<i className="ti ti-check" style={{ color: 'var(--MI_THEME-success)' }} />
								)}
							</span>
							<span className={styles.title}>{announcement.title}</span>
							<span className={styles.body}>{announcement.text}</span>
						</a>
					))}
				</div>
			)}
		</>
	);
});
