/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createRef } from 'react';
import { pakkiI18n } from '../core/runtime.js';
import { renderLazyPakkiOverlay } from '../overlays/lazy-overlay.js';
import { mountPakkiOverlay, pakkiAlert } from '../overlays/PakkiOverlayHost.js';
import { getAccount } from '../runtime/session.js';
import { computePostFormDraftKey, usesLocalPostDraft } from './composer-context.js';
import type { PakkiPostFormDialogProps } from './PakkiPostFormDialog.js';
import type { PakkiPostFormHandle } from './composer-context.js';

type OpenForm = { focus: () => void; close: () => void; closed: Promise<void> };
const openForms = new Map<string | symbol, OpenForm>();

export function pakkiPost(props: PakkiPostFormDialogProps = {}): Promise<void> {
	const key = usesLocalPostDraft(props) ? computePostFormDraftKey({
		userId: getAccount()?.id,
		channelId: props.channel?.id,
		replyId: props.reply?.id,
		renoteId: props.renote?.id,
	}) : Symbol();
	const existing = openForms.get(key);
	if (existing) {
		existing.focus();
		return existing.closed;
	}

	const formRef = createRef<PakkiPostFormHandle>();
	let resolve: () => void;
	const promise = new Promise<void>((done) => {
		resolve = done;
	});
	const close = () => {
		if (!openForms.delete(key)) return;
		handle.dispose();
		resolve();
	};
	const handle = mountPakkiOverlay(() => renderLazyPakkiOverlay(
		'post-form-dialog',
		() => import('./PakkiPostFormDialog.js').then((m) => m.PakkiPostFormDialog),
		{
			...props,
			formRef,
			onClosed: () => {
				close();
				props.onClosed?.();
			},
		},
		(err) => {
			close();
			props.onClosed?.();
			void pakkiAlert({
				type: 'error',
				text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
			});
		},
	));
	openForms.set(key, { focus: () => formRef.current?.focus(), close, closed: promise });
	return promise;
}

export function resetPakkiPostFormsForTest(): void {
	for (const form of openForms.values()) form.close();
}
