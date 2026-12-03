/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo, useState } from 'react';
import { usePakkiCopy } from '../../core/context.js';
import shellStyles from '../../styles/pakki-shell.module.scss';
import { DriveView } from './DriveView.js';
import type { entities } from 'misskey-js';

export function DrivePickerModal(props: {
	multiple?: boolean;
	initialSelected?: entities.DriveFile[];
	onConfirm: (files: entities.DriveFile[]) => void;
	onClose: () => void;
}) {
	const { t, format } = usePakkiCopy();
	const [selected, setSelected] = useState<entities.DriveFile[]>(() => props.initialSelected ?? []);
	const selectedIds = useMemo(() => new Set(selected.map((f) => f.id)), [selected]);

	const handleToggle = (file: entities.DriveFile) => {
		setSelected((prev) => {
			if (prev.some((item) => item.id === file.id)) {
				return prev.filter((item) => item.id !== file.id);
			}
			if (!props.multiple) {
				return [file];
			}
			return [...prev, file];
		});
	};

	return (
		<div data-pakki-drive-picker="true" style={{ width: 'min(92vw, 680px)' }}>
			<div className={shellStyles.dialogHeader}>
				<strong>{t('drivePickerTitle')}</strong>
				<button type="button" className={shellStyles.topBarIconBtn} aria-label={t('close')} onClick={props.onClose}>
					<i className="ti ti-x" aria-hidden="true" />
				</button>
			</div>

			<div className={shellStyles.dialogBody} style={{ maxHeight: '62dvh', overflowY: 'auto' }}>
				<DriveView
					picker={{
						selectedIds,
						onToggleSelect: handleToggle,
					}}
				/>
			</div>

			<div className={shellStyles.dialogFooter}>
				<button type="button" className={shellStyles.dialogBtn} onClick={props.onClose}>
					{t('cancel')}
				</button>
				<button
					type="button"
					className={shellStyles.dialogBtnPrimary}
					data-pakki-drive-picker-confirm="true"
					disabled={selected.length === 0}
					onClick={() => props.onConfirm(selected)}
				>
					{format('drivePickerConfirm', { count: selected.length })}
				</button>
			</div>
		</div>
	);
}
