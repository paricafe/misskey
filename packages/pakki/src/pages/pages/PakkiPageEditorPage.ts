/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { url as instanceUrl } from '@@/js/config.js';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { pakkiAlert, pakkiConfirm, pakkiSelectDialog } from '../../overlays/PakkiOverlayHost.js';
import { h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiInput } from '../../ui/PakkiInput.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiSelect } from '../../ui/PakkiSelect.js';
import { PakkiSwitch } from '../../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../../ui/PakkiTextarea.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { isDynamicPageBlockType } from './PakkiPageBlocks.js';
import styles from './pakki-pages.module.scss';
import type { PakkiPageAnyBlock } from './PakkiPageBlocks.js';
import type { PakkiTab } from '../../ui/PakkiTabs.js';
import type * as Misskey from 'misskey-js';
import type { ReactNode } from 'react';

export type PakkiPageEditorTab = 'settings' | 'contents';

export type PakkiPageEditorPageProps = {
	initPageId?: string;
};

type AddableBlockType = 'text' | 'section' | 'image' | 'note';

function genBlockId(): string {
	return `blk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function createEmptyBlock(type: AddableBlockType): Misskey.entities.PageBlock {
	if (type === 'section') {
		return {
			id: genBlockId(),
			type: 'section',
			title: '',
			children: [],
		};
	}
	if (type === 'image') {
		return {
			id: genBlockId(),
			type: 'image',
			fileId: null,
		};
	}
	if (type === 'note') {
		return {
			id: genBlockId(),
			type: 'note',
			detailed: false,
			note: null,
		};
	}
	return {
		id: genBlockId(),
		type: 'text',
		text: '',
	};
}

function getBlockLabel(type: string): string {
	if (type === 'text') return pakkiI18n.ts._pages.blocks.text;
	if (type === 'section') return pakkiI18n.ts._pages.blocks.section;
	if (type === 'image') return pakkiI18n.ts._pages.blocks.image;
	if (type === 'note') return pakkiI18n.ts._pages.blocks.note;
	if (isDynamicPageBlockType(type)) return pakkiI18n.ts._pages.blocks.dynamic;
	return type;
}

function getBlockIcon(type: string): string {
	if (type === 'text') return 'ti ti-align-left';
	if (type === 'section') return 'ti ti-section';
	if (type === 'image') return 'ti ti-photo';
	if (type === 'note') return 'ti ti-note';
	return 'ti ti-alert-triangle';
}

function moveArrayItem<T>(items: readonly T[], index: number, delta: -1 | 1): T[] {
	const nextIndex = index + delta;
	if (nextIndex < 0 || nextIndex >= items.length) return items.slice();
	const copy = items.slice();
	const [moved] = copy.splice(index, 1);
	if (moved !== undefined) {
		copy.splice(nextIndex, 0, moved);
	}
	return copy;
}

function renderEditableBlocks({
	blocks,
	attachedFiles,
	onChange,
	onPickImageForBlock,
	onChooseBlockType,
}: {
	blocks: readonly PakkiPageAnyBlock[];
	attachedFiles: readonly Misskey.entities.DriveFile[];
	onChange: (next: PakkiPageAnyBlock[]) => void;
	onPickImageForBlock: (onPicked: (file: Misskey.entities.DriveFile) => void) => Promise<void>;
	onChooseBlockType: () => Promise<AddableBlockType | null>;
}): ReactNode[] {
	return blocks.map((block, idx) => {
		const updateBlockAt = (updated: PakkiPageAnyBlock) => {
			onChange(blocks.map((item, i) => (i === idx ? updated : item)));
		};

		const removeBlockAt = () => {
			onChange(blocks.filter((_, i) => i !== idx));
		};

		return h('div', { key: block.id || `edit-block-${idx}`, className: styles.blockCard },
			h('div', { className: styles.blockCardHeader },
				h('span', { className: styles.blockCardTitle },
					h('i', { className: getBlockIcon(block.type), 'aria-hidden': true }),
					getBlockLabel(block.type),
				),
				h('div', { className: styles.blockCardControls },
					h(PakkiButton, {
						small: true,
						iconOnly: true,
						disabled: idx === 0,
						ariaLabel: pakkiI18n.ts._pakki.moveUp,
						onClick: () => onChange(moveArrayItem(blocks, idx, -1)),
					}, h('i', { className: 'ti ti-arrow-up', 'aria-hidden': true })),
					h(PakkiButton, {
						small: true,
						iconOnly: true,
						disabled: idx === blocks.length - 1,
						ariaLabel: pakkiI18n.ts._pakki.moveDown,
						onClick: () => onChange(moveArrayItem(blocks, idx, 1)),
					}, h('i', { className: 'ti ti-arrow-down', 'aria-hidden': true })),
					h(PakkiButton, {
						small: true,
						iconOnly: true,
						danger: true,
						ariaLabel: pakkiI18n.ts.remove,
						onClick: removeBlockAt,
					}, h('i', { className: 'ti ti-trash', 'aria-hidden': true })),
				),
			),
			block.type === 'text' && h(PakkiTextarea, {
				value: block.text,
				onChange: (next) => updateBlockAt({ ...block, text: next }),
				label: pakkiI18n.ts._pages.blocks.text,
			}),
			block.type === 'note' && h('div', { className: styles.editorSection },
				h(PakkiInput, {
					value: block.note ?? '',
					onChange: (next) => updateBlockAt({ ...block, note: String(next).trim() || null }),
					label: pakkiI18n.ts._pages.blocks._note.id,
					caption: pakkiI18n.ts._pages.blocks._note.idDescription,
				}),
				h(PakkiSwitch, {
					checked: block.detailed,
					onChange: (next) => updateBlockAt({ ...block, detailed: next }),
				}, pakkiI18n.ts._pages.blocks._note.detailed),
			),
			block.type === 'image' && (() => {
				const matchedFile = attachedFiles.find((f) => f.id === block.fileId);
				const previewUrl = matchedFile?.thumbnailUrl ?? matchedFile?.url ?? null;
				return h('div', { className: styles.editorSection },
					previewUrl && h('img', {
						src: previewUrl,
						alt: matchedFile?.name ?? '',
						className: styles.eyecatchPreview,
					}),
					h('div', { className: styles.buttonsRow },
						h(PakkiButton, {
							onClick: () => {
								void onPickImageForBlock((file) => updateBlockAt({ ...block, fileId: file.id }));
							},
						}, pakkiI18n.ts._pages.eyeCatchingImageSet),
						block.fileId && h(PakkiButton, {
							danger: true,
							onClick: () => updateBlockAt({ ...block, fileId: null }),
						}, pakkiI18n.ts._pages.eyeCatchingImageRemove),
					),
				);
			})(),
			block.type === 'section' && h('div', { className: styles.editorSection },
				h(PakkiInput, {
					value: block.title,
					onChange: (next) => updateBlockAt({ ...block, title: String(next) }),
					label: pakkiI18n.ts._pages.enterSectionTitle,
				}),
				h('div', { className: styles.blockNestedList },
					renderEditableBlocks({
						blocks: block.children as readonly PakkiPageAnyBlock[],
						attachedFiles,
						onChange: (nextChildren) => updateBlockAt({
							...block,
							children: nextChildren as Misskey.entities.PageBlock[],
						}),
						onPickImageForBlock,
						onChooseBlockType,
					}),
					h(PakkiButton, {
						small: true,
						onClick: () => {
							void onChooseBlockType().then((picked) => {
								if (!picked) return;
								const added = createEmptyBlock(picked);
								updateBlockAt({
									...block,
									children: [...block.children, added],
								});
							});
						},
					}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts._pages.chooseBlock),
				),
			),
			isDynamicPageBlockType(block.type) && h('div', { className: styles.dynamicWarning },
				pakkiI18n.ts._pages.blocks.dynamic, ' (', block.type, ')',
			),
		);
	});
}

export function PakkiPageEditorPage({ initPageId }: PakkiPageEditorPageProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const [tab, setTab] = useState<PakkiPageEditorTab>('settings');
	const [loading, setLoading] = useState(Boolean(initPageId));
	const [error, setError] = useState<unknown>(null);
	const [loadedPage, setLoadedPage] = useState<Misskey.entities.Page | null>(null);
	const [saving, setSaving] = useState(false);

	const [title, setTitle] = useState('');
	const [summary, setSummary] = useState('');
	const [name, setName] = useState(() => `page-${Date.now().toString(36)}`);
	const [alignCenter, setAlignCenter] = useState(false);
	const [font, setFont] = useState<'sans-serif' | 'serif'>('sans-serif');
	const [hideTitleWhenPinned, setHideTitleWhenPinned] = useState(false);
	const [eyeCatchingImage, setEyeCatchingImage] = useState<Misskey.entities.DriveFile | null>(null);
	const [attachedFiles, setAttachedFiles] = useState<Misskey.entities.DriveFile[]>([]);
	const [content, setContent] = useState<PakkiPageAnyBlock[]>([createEmptyBlock('text')]);

	const loadPage = useCallback(async () => {
		if (!initPageId) {
			setLoadedPage(null);
			setLoading(false);
			return;
		}
		setLoading(true);
		setError(null);
		try {
			const res = await pakkiApi<Misskey.entities.Page>('pages/show', { pageId: initPageId });
			setLoadedPage(res);
			setTitle(res.title);
			setSummary(res.summary ?? '');
			setName(res.name);
			setAlignCenter(Boolean(res.alignCenter));
			setFont(res.font === 'serif' ? 'serif' : 'sans-serif');
			setHideTitleWhenPinned(Boolean(res.hideTitleWhenPinned));
			setEyeCatchingImage(res.eyeCatchingImage ?? null);
			setAttachedFiles(res.attachedFiles ?? []);
			setContent((res.content ?? []) as PakkiPageAnyBlock[]);
		} catch (err) {
			setError(err);
		} finally {
			setLoading(false);
		}
	}, [initPageId]);

	useEffect(() => {
		void loadPage();
	}, [loadPage]);

	const metadata = useMemo(() => ({
		title: loadedPage || initPageId ? pakkiI18n.ts._pages.editPage : pakkiI18n.ts._pages.newPage,
		icon: 'ti ti-pencil',
	}), [initPageId, loadedPage]);
	usePakkiPageMetadata(metadata);

	const tabs = useMemo<readonly PakkiTab<PakkiPageEditorTab>[]>(() => [{
		key: 'settings',
		title: pakkiI18n.ts._pages.pageSetting,
		icon: 'ti ti-settings',
	}, {
		key: 'contents',
		title: pakkiI18n.ts._pages.contents,
		icon: 'ti ti-file-text',
	}], []);

	const handlePickEyeCatch = async () => {
		if (!bridge) return;
		const picked = await bridge.actions.pickDriveFiles();
		const first = picked[0];
		if (!first) return;
		setEyeCatchingImage(first as unknown as Misskey.entities.DriveFile);
		setAttachedFiles((prev) => (
			prev.some((f) => f.id === first.id) ? prev : [...prev, first as unknown as Misskey.entities.DriveFile]
		));
	};

	const handlePickBlockImage = async (onPicked: (file: Misskey.entities.DriveFile) => void) => {
		if (!bridge) return;
		const picked = await bridge.actions.pickDriveFiles();
		const first = picked[0];
		if (!first) return;
		const file = first as unknown as Misskey.entities.DriveFile;
		setAttachedFiles((prev) => (prev.some((f) => f.id === file.id) ? prev : [...prev, file]));
		onPicked(file);
	};

	const chooseBlockType = async (): Promise<AddableBlockType | null> => {
		const { canceled, result } = await pakkiSelectDialog<AddableBlockType>({
			title: pakkiI18n.ts._pages.chooseBlock,
			default: 'text',
			items: [
				{ value: 'text', label: pakkiI18n.ts._pages.blocks.text },
				{ value: 'section', label: pakkiI18n.ts._pages.blocks.section },
				{ value: 'image', label: pakkiI18n.ts._pages.blocks.image },
				{ value: 'note', label: pakkiI18n.ts._pages.blocks.note },
			],
		});
		if (canceled || !result) return null;
		return result;
	};

	const handleAddTopBlock = async () => {
		const picked = await chooseBlockType();
		if (!picked) return;
		setContent((prev) => [...prev, createEmptyBlock(picked)]);
	};

	const buildPayload = () => ({
		title,
		summary: summary.trim() === '' ? null : summary,
		name,
		alignCenter,
		font,
		hideTitleWhenPinned,
		eyeCatchingImageId: eyeCatchingImage?.id ?? null,
		variables: loadedPage?.variables ?? [],
		script: loadedPage?.script ?? '',
		content,
	});

	const handleSave = async () => {
		if (saving) return;
		setSaving(true);
		try {
			const payload = buildPayload();
			if (loadedPage) {
				await pakkiApi('pages/update', {
					pageId: loadedPage.id,
					...payload,
				});
			} else {
				const created = await pakkiApi<Misskey.entities.Page>('pages/create', payload);
				setLoadedPage(created);
				bridge?.actions.navigate(`/pages/edit/${created.id}`);
			}
		} catch (err) {
			const code = (err as { code?: string; id?: string } | null)?.code;
			if (code === 'NAME_ALREADY_EXISTS') {
				await pakkiAlert({ type: 'error', text: pakkiI18n.ts._pages.nameAlreadyExists });
			} else {
				await pakkiAlert({ type: 'error', text: pakkiI18n.ts.somethingHappened });
			}
		} finally {
			setSaving(false);
		}
	};

	const handleDuplicate = async () => {
		if (!loadedPage) return;
		const payload = {
			...buildPayload(),
			title: pakkiI18n.tsx._pakki.titleCopy({ title }),
			name: `${name}-copy-${Date.now().toString(36)}`,
		};
		const created = await pakkiApi<Misskey.entities.Page>('pages/create', payload);
		bridge?.actions.navigate(`/pages/edit/${created.id}`);
	};

	const handleDelete = async () => {
		if (!loadedPage) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.tsx.removeAreYouSure({ x: title || loadedPage.name }),
		});
		if (canceled) return;
		await pakkiApi('pages/delete', { pageId: loadedPage.id });
		bridge?.actions.navigate('/pages');
	};

	const usernamePrefix = snapshot?.user ? `${instanceUrl}/@${snapshot.user.username}/pages/` : '';
	const viewPath = snapshot?.user && (loadedPage || name)
		? `/@${encodeURIComponent(loadedPage?.user.username ?? snapshot.user.username)}/pages/${encodeURIComponent(name)}`
		: null;

	const footer = (!loading && error == null)
		? h('div', { className: styles.editorFooter },
			h('div', { className: styles.editorFooterInner },
				h(PakkiButton, {
					primary: true,
					wait: saving,
					onClick: () => { void handleSave(); },
				}, h('i', { className: 'ti ti-device-floppy', 'aria-hidden': true }), ' ', pakkiI18n.ts.save),
				loadedPage && viewPath && h(PakkiButton, {
					onClick: () => bridge?.actions.navigate(viewPath),
				}, h('i', { className: 'ti ti-eye', 'aria-hidden': true }), ' ', pakkiI18n.ts._pages.viewPage),
				loadedPage && h(PakkiButton, {
					onClick: () => { void handleDuplicate(); },
				}, h('i', { className: 'ti ti-copy', 'aria-hidden': true }), ' ', pakkiI18n.ts.duplicate),
				loadedPage && h(PakkiButton, {
					danger: true,
					onClick: () => { void handleDelete(); },
				}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' ', pakkiI18n.ts.delete),
			),
		)
		: undefined;

	return h(PakkiPageWithHeader, {
		metadata,
		tabs,
		tab,
		onTabChange: (next) => {
			if (next === 'settings' || next === 'contents') setTab(next);
		},
		swipable: false,
		footer,
	},
	h('div', { className: styles.editorSpacer, 'data-pakki-page': 'page-editor' },
		loading
			? h(PakkiLoading)
			: error != null
				? h(PakkiResult, { type: 'error' },
					h(PakkiButton, { onClick: () => { void loadPage(); } }, pakkiI18n.ts.reload),
				)
				: tab === 'settings'
					? h('div', { className: styles.editorSection },
						h(PakkiInput, {
							value: title,
							onChange: (next) => setTitle(String(next)),
							label: pakkiI18n.ts._pages.title,
						}),
						h(PakkiTextarea, {
							value: summary,
							onChange: setSummary,
							label: pakkiI18n.ts._pages.summary,
						}),
						h(PakkiInput, {
							value: name,
							onChange: (next) => setName(String(next)),
							label: pakkiI18n.ts._pages.url,
							caption: usernamePrefix ? `${usernamePrefix}${name}` : name,
						}),
						h(PakkiSelect, {
							value: font,
							onChange: (next) => {
								if (next === 'serif' || next === 'sans-serif') setFont(next);
							},
							label: pakkiI18n.ts._pages.font,
							items: [
								{ value: 'sans-serif', label: pakkiI18n.ts._pages.fontSansSerif },
								{ value: 'serif', label: pakkiI18n.ts._pages.fontSerif },
							],
						}),
						h(PakkiSwitch, {
							checked: alignCenter,
							onChange: setAlignCenter,
						}, pakkiI18n.ts._pages.alignCenter),
						h(PakkiSwitch, {
							checked: hideTitleWhenPinned,
							onChange: setHideTitleWhenPinned,
						}, pakkiI18n.ts._pages.hideTitleWhenPinned),
						h('div', { className: styles.eyecatchBox },
							eyeCatchingImage && h('img', {
								src: eyeCatchingImage.thumbnailUrl ?? eyeCatchingImage.url,
								alt: eyeCatchingImage.name,
								className: styles.eyecatchPreview,
							}),
							h('div', { className: styles.buttonsRow },
								h(PakkiButton, {
									onClick: () => { void handlePickEyeCatch(); },
								}, pakkiI18n.ts._pages.eyeCatchingImageSet),
								eyeCatchingImage && h(PakkiButton, {
									danger: true,
									onClick: () => setEyeCatchingImage(null),
								}, pakkiI18n.ts._pages.eyeCatchingImageRemove),
							),
						),
					)
					: h('div', { className: styles.editorSection },
						renderEditableBlocks({
							blocks: content,
							attachedFiles,
							onChange: setContent,
							onPickImageForBlock: handlePickBlockImage,
							onChooseBlockType: chooseBlockType,
						}),
						h(PakkiButton, {
							primary: true,
							onClick: () => { void handleAddTopBlock(); },
						}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts._pages.chooseBlock),
					),
	),
	);
}
