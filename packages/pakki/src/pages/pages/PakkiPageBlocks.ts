/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState } from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../core/host-context.js';
import { pakkiI18n, renderPakkiTsxWithSlots } from '../../core/runtime.js';
import { PakkiMfm } from '../../mfm/PakkiMfm.js';
import { PakkiMediaList } from '../../note/PakkiMediaList.js';
import { PakkiNote } from '../../note/PakkiNote.js';
import { PakkiSystemIcon } from '../../overlays/PakkiSystemIcon.js';
import { cx, h } from '../../shell/h.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import styles from './pakki-pages.module.scss';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';

export type LegacyDynamicBlock = {
	id: string;
	type:
		| 'button'
		| 'if'
		| 'textarea'
		| 'post'
		| 'canvas'
		| 'numberInput'
		| 'textInput'
		| 'switch'
		| 'radioButton'
		| 'counter';
	[key: string]: unknown;
};

export type PakkiPageAnyBlock = Misskey.entities.PageBlock | LegacyDynamicBlock;

const DYNAMIC_BLOCK_TYPES = new Set<string>([
	'button',
	'if',
	'textarea',
	'post',
	'canvas',
	'numberInput',
	'textInput',
	'switch',
	'radioButton',
	'counter',
]);

export function isDynamicPageBlockType(type: string): type is LegacyDynamicBlock['type'] {
	return DYNAMIC_BLOCK_TYPES.has(type);
}

function PakkiPageNoteBlock({
	noteId,
	detailed,
}: {
	noteId: string | null;
	detailed: boolean;
}) {
	const [note, setNote] = useState<Misskey.entities.Note | null>(null);
	const [loading, setLoading] = useState(Boolean(noteId));

	useEffect(() => {
		if (!noteId) {
			setNote(null);
			setLoading(false);
			return;
		}
		let cancelled = false;
		setLoading(true);
		setNote(null);
		void pakkiApi<Misskey.entities.Note>('notes/show', { noteId })
			.then((res) => {
				if (!cancelled) {
					setNote(res);
					setLoading(false);
				}
			})
			.catch(() => {
				if (!cancelled) {
					setNote(null);
					setLoading(false);
				}
			});
		return () => {
			cancelled = true;
		};
	}, [noteId]);

	if (!noteId || (!loading && !note)) {
		return null;
	}
	if (loading || !note) {
		return h(PakkiLoading);
	}
	return h('div', {
		className: styles.noteBlock,
		'data-detailed': detailed ? 'true' : 'false',
	}, h(PakkiNote, { note }));
}

function PakkiPageDynamicBlock() {
	const bridge = useOptionalPakkiBridge();

	const handlePlayClick = (ev: ReactMouseEvent<HTMLAnchorElement>) => {
		if (!bridge || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
		ev.preventDefault();
		bridge.actions.navigate('/play');
	};

	return h('div', { className: styles.dynamicWarning },
		h('div', { className: styles.dynamicWarningTitle },
			h(PakkiSystemIcon, { type: 'warn', inline: true }),
			pakkiI18n.ts._pages.blocks.dynamic,
		),
		h('div', { className: styles.dynamicWarningBody },
			renderPakkiTsxWithSlots(
				pakkiI18n.tsx._pages.blocks.dynamicDescription({ play: '__PLAY__' }),
				{
					__PLAY__: h('a', {
						href: '/play',
						className: '_link',
						onClick: handlePlayClick,
					}, 'Misskey Play'),
				},
			),
		),
	);
}

export type PakkiPageBlocksProps = {
	blocks: readonly PakkiPageAnyBlock[];
	page: Misskey.entities.Page;
	depth?: number;
};

export function PakkiPageBlocks({ blocks, page, depth = 0 }: PakkiPageBlocksProps): ReactNode {
	return h('div', { className: styles.sectionChildren },
		blocks.map((block, index) => {
			const key = block.id || `block-${depth}-${index}`;
			if (block.type === 'text') {
				return h('div', { key },
					h(PakkiMfm, {
						text: block.text,
						author: page.user,
						nyaize: 'respect',
					}),
				);
			}
			if (block.type === 'section') {
				const headingTag = `h${Math.min(6, Math.max(2, depth + 2))}` as 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
				return h('section', { key },
					h(headingTag, { className: cx(styles.sectionHeading) }, block.title),
					h(PakkiPageBlocks, {
						blocks: block.children,
						page,
						depth: depth + 1,
					}),
				);
			}
			if (block.type === 'image') {
				const file = page.attachedFiles.find((item) => item.id === block.fileId);
				if (!file) return null;
				return h('div', { key, className: styles.imageBlock },
					h(PakkiMediaList, {
						mediaList: [file],
						user: page.user,
						raw: true,
					}),
				);
			}
			if (block.type === 'note') {
				return h(PakkiPageNoteBlock, {
					key,
					noteId: block.note,
					detailed: block.detailed,
				});
			}
			if (isDynamicPageBlockType(block.type)) {
				return h(PakkiPageDynamicBlock, { key });
			}
			return null;
		}),
	);
}
