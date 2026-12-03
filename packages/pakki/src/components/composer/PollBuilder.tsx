/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { usePakkiCopy } from '../../core/context.js';
import styles from './composer.module.scss';

export type PakkiPollDraft = {
	choices: string[];
	multiple: boolean;
	expiredAfter: number | null;
};

const EXPIRY_OPTIONS: readonly { label: string; ms: number | null }[] = [
	{ label: '1h', ms: 3600_000 },
	{ label: '24h', ms: 24 * 3600_000 },
	{ label: '3d', ms: 3 * 24 * 3600_000 },
	{ label: '7d', ms: 7 * 24 * 3600_000 },
];

export function PollBuilder(props: {
	value: PakkiPollDraft;
	onChange: (next: PakkiPollDraft) => void;
	onRemove: () => void;
}) {
	const { t, format } = usePakkiCopy();

	const updateChoice = (idx: number, text: string) => {
		const next = [...props.value.choices];
		next[idx] = text;
		props.onChange({ ...props.value, choices: next });
	};

	const removeChoice = (idx: number) => {
		if (props.value.choices.length <= 2) return;
		props.onChange({
			...props.value,
			choices: props.value.choices.filter((_, i) => i !== idx),
		});
	};

	return (
		<div className={styles.pollCard} data-pakki-poll-builder="true">
			{props.value.choices.map((choice, idx) => (
				<div key={idx} className={styles.pollChoiceRow}>
					<input
						type="text"
						className={styles.pollInput}
						placeholder={format('pollChoicePlaceholder', { index: idx + 1 })}
						value={choice}
						onChange={(ev) => updateChoice(idx, ev.target.value)}
					/>
					{props.value.choices.length > 2 ? (
						<button type="button" className={styles.miniPillBtn} onClick={() => removeChoice(idx)} aria-label={t('fileRemove')}>
							<i className="ti ti-x" aria-hidden="true" />
						</button>
					) : null}
				</div>
			))}

			<div className={styles.pollFooter}>
				<div className={styles.toolbarGroup}>
					{props.value.choices.length < 10 ? (
						<button
							type="button"
							className={styles.miniPillBtn}
							data-pakki-poll-add="true"
							onClick={() => props.onChange({ ...props.value, choices: [...props.value.choices, ''] })}
						>
							+ {t('pollAddChoice')}
						</button>
					) : null}
					<label style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
						<input
							type="checkbox"
							checked={props.value.multiple}
							onChange={(ev) => props.onChange({ ...props.value, multiple: ev.target.checked })}
						/>
						<span>{t('pollMultiple')}</span>
					</label>
				</div>

				<div className={styles.toolbarGroup}>
					<select
						className={styles.visSelect}
						aria-label={t('pollExpiry')}
						value={props.value.expiredAfter ?? 'none'}
						onChange={(ev) => {
							const raw = ev.target.value;
							props.onChange({
								...props.value,
								expiredAfter: raw === 'none' ? null : Number.parseInt(raw, 10),
							});
						}}
					>
						<option value="none">{t('pollNoExpiry')}</option>
						{EXPIRY_OPTIONS.map((opt) => (
							<option key={opt.label} value={String(opt.ms)}>{opt.label}</option>
						))}
					</select>
					<button type="button" className={styles.miniPillBtn} onClick={props.onRemove}>
						<i className="ti ti-trash" aria-hidden="true" />
					</button>
				</div>
			</div>
		</div>
	);
}
