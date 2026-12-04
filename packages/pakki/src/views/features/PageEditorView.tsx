/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { confirmDialog, openDrivePicker, showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { navigateTo } from '@/core/router.js';
import { getAccount } from '@/core/session.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { NoteCard } from '@/note/NoteCard.js';
import { cx } from '@/shell/h.js';
import { Button, Icon, Input, Select, Spinner, Switch, Textarea } from '@/ui/index.js';
import styles from '@/views/features/features.module.scss';
import { PageWithHeader } from '@/views/PageWithHeader.js';

export type EditablePageBlock =
	| { id: string; type: 'text'; text: string }
	| { id: string; type: 'section'; title: string; children: EditablePageBlock[] }
	| { id: string; type: 'image'; fileId: string | null }
	| { id: string; type: 'note'; detailed: boolean; note: string | null }
	| { id: string; type: 'raw'; originalType: string; rawBlock: Record<string, unknown> };

function genBlockId(): string {
	return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeBlocks(raw: unknown): EditablePageBlock[] {
	if (!Array.isArray(raw)) return [];
	return raw.map((b): EditablePageBlock => {
		const item = (b != null && typeof b === 'object' ? b : {}) as Record<string, unknown>;
		const id = typeof item.id === 'string' ? item.id : genBlockId();
		if (item.type === 'text') return { id, type: 'text', text: typeof item.text === 'string' ? item.text : '' };
		if (item.type === 'section') return { id, type: 'section', title: typeof item.title === 'string' ? item.title : '', children: normalizeBlocks(item.children) };
		if (item.type === 'image') return { id, type: 'image', fileId: typeof item.fileId === 'string' ? item.fileId : null };
		if (item.type === 'note') return { id, type: 'note', detailed: Boolean(item.detailed), note: typeof item.note === 'string' ? item.note : null };
		return {
			id,
			type: 'raw',
			originalType: typeof item.type === 'string' && item.type ? item.type : 'unknown',
			rawBlock: { ...item },
		};
	});
}

function serializeBlock(block: EditablePageBlock): Record<string, unknown> {
	if (block.type === 'raw') return block.rawBlock;
	if (block.type === 'section') return { ...block, children: block.children.map(serializeBlock) };
	return block;
}

function moveItem<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
	const nextIdx = index + delta;
	if (nextIdx < 0 || nextIdx >= list.length) return [...list];
	const copy = [...list];
	const [item] = copy.splice(index, 1);
	copy.splice(nextIdx, 0, item);
	return copy;
}

const BlockEditorItem = memo(({
	block,
	index,
	total,
	fileMap,
	onRegisterFile,
	onChange,
	onMove,
	onRemove,
}: {
	block: EditablePageBlock;
	index: number;
	total: number;
	fileMap: ReadonlyMap<string, Misskey.entities.DriveFile>;
	onRegisterFile: (file: Misskey.entities.DriveFile) => void;
	onChange: (next: EditablePageBlock) => void;
	onMove: (delta: -1 | 1) => void;
	onRemove: () => void;
}) => {
	const [previewMfm, setPreviewMfm] = useState(false);
	const [previewNote, setPreviewNote] = useState<Misskey.entities.Note | null>(null);

	useEffect(() => {
		if (block.type === 'note' && block.note && block.note.trim().length > 4) {
			let cancelled = false;
			void pakkiApi<Misskey.entities.Note>('notes/show', { noteId: block.note.trim() })
				.then((res) => { if (!cancelled) setPreviewNote(res); })
				.catch(() => { if (!cancelled) setPreviewNote(null); });
			return () => { cancelled = true; };
		}
		setPreviewNote(null);
		return undefined;
	}, [block]);

	const pickImage = async () => {
		const picked = await openDrivePicker(false);
		const file = picked[0];
		if (!file || block.type !== 'image') return;
		const full = await pakkiApi<Misskey.entities.DriveFile>('drive/files/show', { fileId: file.id }).catch(() => null);
		if (full) onRegisterFile(full);
		onChange({ ...block, fileId: file.id });
	};

	const blockTitle = block.type === 'text'
		? 'Text (MFM)'
		: block.type === 'section'
			? 'Section'
			: block.type === 'image'
				? i18n.ts.image
				: block.type === 'note'
					? i18n.ts.note
					: block.originalType;

	return (
		<div className={styles.blockCard}>
			<div className={styles.rowBetween}>
				<span className={styles.badgePill}>{blockTitle}</span>
				<div className={styles.row} style={{ gap: '4px' }}>
					<Button size="sm" variant="ghost" icon="arrow-up" disabled={index === 0} onClick={() => onMove(-1)} />
					<Button size="sm" variant="ghost" icon="arrow-down" disabled={index >= total - 1} onClick={() => onMove(1)} />
					<Button size="sm" variant="danger" icon="trash" onClick={onRemove} />
				</div>
			</div>

			{block.type === 'text' && (
				<div className={styles.stackSm}>
					<Textarea
						value={block.text}
						onChange={(v) => onChange({ ...block, text: v })}
						placeholder={pk('输入 MFM 文本…', 'MFM...', 'MFMを入力…')}
					/>
					<div className={styles.row}>
						<Button size="sm" icon="eye" onClick={() => setPreviewMfm((v) => !v)}>
							{previewMfm ? i18n.ts.edit : i18n.ts.preview}
						</Button>
					</div>
					{previewMfm && <MfmRenderer text={block.text} isNote={false} />}
				</div>
			)}

			{block.type === 'image' && (
				<div className={styles.stackSm}>
					<div className={styles.row}>
						<Button size="sm" icon="photo-plus" onClick={() => void pickImage()}>
							{i18n.ts.selectFile}
						</Button>
						{block.fileId && (
							<span className={styles.badgePill}>{fileMap.get(block.fileId)?.name ?? block.fileId}</span>
						)}
					</div>
					{block.fileId && fileMap.get(block.fileId) && (
						<img
							src={fileMap.get(block.fileId)!.thumbnailUrl ?? fileMap.get(block.fileId)!.url}
							alt=""
							style={{ maxHeight: '220px', objectFit: 'contain', borderRadius: 'var(--pakki-radius-sm)' }}
						/>
					)}
				</div>
			)}

			{block.type === 'note' && (
				<div className={styles.stackSm}>
					<Input
						value={block.note ?? ''}
						onChange={(v) => onChange({ ...block, note: v || null })}
						label={pk('帖子 ID', 'Note ID', 'ノートID')}
						placeholder={pk('输入帖子 ID', 'Note ID', 'ノートID')}
					/>
					{previewNote && <NoteCard note={previewNote} />}
				</div>
			)}

			{block.type === 'raw' && (
				<div className={styles.row}>
					<span className={styles.badgePill}>{pk(`已保留不支持的区块「${block.originalType}」`, `Unsupported block "${block.originalType}" preserved`, `未対応ブロック「${block.originalType}」を保持`)}</span>
				</div>
			)}

			{block.type === 'section' && (
				<div className={styles.stackSm}>
					<Input
						value={block.title}
						onChange={(v) => onChange({ ...block, title: v })}
						label={tr(i18n.ts._pages?.enterSectionTitle, 'Section title')}
					/>
					<div className={styles.sectionNested}>
						{block.children.map((child, cIdx) => (
							<BlockEditorItem
								key={child.id}
								block={child}
								index={cIdx}
								total={block.children.length}
								fileMap={fileMap}
								onRegisterFile={onRegisterFile}
								onChange={(nextChild) => {
									const nextChildren = block.children.map((c, i) => (i === cIdx ? nextChild : c));
									onChange({ ...block, children: nextChildren });
								}}
								onMove={(d) => onChange({ ...block, children: moveItem(block.children, cIdx, d) })}
								onRemove={() => onChange({ ...block, children: block.children.filter((_, i) => i !== cIdx) })}
							/>
						))}
						<div className={styles.row}>
							<Button size="sm" icon="file-text" onClick={() => onChange({ ...block, children: [...block.children, { id: genBlockId(), type: 'text', text: '' }] })}>
								+ {i18n.ts.text}
							</Button>
							<Button size="sm" icon="photo" onClick={() => onChange({ ...block, children: [...block.children, { id: genBlockId(), type: 'image', fileId: null }] })}>
								+ {i18n.ts.image}
							</Button>
							<Button size="sm" icon="note" onClick={() => onChange({ ...block, children: [...block.children, { id: genBlockId(), type: 'note', detailed: true, note: null }] })}>
								+ {i18n.ts.note}
							</Button>
						</div>
					</div>
				</div>
			)}
		</div>
	);
});

export const PageEditorView = memo(({
	pageId,
	onSaved,
	onCancel,
}: {
	pageId?: string;
	onSaved?: (page: Misskey.entities.Page) => void;
	onCancel?: () => void;
}) => {
	const me = getAccount();
	const [loading, setLoading] = useState(Boolean(pageId));
	const [loadError, setLoadError] = useState(false);
	const [saving, setSaving] = useState(false);
	const [title, setTitle] = useState('New Page');
	const [name, setName] = useState(() => `page-${Date.now().toString(36)}`);
	const [summary, setSummary] = useState('');
	const [font, setFont] = useState<'sans-serif' | 'serif'>('sans-serif');
	const [alignCenter, setAlignCenter] = useState(false);
	const [hideTitleWhenPinned, setHideTitleWhenPinned] = useState(false);
	const [eyeCatchId, setEyeCatchId] = useState<string | null>(null);
	const [eyeCatchUrl, setEyeCatchUrl] = useState<string | null>(null);
	const [blocks, setBlocks] = useState<EditablePageBlock[]>(() => [{ id: genBlockId(), type: 'text', text: '' }]);
	const [variables, setVariables] = useState<unknown[]>([]);
	const [script, setScript] = useState('');
	const [fileMap, setFileMap] = useState<Map<string, Misskey.entities.DriveFile>>(() => new Map());

	const registerFile = useCallback((file: Misskey.entities.DriveFile) => {
		setFileMap((prev) => {
			const next = new Map(prev);
			next.set(file.id, file);
			return next;
		});
	}, []);

	useEffect(() => {
		if (!pageId) {
			setLoading(false);
			setLoadError(false);
			setVariables([]);
			setScript('');
			return;
		}
		let cancelled = false;
		setLoading(true);
		setLoadError(false);
		void pakkiApi<Misskey.entities.Page>('pages/show', { pageId })
			.then((res) => {
				if (cancelled) return;
				setTitle(res.title);
				setName(res.name);
				setSummary(res.summary ?? '');
				setFont(res.font ?? 'sans-serif');
				setAlignCenter(Boolean(res.alignCenter));
				setHideTitleWhenPinned(Boolean(res.hideTitleWhenPinned));
				setEyeCatchId(res.eyeCatchingImageId ?? null);
				setEyeCatchUrl(res.eyeCatchingImage?.url ?? null);
				setBlocks(normalizeBlocks(res.content));
				setVariables(Array.isArray(res.variables) ? res.variables : []);
				setScript(typeof res.script === 'string' ? res.script : '');
				const map = new Map<string, Misskey.entities.DriveFile>();
				for (const f of res.attachedFiles ?? []) map.set(f.id, f);
				if (res.eyeCatchingImage) map.set(res.eyeCatchingImage.id, res.eyeCatchingImage);
				setFileMap(map);
			})
			.catch((err) => {
				if (cancelled) return;
				setLoadError(true);
				showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
			})
			.finally(() => { if (!cancelled) setLoading(false); });
		return () => { cancelled = true; };
	}, [pageId]);

	const pickEyeCatch = async () => {
		const picked = await openDrivePicker(false);
		const file = picked[0];
		if (!file) return;
		setEyeCatchId(file.id);
		setEyeCatchUrl(file.url);
	};

	const saveBlocked = Boolean(pageId) && (loading || loadError);

	const save = async () => {
		if (!title.trim() || !name.trim() || saving || saveBlocked) return;
		setSaving(true);
		try {
			const payload = {
				title: title.trim(),
				name: name.trim(),
				summary: summary.trim() || null,
				content: blocks.map(serializeBlock),
				variables: variables as Array<Record<string, unknown>>,
				script,
				eyeCatchingImageId: eyeCatchId,
				font,
				alignCenter,
				hideTitleWhenPinned,
			};
			if (pageId) {
				await pakkiApi('pages/update', { pageId, ...payload });
				const updated = await pakkiApi<Misskey.entities.Page>('pages/show', { pageId });
				showToast(i18n.ts.saved);
				onSaved?.(updated);
			} else {
				const created = await pakkiApi<Misskey.entities.Page>('pages/create', payload);
				showToast(i18n.ts.saved);
				if (onSaved) onSaved(created);
				else if (me) navigateTo(`/@${me.username}/pages/${created.name}`);
			}
		} catch (err) {
			showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		} finally {
			setSaving(false);
		}
	};

	const del = async () => {
		if (!pageId) return;
		const ok = await confirmDialog(i18n.tsx.deleteAreYouSure({ x: title }));
		if (!ok) return;
		await pakkiApi('pages/delete', { pageId });
		showToast(i18n.ts.done);
		if (onCancel) onCancel();
		else navigateTo('/pages');
	};

	const addRootBlock = (type: 'text' | 'section' | 'image' | 'note') => {
		const block: EditablePageBlock = type === 'section'
			? { id: genBlockId(), type: 'section', title: '', children: [] }
			: type === 'image'
				? { id: genBlockId(), type: 'image', fileId: null }
				: type === 'note'
					? { id: genBlockId(), type: 'note', detailed: true, note: null }
					: { id: genBlockId(), type: 'text', text: '' };
		setBlocks((prev) => [...prev, block]);
	};

	return (
		<PageWithHeader
			title={pageId ? tr(i18n.ts._pages?.editPage, 'Edit page') : tr(i18n.ts._pages?.newPage, 'New page')}
			icon="news"
		>
			<div className="_spacer" style={{ '--MI_SPACER-w': '840px' } as CSSProperties}>
				{loading ? (
					<div className={styles.centerBox}><Spinner size="md" inline /></div>
				) : (
					<div className={styles.stack}>
						{loadError && (
							<div className={styles.card} style={{ color: 'var(--MI_THEME-error)' }}>
								{i18n.ts.somethingHappened}
							</div>
						)}
						<Input value={title} onChange={setTitle} label={tr(i18n.ts._pages?.title, i18n.ts.title)} />
						<Input value={name} onChange={setName} label={tr(i18n.ts._pages?.url, 'Slug')} />
						<Textarea value={summary} onChange={setSummary} label={tr(i18n.ts._pages?.summary, 'Summary')} />

						<div className={styles.row}>
							<Button size="sm" icon="photo" onClick={() => void pickEyeCatch()}>
								{tr(i18n.ts._pages?.eyeCatchingImageSet, 'Set cover image')}
							</Button>
							{eyeCatchId && (
								<Button size="sm" variant="ghost" icon="x" onClick={() => { setEyeCatchId(null); setEyeCatchUrl(null); }}>
									{tr(i18n.ts._pages?.eyeCatchingImageRemove, 'Remove')}
								</Button>
							)}
						</div>
						{eyeCatchUrl && (
							<img src={eyeCatchUrl} alt="" style={{ maxHeight: '200px', objectFit: 'cover', borderRadius: 'var(--pakki-radius-md)' }} />
						)}

						<Select
							value={font}
							onChange={(v) => setFont(v as 'sans-serif' | 'serif')}
							label={tr(i18n.ts._pages?.font, 'Font')}
							options={[
								{ value: 'sans-serif', label: tr(i18n.ts._pages?.fontSansSerif, 'Sans-serif') },
								{ value: 'serif', label: tr(i18n.ts._pages?.fontSerif, 'Serif') },
							]}
						/>

						<div className={cx(styles.card, styles.stackSm)}>
							<Switch
								checked={alignCenter}
								onChange={setAlignCenter}
								label={tr(i18n.ts._pages?.alignCenter, 'Align center')}
							/>
							<Switch
								checked={hideTitleWhenPinned}
								onChange={setHideTitleWhenPinned}
								label={tr(i18n.ts._pages?.hideTitleWhenPinned, 'Hide title when pinned')}
							/>
						</div>

						<div style={{ fontWeight: 700 }}>{tr(i18n.ts._pages?.contents, 'Blocks')}</div>
						<div className={styles.stackSm}>
							{blocks.map((block, idx) => (
								<BlockEditorItem
									key={block.id}
									block={block}
									index={idx}
									total={blocks.length}
									fileMap={fileMap}
									onRegisterFile={registerFile}
									onChange={(next) => setBlocks((prev) => prev.map((b, i) => (i === idx ? next : b)))}
									onMove={(d) => setBlocks((prev) => moveItem(prev, idx, d))}
									onRemove={() => setBlocks((prev) => prev.filter((_, i) => i !== idx))}
								/>
							))}
						</div>

						<div className={styles.row}>
							<Button size="sm" icon="file-text" onClick={() => addRootBlock('text')}>+ {i18n.ts.text}</Button>
							<Button size="sm" icon="folder" onClick={() => addRootBlock('section')}>+ {pk('分组', 'Section', 'セクション')}</Button>
							<Button size="sm" icon="photo" onClick={() => addRootBlock('image')}>+ {i18n.ts.image}</Button>
							<Button size="sm" icon="note" onClick={() => addRootBlock('note')}>+ {i18n.ts.note}</Button>
						</div>

						<div className={styles.rowBetween}>
							<div>
								{pageId && (
									<Button variant="danger" icon="trash" onClick={() => void del()}>
										{i18n.ts.delete}
									</Button>
								)}
							</div>
							<div className={styles.row}>
								{onCancel && <Button onClick={onCancel}>{i18n.ts.cancel}</Button>}
								<Button variant="primary" icon="check" loading={saving} disabled={!title.trim() || !name.trim() || saveBlocked} onClick={() => void save()}>
									{i18n.ts.save}
								</Button>
							</div>
						</div>
					</div>
				)}
			</div>
		</PageWithHeader>
	);
});
