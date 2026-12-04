/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useState } from 'react';
import { i18n, tr } from '@/core/i18n.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { isPakkiLockedPrefKey } from '@/core/pakki-locks.js';
import { commitPref, usePref } from '@/core/preferences.js';
import { Button, CodeEditor, SectionCard, Switch } from '@/ui/index.js';
import { InfoBanner, downloadTextFile, prefLockCaption } from '@/views/settings/helpers.js';
import styles from '@/views/settings/settings.module.scss';

const CUSTOM_CSS_KEY = 'pakkiCustomCss';
const CUSTOM_CSS_STYLE_ID = 'pakki-custom-css';

function readSavedCustomCss(): string {
	if (typeof window === 'undefined') return '';
	try {
		return window.localStorage.getItem(CUSTOM_CSS_KEY) ?? '';
	} catch {
		return '';
	}
}

function syncCustomCssElement(css: string): void {
	if (typeof window === 'undefined') return;
	const existing = window.document.getElementById(CUSTOM_CSS_STYLE_ID);
	if (!css.trim()) {
		existing?.remove();
		return;
	}
	if (existing) {
		existing.textContent = css;
		return;
	}
	const styleEl = window.document.createElement('style');
	styleEl.id = CUSTOM_CSS_STYLE_ID;
	styleEl.textContent = css;
	window.document.head.appendChild(styleEl);
}

export function initPakkiCustomCss(): void {
	syncCustomCssElement(readSavedCustomCss());
}

export const CustomCssSection = memo(() => {
	const [css, setCss] = useState(readSavedCustomCss);

	const applyCustomCss = () => {
		try {
			window.localStorage.setItem(CUSTOM_CSS_KEY, css);
			syncCustomCssElement(css);
			showToast(tr(i18n.ts.saved, 'Custom CSS applied'), 'success');
		} catch (err) {
			showToast(err instanceof Error ? err.message : 'Failed to save Custom CSS', 'error');
		}
	};

	const resetCustomCss = async () => {
		const ok = await confirmDialog('Clear all custom CSS rules?', tr(i18n.ts.reset, 'Reset Custom CSS'));
		if (!ok) return;
		setCss('');
		try {
			window.localStorage.removeItem(CUSTOM_CSS_KEY);
		} catch {
		}
		syncCustomCssElement('');
		showToast('Custom CSS cleared', 'info');
	};

	return (
		<div className={styles.stack}>
			<InfoBanner tone="warn" icon="code">
				Custom CSS runs directly on the UI. Invalid or aggressive selectors can hide controls.
			</InfoBanner>

			<SectionCard
				title={tr(i18n.ts.customCss, 'Custom CSS')}
				icon="code"
				actions={(
					<Button
						size="sm"
						icon="download"
						disabled={!css.trim()}
						onClick={() => downloadTextFile('pakki-custom.css', css, 'text/css')}
					>
						{tr(i18n.ts.export, 'Export CSS')}
					</Button>
				)}
			>
				<div className={styles.stack}>
					<CodeEditor
						language="css"
						value={css}
						onChange={setCss}
						minHeight={260}
						placeholder=":root { --pakki-radius-lg: 14px; }"
					/>
					<div className={styles.row}>
						<Button variant="primary" icon="check" onClick={applyCustomCss}>
							{tr(i18n.ts.apply, 'Apply & Save')}
						</Button>
						<Button variant="danger" icon="trash" onClick={() => void resetCustomCss()}>
							{tr(i18n.ts.reset, 'Reset')}
						</Button>
					</div>
				</div>
			</SectionCard>
		</div>
	);
});

export const DataSaverSection = memo(() => {
	const dataSaver = usePref('dataSaver');
	const loadRawImages = usePref('loadRawImages');
	const disableAnimatedImages = usePref('disableShowingAnimatedImages');

	const updateField = (key: keyof typeof dataSaver, value: boolean) => {
		commitPref('dataSaver', {
			...dataSaver,
			[key]: value,
		});
	};

	const setAll = (enabled: boolean) => {
		commitPref('dataSaver', {
			media: enabled,
			avatar: enabled,
			urlPreviewThumbnail: enabled,
			disableUrlPreview: enabled,
			code: enabled,
		});
		showToast(enabled ? 'Data Saver enabled for all media' : 'Data Saver disabled', 'info');
	};

	return (
		<div className={styles.stack}>
			<InfoBanner icon="antenna-bars-3">
				Reduce mobile bandwidth and CPU usage by deferring heavy images, animated avatars, and link preview fetches.
			</InfoBanner>

			<SectionCard
				title={tr(i18n.ts.dataSaver, 'Data Saver Controls')}
				icon="antenna-bars-3"
				actions={(
					<div className={styles.row}>
						<Button size="sm" variant="tonal" onClick={() => setAll(true)}>
							Enable All
						</Button>
						<Button size="sm" onClick={() => setAll(false)}>
							Disable All
						</Button>
					</div>
				)}
			>
				<div className={styles.stackSm}>
					<Switch
						label="Compress / hold note media attachments"
						caption="Show click-to-load placeholders or lightweight thumbnails for note media."
						checked={Boolean(dataSaver.media)}
						onChange={(next) => updateField('media', next)}
					/>
					<Switch
						label="Avoid loading animated avatars"
						checked={Boolean(dataSaver.avatar)}
						onChange={(next) => updateField('avatar', next)}
					/>
					<Switch
						label="Hide URL preview thumbnails"
						checked={Boolean(dataSaver.urlPreviewThumbnail)}
						onChange={(next) => updateField('urlPreviewThumbnail', next)}
					/>
					<Switch
						label="Disable URL preview cards completely"
						checked={Boolean(dataSaver.disableUrlPreview)}
						onChange={(next) => updateField('disableUrlPreview', next)}
					/>
					<Switch
						label="Defer syntax-highlighted code blocks"
						checked={Boolean(dataSaver.code)}
						onChange={(next) => updateField('code', next)}
					/>
					<Switch
						label="Disable animated GIF / APNG / WebP playback"
						checked={disableAnimatedImages}
						onChange={(next) => commitPref('disableShowingAnimatedImages', next)}
					/>
					<Switch
						label={tr(i18n.ts.loadRawImages, 'Always load original uncompressed images')}
						caption={prefLockCaption('loadRawImages')}
						disabled={isPakkiLockedPrefKey('loadRawImages')}
						checked={loadRawImages}
						onChange={(next) => commitPref('loadRawImages', next)}
					/>
				</div>
			</SectionCard>
		</div>
	);
});
