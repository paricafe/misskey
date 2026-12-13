/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { readChatDraft, writeChatDraft } from './pakki-chat-types.js';
import type { PakkiChatDraftEntry } from './pakki-chat-types.js';

type Draft = PakkiChatDraftEntry['data'] & { key: string };

export function useChatDraft(viewerId: string | null) {
	const [draft, setDraft] = useState<Draft>({ key: '', text: '', file: null });
	const latest = useRef(draft);
	const timer = useRef<number | null>(null);

	const flush = useCallback(() => {
		if (timer.current === null || !viewerId) return;
		window.clearTimeout(timer.current);
		timer.current = null;
		const { key, text, file } = latest.current;
		writeChatDraft(viewerId, key, text, file);
	}, [viewerId]);

	useEffect(() => {
		if (latest.current === draft || !draft.key || !viewerId) return;
		latest.current = draft;
		if (timer.current !== null) window.clearTimeout(timer.current);
		timer.current = window.setTimeout(flush, 300);
	}, [draft, flush, viewerId]);

	useEffect(() => {
		window.addEventListener('pagehide', flush);
		return () => {
			window.removeEventListener('pagehide', flush);
			flush();
		};
	}, [flush]);

	const restoreDraft = useCallback((key: string) => {
		if (!viewerId) return;
		flush();
		const stored = readChatDraft(viewerId, key);
		latest.current = { key, text: stored?.text ?? '', file: stored?.file ?? null };
		setDraft(latest.current);
	}, [flush, viewerId]);

	const clearSentDraft = useCallback((text: string, fileId?: string) => {
		if (!viewerId) return;
		if (timer.current !== null) window.clearTimeout(timer.current);
		timer.current = null;
		const current = latest.current;
		const next = {
			key: current.key,
			text: current.text === text ? '' : current.text,
			file: current.file?.id === fileId ? null : current.file,
		};
		latest.current = next;
		setDraft(next);
		writeChatDraft(viewerId, next.key, next.text, next.file);
	}, [viewerId]);

	const setText = useCallback((text: string | ((prev: string) => string)) => {
		setDraft(prev => ({ ...prev, text: typeof text === 'function' ? text(prev.text) : text }));
	}, []);
	const setFile = useCallback((file: Draft['file']) => setDraft(prev => ({ ...prev, file })), []);

	return { draftKey: draft.key, text: draft.text, file: draft.file, setText, setFile, restoreDraft, clearSentDraft };
}
