/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useState, useSyncExternalStore } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { showToast } from '@/core/overlay.js';
import { getAccount } from '@/core/session.js';
import { Avatar, UserNameText } from '@/note/Primitives.js';
import { Button, Modal, Textarea } from '@/ui/index.js';
import styles from '@/views/features/features.module.scss';
import cardStyles from '@/views/user-cards.module.scss';

type ReportTarget = {
	user: Misskey.entities.UserLite;
	initialComment?: string;
};

let activeReportTarget: ReportTarget | null = null;
const reportListeners = new Set<() => void>();
let reportHostCount = 0;
let singletonRoot: Root | null = null;

function emitReport(): void {
	for (const fn of reportListeners) fn();
}

function subscribeReport(fn: () => void): () => void {
	reportListeners.add(fn);
	return () => reportListeners.delete(fn);
}

function getReportSnapshot(): ReportTarget | null {
	return activeReportTarget;
}

export function closeReportAbuseModal(): void {
	activeReportTarget = null;
	emitReport();
}

export function openReportAbuseModal(target: ReportTarget): void {
	if (!getAccount()) {
		showToast(i18n.ts.signinRequired, 'info');
		return;
	}
	if (typeof window !== 'undefined' && reportHostCount === 0 && !singletonRoot) {
		const el = window.document.createElement('div');
		el.dataset.pakkiReportModalHost = 'true';
		window.document.body.appendChild(el);
		singletonRoot = createRoot(el);
		singletonRoot.render(<ReportAbuseModalHost />);
	}
	activeReportTarget = target;
	emitReport();
}

const ReportAbuseBody = memo(({
	target,
	onClose,
}: {
	target: ReportTarget;
	onClose: () => void;
}) => {
	const [comment, setComment] = useState(target.initialComment ?? '');
	const [submitting, setSubmitting] = useState(false);

	useEffect(() => {
		setComment(target.initialComment ?? '');
	}, [target]);

	const submit = async () => {
		if (!comment.trim() || submitting) return;
		setSubmitting(true);
		try {
			await pakkiApi('users/report-abuse', {
				userId: target.user.id,
				comment: comment.trim(),
			});
			showToast(tr(i18n.ts.abuseReported, i18n.ts.done));
			onClose();
		} catch (err) {
			showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		} finally {
			setSubmitting(false);
		}
	};

	return (
		<div className={styles.stack}>
			<div className={styles.row}>
				<Avatar user={target.user} className={cardStyles.userMiniAvatar} />
				<div>
					<div style={{ fontWeight: 700 }}><UserNameText user={target.user} /></div>
					<div style={{ fontSize: '0.82rem', color: 'var(--pakki-fg-muted)' }}>
						@{target.user.username}{target.user.host ? `@${target.user.host}` : ''}
					</div>
				</div>
			</div>
			<Textarea
				autoFocus
				value={comment}
				onChange={setComment}
				label={i18n.ts.reportAbuse}
				caption={tr(i18n.ts.fillAbuseReportDescription, 'Describe the abuse or paste relevant links.')}
				tall
			/>
			<div className={styles.rowBetween}>
				<Button onClick={onClose}>{i18n.ts.cancel}</Button>
				<Button
					variant="danger"
					icon="alert-triangle"
					loading={submitting}
					disabled={!comment.trim()}
					onClick={() => void submit()}
				>
					{i18n.ts.send}
				</Button>
			</div>
		</div>
	);
});

export const ReportAbuseModal = memo(() => {
	const target = useSyncExternalStore(subscribeReport, getReportSnapshot, getReportSnapshot);
	return (
		<Modal
			open={Boolean(target)}
			onClose={closeReportAbuseModal}
			title={i18n.ts.reportAbuse}
			icon="alert-triangle"
			width={460}
		>
			{target && <ReportAbuseBody target={target} onClose={closeReportAbuseModal} />}
		</Modal>
	);
});

export const ReportAbuseModalHost = memo(() => {
	useEffect(() => {
		reportHostCount += 1;
		return () => {
			reportHostCount = Math.max(0, reportHostCount - 1);
		};
	}, []);
	return <ReportAbuseModal />;
});
