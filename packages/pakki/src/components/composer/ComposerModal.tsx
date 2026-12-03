/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { usePakkiCopy } from '../../core/context.js';
import styles from './composer.module.scss';
import { ComposerForm } from './ComposerForm.js';
import type { PakkiComposerLaunchOptions } from '../../core/overlay.js';

export function ComposerModal(props: {
	options: PakkiComposerLaunchOptions;
	onClose: () => void;
}) {
	const { t } = usePakkiCopy();
	const title = props.options.editingNote ? t('composerEdit') : t('composeBtn');

	return (
		<div className={styles.composerModal} data-pakki-composer-modal="true" onClick={(ev) => ev.stopPropagation()}>
			<div className={styles.composerHeader}>
				<h2 className={styles.composerTitle}>{title}</h2>
				<button type="button" className={styles.toolBtn} aria-label={t('cancel')} onClick={props.onClose}>
					<i className="ti ti-x" aria-hidden="true" />
				</button>
			</div>

			<ComposerForm
				mode="modal"
				options={props.options}
				onSubmitted={props.onClose}
				onCancel={props.onClose}
			/>
		</div>
	);
}
