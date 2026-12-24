/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect } from 'react';
import { markBootPhase } from '@@/js/telemetry/index.js';
import { markPakkiBootSettled } from '../core/pakki-warmup.js';
import { h } from '../shell/h.js';
import { PakkiLoading } from '../ui/PakkiLoading.js';
import { PakkiNoteBody } from './PakkiNoteBody.js';
import { usePakkiNoteContext } from './note-context.js';
import type * as Misskey from 'misskey-js';

export type PakkiNoteProps = {
	note: Misskey.entities.Note;
	pinned?: boolean;
	mock?: boolean;
	withHardMute?: boolean;
	embeddedInThread?: boolean;
	threadContinue?: boolean;
	threadLineScale?: number;
	pluginsReady?: boolean;
	className?: string;
	onReaction?: (emoji: string) => void;
	onRemoveReaction?: (emoji: string) => void;
};

export function PakkiNote({
	pluginsReady,
	...props
}: PakkiNoteProps) {
	const noteCtx = usePakkiNoteContext();
	const ready = pluginsReady ?? noteCtx?.pluginsReady ?? true;
	useEffect(() => {
		if (ready && !props.mock) {
			markBootPhase('first_note');
			markPakkiBootSettled();
		}
	}, [props.mock, ready]);
	if (!ready) {
		return h(PakkiLoading);
	}
	return h(PakkiNoteBody, props);
}
