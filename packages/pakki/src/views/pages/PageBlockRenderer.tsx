/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo, useState } from 'react';
import { MfmRenderer } from '../../components/mfm/MfmRenderer.js';
import { NoteCard } from '../../components/note/NoteCard.js';
import { usePakkiCopy, usePakkiOverlay, usePakkiRouter, usePakkiSession } from '../../core/context.js';
import styles from './pages.module.scss';
import type { PakkiLightboxMediaItem } from '../../core/overlay.js';
import type { entities } from 'misskey-js';
import type { MouseEvent } from 'react';

export type PakkiRenderablePageBlock =
	| entities.PageBlock
	| {
		id?: string;
		type: string;
		[key: string]: unknown;
	};

export const LEGACY_DYNAMIC_BLOCK_TYPES = new Set([
	'if',
	'textareaInput',
	'textInput',
	'numberInput',
	'switch',
	'counter',
	'radioButton',
	'button',
	'post',
	'canvas',
]);

function collectFileIndex(
	attachedFiles?: readonly entities.DriveFile[],
	eyeCatchingImage?: entities.DriveFile | null,
): { fileMap: Map<string, entities.DriveFile>; imageFiles: entities.DriveFile[] } {
	const fileMap = new Map<string, entities.DriveFile>();
	const imageFiles: entities.DriveFile[] = [];
	const pushFile = (file: entities.DriveFile | null | undefined) => {
		if (!file || fileMap.has(file.id)) return;
		fileMap.set(file.id, file);
		if (file.type.startsWith('image/')) {
			imageFiles.push(file);
		}
	};
	if (eyeCatchingImage) pushFile(eyeCatchingImage);
	for (const file of attachedFiles ?? []) {
		pushFile(file);
	}
	return { fileMap, imageFiles };
}

function EmbeddedPageNote(props: { noteId: string }) {
	const { store: session } = usePakkiSession();
	const { t } = usePakkiCopy();
	const [note, setNote] = useState<entities.Note | null>(null);
	const [failed, setFailed] = useState(false);

	useEffect(() => {
		let canceled = false;
		setFailed(false);
		void session.getClient().request('notes/show', { noteId: props.noteId })
			.then((res) => {
				if (!canceled) setNote(res);
			})
			.catch(() => {
				if (!canceled) setFailed(true);
			});
		return () => {
			canceled = true;
		};
	}, [props.noteId, session]);

	if (failed) {
		return <div className={styles.legacyDynamicDesc}>{t('pageUnavailableNote')}</div>;
	}
	if (!note) {
		return <div className={styles.legacyDynamicDesc}>{t('loading')}</div>;
	}
	return (
		<div className={styles.pageEmbedNoteWrap} data-pakki-page-embedded-note={props.noteId}>
			<NoteCard note={note} />
		</div>
	);
}

function LegacyDynamicBlockNotice(props: { blockType: string }) {
	const { store: router } = usePakkiRouter();
	const { t } = usePakkiCopy();

	return (
		<div className={styles.legacyDynamicBox} data-pakki-page-legacy-block={props.blockType}>
			<div className={styles.legacyDynamicTitle}>
				<i className="ti ti-alert-triangle" aria-hidden="true" />
				<span>{t('pagesDynamicNoticeTitle')}</span>
			</div>
			<p className={styles.legacyDynamicDesc}>{t('pagesDynamicNoticeDesc')}</p>
			<button
				type="button"
				className={styles.miniBtn}
				onClick={() => router.navigate('/play', 'push')}
			>
				{t('pagesOpenPlayLink')}
			</button>
		</div>
	);
}

export function PageBlockRenderer(props: {
	blocks: readonly PakkiRenderablePageBlock[];
	attachedFiles?: readonly entities.DriveFile[];
	eyeCatchingImage?: entities.DriveFile | null;
	host?: string | null;
	sectionDepth?: number;
}) {
	const { store: overlay } = usePakkiOverlay();
	const depth = props.sectionDepth ?? 0;

	const { fileMap, imageFiles } = useMemo(
		() => collectFileIndex(props.attachedFiles, props.eyeCatchingImage),
		[props.attachedFiles, props.eyeCatchingImage],
	);

	const openImageLightbox = (file: entities.DriveFile, ev: MouseEvent<HTMLElement>) => {
		const rect = ev.currentTarget.getBoundingClientRect();
		const targetIndex = Math.max(0, imageFiles.findIndex((item) => item.id === file.id));
		const sourceFiles = imageFiles.length > 0 ? imageFiles : [file];
		const items: PakkiLightboxMediaItem[] = sourceFiles.map((item, idx) => ({
			id: item.id,
			src: item.url,
			type: item.type.startsWith('video/') ? 'video' : 'image',
			alt: item.comment ?? item.name,
			width: item.properties.width,
			height: item.properties.height,
			sensitive: item.isSensitive,
			blurhash: item.blurhash,
			sourceRect: idx === targetIndex
				? { top: rect.top, left: rect.left, width: rect.width, height: rect.height }
				: null,
		}));
		overlay.openLightbox(items, targetIndex);
	};

	return (
		<div className={styles.blockStream}>
			{props.blocks.map((block, idx) => {
				const key = typeof block.id === 'string' && block.id ? block.id : `blk-${idx}`;

				if (block.type === 'text') {
					const text = typeof block.text === 'string' ? block.text : '';
					return (
						<div key={key} className={styles.textBlock} data-pakki-page-block="text">
							<MfmRenderer
								text={text}
								author={props.host ? { host: props.host, isCat: false } : null}
								nyaize={false}
							/>
						</div>
					);
				}

				if (block.type === 'section') {
					const title = typeof block.title === 'string' ? block.title : '';
					const children = Array.isArray(block.children)
						? (block.children as PakkiRenderablePageBlock[])
						: [];
					const HeadingTag = depth === 0 ? 'h2' : 'h3';
					return (
						<section key={key} className={styles.sectionBlock} data-pakki-page-block="section">
							{title ? <HeadingTag className={styles.sectionHeading}>{title}</HeadingTag> : null}
							<PageBlockRenderer
								blocks={children}
								attachedFiles={props.attachedFiles}
								eyeCatchingImage={props.eyeCatchingImage}
								host={props.host}
								sectionDepth={depth + 1}
							/>
						</section>
					);
				}

				if (block.type === 'image') {
					const fileId = typeof block.fileId === 'string' ? block.fileId : null;
					const file = fileId ? fileMap.get(fileId) : undefined;
					if (!file) return null;
					return (
						<figure key={key} className={styles.pageImageFigure} data-pakki-page-block="image">
							<img
								src={file.thumbnailUrl ?? file.url}
								alt={file.comment ?? file.name}
								className={styles.pageImage}
								loading="lazy"
								onClick={(ev) => openImageLightbox(file, ev)}
							/>
						</figure>
					);
				}

				if (block.type === 'note') {
					const noteId = typeof block.note === 'string' ? block.note : null;
					if (!noteId) return null;
					return <EmbeddedPageNote key={key} noteId={noteId} />;
				}

				const blockType = typeof block.type === 'string' && block.type ? block.type : 'unknown';
				if (LEGACY_DYNAMIC_BLOCK_TYPES.has(blockType) || blockType !== 'unknown') {
					return <LegacyDynamicBlockNotice key={key} blockType={blockType} />;
				}
				return null;
			})}
		</div>
	);
}
