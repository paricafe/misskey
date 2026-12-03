/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useState } from 'react';
import { usePakkiCopy, usePakkiSession } from '../../core/context.js';
import styles from './composer.module.scss';
import { ComposerForm } from './ComposerForm.js';
import type { entities } from 'misskey-js';

export function QuickComposer(props: {
	onSubmitted: (note: entities.Note) => void;
}) {
	const { state: sessionState } = usePakkiSession();
	const { t } = usePakkiCopy();
	const [expanded, setExpanded] = useState(false);

	if (!sessionState.account) return null;

	return (
		<section className={styles.composerCard} data-pakki-quick-composer="true">
			{!expanded ? (
				<div className={styles.composerRow}>
					{sessionState.account.avatarUrl ? (
						<img src={sessionState.account.avatarUrl} alt="" className={styles.composerAvatar} />
					) : null}
					<button
						type="button"
						className={styles.quickCollapsedBtn}
						data-pakki-quick-composer-trigger="true"
						onClick={() => setExpanded(true)}
					>
						{t('composerPlaceholder')}
					</button>
				</div>
			) : (
				<ComposerForm
					mode="inline"
					onSubmitted={(note) => {
						setExpanded(false);
						props.onSubmitted(note);
					}}
					onCancel={() => setExpanded(false)}
				/>
			)}
		</section>
	);
}
