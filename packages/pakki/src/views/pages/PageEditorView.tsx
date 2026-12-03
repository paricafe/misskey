/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState } from 'react';
import { uploadDriveFile } from '../../components/composer/composer-upload.js';
import { usePakkiCopy, usePakkiOverlay, usePakkiRouter, usePakkiSession } from '../../core/context.js';
import viewStyles from '../views.module.scss';
import { PageBlockRenderer } from './PageBlockRenderer.js';
import styles from './pages.module.scss';
import type { entities } from 'misskey-js';
import type { ChangeEvent } from 'react';

type EditablePageBlock =
	| { id: string; type: 'text'; text: string }
	| { id: string; type: 'section'; title: string; children: EditablePageBlock[] }
	| { id: string; type: 'image'; fileId: string | null }
	| { id: string; type: 'note'; note: string | null; detailed: boolean };

function nextBlockId(): string {
	return `blk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function slugifyTitle(title: string): string {
	const cleaned = title.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
	return cleaned || `page-${Date.now().toString(36)}`;
}

function extractNoteId(input: string): string {
	const trimmed = input.trim();
	const urlMatch = /\/notes\/([^/?#]+)/.exec(trimmed);
	return urlMatch ? urlMatch[1] : trimmed;
}

function sanitizeIncomingBlocks(raw: readonly unknown[]): EditablePageBlock[] {
	const out: EditablePageBlock[] = [];
	for (const entry of raw) {
		if (!entry || typeof entry !== 'object') continue;
		const item = entry as Record<string, unknown>;
		const id = typeof item.id === 'string' && item.id ? item.id : nextBlockId();
		if (item.type === 'text') {
			out.push({ id, type: 'text', text: typeof item.text === 'string' ? item.text : '' });
		} else if (item.type === 'section') {
			const children = Array.isArray(item.children) ? sanitizeIncomingBlocks(item.children) : [];
			out.push({ id, type: 'section', title: typeof item.title === 'string' ? item.title : '', children });
		} else if (item.type === 'image') {
			out.push({ id, type: 'image', fileId: typeof item.fileId === 'string' ? item.fileId : null });
		} else if (item.type === 'note') {
			out.push({
				id,
				type: 'note',
				note: typeof item.note === 'string' ? item.note : null,
				detailed: Boolean(item.detailed),
			});
		}
	}
	return out;
}

function BlockListEditor(props: {
	blocks: EditablePageBlock[];
	onChange: (next: EditablePageBlock[]) => void;
	onUploadFile: (file: File) => Promise<entities.DriveFile | null>;
	fileMap: Map<string, entities.DriveFile>;
	nested?: boolean;
}) {
	const { t } = usePakkiCopy();
	const { blocks, onChange } = props;

	const moveAt = (index: number, delta: -1 | 1) => {
		const target = index + delta;
		if (target < 0 || target >= blocks.length) return;
		const next = [...blocks];
		const [item] = next.splice(index, 1);
		next.splice(target, 0, item);
		onChange(next);
	};

	const removeAt = (index: number) => {
		onChange(blocks.filter((_, idx) => idx !== index));
	};

	const updateAt = (index: number, patch: EditablePageBlock) => {
		onChange(blocks.map((item, idx) => (idx === index ? patch : item)));
	};

	const appendBlock = (type: EditablePageBlock['type']) => {
		const id = nextBlockId();
		if (type === 'text') onChange([...blocks, { id, type: 'text', text: '' }]);
		else if (type === 'section') onChange([...blocks, { id, type: 'section', title: '', children: [] }]);
		else if (type === 'image') onChange([...blocks, { id, type: 'image', fileId: null }]);
		else onChange([...blocks, { id, type: 'note', note: null, detailed: false }]);
	};

	return (
		<div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
			{blocks.map((block, index) => {
				const attachedImage = block.type === 'image' && block.fileId ? props.fileMap.get(block.fileId) : undefined;
				return (
					<div key={block.id} className={styles.editorBlockCard} data-pakki-editor-block={block.type}>
						<div className={styles.editorBlockHeader}>
							<span className={viewStyles.subtleBadge}>{block.type}</span>
							<div className={styles.editorBlockControls}>
								<button type="button" className={styles.miniBtn} disabled={index === 0} onClick={() => moveAt(index, -1)}>
									{t('pageBlockMoveUp')}
								</button>
								<button type="button" className={styles.miniBtn} disabled={index === blocks.length - 1} onClick={() => moveAt(index, 1)}>
									{t('pageBlockMoveDown')}
								</button>
								<button type="button" className={styles.miniBtn} onClick={() => removeAt(index)}>
									{t('pageBlockRemove')}
								</button>
							</div>
						</div>

						{block.type === 'text' ? (
							<textarea
								className={styles.editorTextarea}
								placeholder={t('pageTextPlaceholder')}
								value={block.text}
								onChange={(ev) => updateAt(index, { ...block, text: ev.target.value })}
							/>
						) : null}

						{block.type === 'section' ? (
							<>
								<input
									type="text"
									className={styles.editorInput}
									placeholder={t('pageSectionTitleLabel')}
									value={block.title}
									onChange={(ev) => updateAt(index, { ...block, title: ev.target.value })}
								/>
								<BlockListEditor
									blocks={block.children}
									onChange={(children) => updateAt(index, { ...block, children })}
									onUploadFile={props.onUploadFile}
									fileMap={props.fileMap}
									nested
								/>
							</>
						) : null}

						{block.type === 'image' ? (
							<div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
								{attachedImage ? (
									<img
										src={attachedImage.thumbnailUrl ?? attachedImage.url}
										alt={attachedImage.comment ?? attachedImage.name}
										style={{ maxHeight: '140px', width: 'fit-content', borderRadius: '8px' }}
									/>
								) : null}
								<div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
									<label className={styles.miniBtn} style={{ cursor: 'pointer' }}>
										{t('pageUploadImageBtn')}
										<input
											type="file"
											accept="image/*"
											style={{ display: 'none' }}
											onChange={(ev: ChangeEvent<HTMLInputElement>) => {
												const file = ev.target.files?.[0];
												if (!file) return;
												void props.onUploadFile(file).then((created) => {
													if (created) updateAt(index, { ...block, fileId: created.id });
												});
											}}
										/>
									</label>
									<input
										type="text"
										className={styles.editorInput}
										style={{ flex: 1, minWidth: '140px' }}
										placeholder="Drive File ID"
										value={block.fileId ?? ''}
										onChange={(ev) => updateAt(index, { ...block, fileId: ev.target.value.trim() || null })}
									/>
								</div>
							</div>
						) : null}

						{block.type === 'note' ? (
							<div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
								<input
									type="text"
									className={styles.editorInput}
									style={{ flex: 1, minWidth: '180px' }}
									placeholder={t('pageNoteIdPlaceholder')}
									value={block.note ?? ''}
									onChange={(ev) => updateAt(index, { ...block, note: extractNoteId(ev.target.value) || null })}
								/>
								<label className={styles.editorCheckbox}>
									<input
										type="checkbox"
										checked={block.detailed}
										onChange={(ev) => updateAt(index, { ...block, detailed: ev.target.checked })}
									/>
									<span>{t('pageNoteDetailedLabel')}</span>
								</label>
							</div>
						) : null}
					</div>
				);
			})}

			<div className={styles.editorAddBar}>
				<button type="button" className={styles.miniBtn} data-pakki-page-add-block="text" onClick={() => appendBlock('text')}>
					{t('pageAddTextBlock')}
				</button>
				{!props.nested ? (
					<button type="button" className={styles.miniBtn} data-pakki-page-add-block="section" onClick={() => appendBlock('section')}>
						{t('pageAddSectionBlock')}
					</button>
				) : null}
				<button type="button" className={styles.miniBtn} data-pakki-page-add-block="image" onClick={() => appendBlock('image')}>
					{t('pageAddImageBlock')}
				</button>
				<button type="button" className={styles.miniBtn} data-pakki-page-add-block="note" onClick={() => appendBlock('note')}>
					{t('pageAddNoteBlock')}
				</button>
			</div>
		</div>
	);
}

export function PageEditorView(props: { pageId?: string }) {
	const { store: session, state: sessionState } = usePakkiSession();
	const { store: router } = usePakkiRouter();
	const { store: overlay } = usePakkiOverlay();
	const { t } = usePakkiCopy();

	const [loading, setLoading] = useState(Boolean(props.pageId));
	const [saving, setSaving] = useState(false);
	const [previewMode, setPreviewMode] = useState(false);
	const [title, setTitle] = useState('');
	const [slug, setSlug] = useState('');
	const [slugEdited, setSlugEdited] = useState(false);
	const [summary, setSummary] = useState('');
	const [font, setFont] = useState<'sans-serif' | 'serif'>('sans-serif');
	const [alignCenter, setAlignCenter] = useState(false);
	const [hideTitleWhenPinned, setHideTitleWhenPinned] = useState(false);
	const [eyeCatchingImage, setEyeCatchingImage] = useState<entities.DriveFile | null>(null);
	const [attachedFiles, setAttachedFiles] = useState<entities.DriveFile[]>([]);
	const [blocks, setBlocks] = useState<EditablePageBlock[]>([{ id: nextBlockId(), type: 'text', text: '' }]);

	useEffect(() => {
		if (!props.pageId) {
			setLoading(false);
			return;
		}
		let canceled = false;
		setLoading(true);
		void session.getClient().request('pages/show', { pageId: props.pageId })
			.then((res) => {
				if (canceled) return;
				setTitle(res.title);
				setSlug(res.name);
				setSlugEdited(true);
				setSummary(res.summary ?? '');
				setFont(res.font === 'serif' ? 'serif' : 'sans-serif');
				setAlignCenter(Boolean(res.alignCenter));
				setHideTitleWhenPinned(Boolean(res.hideTitleWhenPinned));
				setEyeCatchingImage(res.eyeCatchingImage);
				setAttachedFiles(res.attachedFiles);
				setBlocks(res.content.length > 0 ? sanitizeIncomingBlocks(res.content) : [{ id: nextBlockId(), type: 'text', text: '' }]);
			})
			.catch((err) => {
				if (!canceled) {
					overlay.toast(err instanceof Error ? err.message : t('pageNotFound'), 'error');
				}
			})
			.finally(() => {
				if (!canceled) setLoading(false);
			});
		return () => {
			canceled = true;
		};
	}, [overlay, props.pageId, session, t]);

	const handleUploadFile = async (file: File): Promise<entities.DriveFile | null> => {
		try {
			const uploaded = await uploadDriveFile({ client: session.getClient(), file });
			setAttachedFiles((prev) => (prev.some((f) => f.id === uploaded.id) ? prev : [...prev, uploaded]));
			return uploaded;
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Upload failed', 'error');
			return null;
		}
	};

	const handleSave = async () => {
		const me = sessionState.account;
		if (!me) {
			overlay.openSignInDialog();
			return;
		}
		const cleanTitle = title.trim();
		if (!cleanTitle || saving) return;
		const finalSlug = (slug.trim() || slugifyTitle(cleanTitle));
		setSaving(true);

		const client = session.getClient();
		const payload = {
			title: cleanTitle,
			name: finalSlug,
			summary: summary.trim() || null,
			content: blocks as unknown as { [key: string]: unknown }[],
			variables: [] as { [key: string]: unknown }[],
			script: '',
			eyeCatchingImageId: eyeCatchingImage?.id ?? null,
			font,
			alignCenter,
			hideTitleWhenPinned,
		};

		try {
			if (props.pageId) {
				await client.request('pages/update', {
					pageId: props.pageId,
					...payload,
				});
				overlay.toast(t('pageSavedToast'), 'success');
				router.navigate(`/@${me.username}/pages/${encodeURIComponent(finalSlug)}`, 'replace');
			} else {
				const created = await client.request('pages/create', payload);
				overlay.toast(t('pageSavedToast'), 'success');
				const acct = created.user.host ? `${created.user.username}@${created.user.host}` : created.user.username;
				router.navigate(`/@${acct}/pages/${encodeURIComponent(created.name)}`, 'replace');
			}
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Save failed', 'error');
		} finally {
			setSaving(false);
		}
	};

	if (loading) {
		return <div className={viewStyles.emptyMsg}>{t('loading')}</div>;
	}

	const fileMap = new Map<string, entities.DriveFile>();
	for (const f of attachedFiles) fileMap.set(f.id, f);
	if (eyeCatchingImage) fileMap.set(eyeCatchingImage.id, eyeCatchingImage);

	return (
		<div className={styles.pagesRoot} data-pakki-view="page-editor">
			<div className={viewStyles.viewHeaderBar}>
				<strong>{props.pageId ? t('pageEditorEditTitle') : t('pageEditorNewTitle')}</strong>
				<div className={styles.pagesHeaderActions}>
					<button
						type="button"
						className={previewMode ? viewStyles.primaryActionBtn : viewStyles.secondaryActionBtn}
						onClick={() => setPreviewMode((v) => !v)}
					>
						{t('pagePreviewToggle')}
					</button>
					<button
						type="button"
						className={viewStyles.primaryActionBtn}
						data-pakki-page-save-btn="true"
						disabled={!title.trim() || saving}
						onClick={() => void handleSave()}
					>
						{t('pageSaveBtn')}
					</button>
				</div>
			</div>

			{previewMode ? (
				<article
					className={[
						styles.pageArticle,
						font === 'serif' ? styles.pageArticleSerif : '',
						alignCenter ? styles.pageArticleCenter : '',
					].filter(Boolean).join(' ')}
				>
					{eyeCatchingImage ? <img src={eyeCatchingImage.url} alt="" className={styles.pageHeroCover} /> : null}
					<h1 className={styles.pageDetailTitle}>{title || t('pageTitleLabel')}</h1>
					{summary ? <p className={styles.pageDetailSummary}>{summary}</p> : null}
					<PageBlockRenderer
						blocks={blocks}
						attachedFiles={attachedFiles}
						eyeCatchingImage={eyeCatchingImage}
						host={null}
					/>
				</article>
			) : (
				<div className={styles.editorShell}>
					<div className={styles.editorFieldGroup}>
						<label className={styles.editorLabel}>{t('pageTitleLabel')}</label>
						<input
							type="text"
							className={styles.editorInput}
							data-pakki-page-title-input="true"
							value={title}
							onChange={(ev) => {
								const next = ev.target.value;
								setTitle(next);
								if (!slugEdited) setSlug(slugifyTitle(next));
							}}
						/>
					</div>

					<div className={styles.editorFieldGroup}>
						<label className={styles.editorLabel}>{t('pageSlugLabel')}</label>
						<input
							type="text"
							className={styles.editorInput}
							data-pakki-page-slug-input="true"
							value={slug}
							onChange={(ev) => {
								setSlugEdited(true);
								setSlug(ev.target.value);
							}}
						/>
					</div>

					<div className={styles.editorFieldGroup}>
						<label className={styles.editorLabel}>{t('pageSummaryLabel')}</label>
						<input
							type="text"
							className={styles.editorInput}
							value={summary}
							onChange={(ev) => setSummary(ev.target.value)}
						/>
					</div>

					<div className={styles.editorFieldGroup}>
						<label className={styles.editorLabel}>{t('pageCoverImageLabel')}</label>
						<div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
							<label className={styles.miniBtn} style={{ cursor: 'pointer' }}>
								{t('pageUploadImageBtn')}
								<input
									type="file"
									accept="image/*"
									style={{ display: 'none' }}
									onChange={(ev: ChangeEvent<HTMLInputElement>) => {
										const file = ev.target.files?.[0];
										if (!file) return;
										void handleUploadFile(file).then((created) => {
											if (created) setEyeCatchingImage(created);
										});
									}}
								/>
							</label>
							{eyeCatchingImage ? (
								<button type="button" className={styles.miniBtn} onClick={() => setEyeCatchingImage(null)}>
									{t('pageClearImageBtn')}
								</button>
							) : null}
							{eyeCatchingImage ? (
								<span className={viewStyles.subtleBadge}>{eyeCatchingImage.name}</span>
							) : null}
						</div>
					</div>

					<div className={styles.editorToggleRow}>
						<label className={styles.editorCheckbox}>
							<span>{t('pageFontLabel')}</span>
							<select
								className={styles.editorSelect}
								style={{ width: 'auto' }}
								value={font}
								onChange={(ev) => setFont(ev.target.value === 'serif' ? 'serif' : 'sans-serif')}
							>
								<option value="sans-serif">{t('pageFontSans')}</option>
								<option value="serif">{t('pageFontSerif')}</option>
							</select>
						</label>

						<label className={styles.editorCheckbox}>
							<input type="checkbox" checked={alignCenter} onChange={(ev) => setAlignCenter(ev.target.checked)} />
							<span>{t('pageAlignCenterLabel')}</span>
						</label>

						<label className={styles.editorCheckbox}>
							<input
								type="checkbox"
								checked={hideTitleWhenPinned}
								onChange={(ev) => setHideTitleWhenPinned(ev.target.checked)}
							/>
							<span>{t('pageHidePinnedTitle')}</span>
						</label>
					</div>

					<div className={styles.editorFieldGroup}>
						<label className={styles.editorLabel}>{t('pageBlocksTitle')}</label>
						<BlockListEditor
							blocks={blocks}
							onChange={setBlocks}
							onUploadFile={handleUploadFile}
							fileMap={fileMap}
						/>
					</div>
				</div>
			)}
		</div>
	);
}
