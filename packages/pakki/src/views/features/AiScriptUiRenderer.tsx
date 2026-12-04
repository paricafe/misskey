/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useState, type CSSProperties } from 'react';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { openPostForm, showToast } from '@/core/overlay.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { Button, Folder, Input, Select, Switch, Textarea } from '@/ui/index.js';
import type { AsUiComponent, AsUiRoot } from '@/views/features/AiScriptRuntime.js';
import styles from '@/views/features/features.module.scss';

function fontFamilyFor(font?: string): string | undefined {
	if (font === 'serif') return 'serif';
	if (font === 'monospace') return 'var(--pakki-font-mono)';
	if (font === 'sans-serif') return 'sans-serif';
	return undefined;
}

const AsSwitchNode = memo(({ comp, rev: _rev }: { comp: Extract<AsUiComponent, { type: 'switch' }>; rev?: number }) => {
	const [checked, setChecked] = useState(Boolean(comp.default));
	useEffect(() => {
		setChecked(Boolean(comp.default));
	}, [comp.default, comp.id]);

	return (
		<Switch
			checked={checked}
			label={comp.label}
			caption={comp.caption}
			onChange={(next) => {
				setChecked(next);
				void comp.onChange?.(next);
			}}
		/>
	);
});

const AsTextInputNode = memo(({ comp, rev: _rev }: { comp: Extract<AsUiComponent, { type: 'textInput' | 'textarea' }>; rev?: number }) => {
	const [val, setVal] = useState(comp.default ?? '');
	useEffect(() => {
		setVal(comp.default ?? '');
	}, [comp.default, comp.id]);

	if (comp.type === 'textarea') {
		return (
			<Textarea
				value={val}
				label={comp.label}
				caption={comp.caption}
				onChange={(next) => {
					setVal(next);
					void comp.onInput?.(next);
				}}
			/>
		);
	}
	return (
		<Input
			value={val}
			label={comp.label}
			caption={comp.caption}
			onChange={(next) => {
				setVal(next);
				void comp.onInput?.(next);
			}}
		/>
	);
});

const AsNumberInputNode = memo(({ comp, rev: _rev }: { comp: Extract<AsUiComponent, { type: 'numberInput' }>; rev?: number }) => {
	const [raw, setRaw] = useState(comp.default != null ? String(comp.default) : '0');
	useEffect(() => {
		setRaw(comp.default != null ? String(comp.default) : '0');
	}, [comp.default, comp.id]);

	return (
		<Input
			type="number"
			value={raw}
			label={comp.label}
			caption={comp.caption}
			onChange={(next) => {
				setRaw(next);
				const num = Number(next);
				if (Number.isFinite(num)) {
					void comp.onInput?.(num);
				}
			}}
		/>
	);
});

const AsSelectNode = memo(({ comp, rev: _rev }: { comp: Extract<AsUiComponent, { type: 'select' }>; rev?: number }) => {
	const [val, setVal] = useState(comp.default ?? comp.items?.[0]?.value ?? '');
	useEffect(() => {
		setVal(comp.default ?? comp.items?.[0]?.value ?? '');
	}, [comp.default, comp.id, comp.items]);

	return (
		<Select
			value={val}
			label={comp.label}
			caption={comp.caption}
			options={(comp.items ?? []).map((it) => ({ value: it.value, label: it.text }))}
			onChange={(next) => {
				setVal(next);
				void comp.onChange?.(next);
			}}
		/>
	);
});

const AsPostFormNode = memo(({ comp, rev: _rev }: { comp: Extract<AsUiComponent, { type: 'postForm' }>; rev?: number }) => {
	const [text, setText] = useState(comp.form?.text ?? '');
	const [posting, setPosting] = useState(false);

	useEffect(() => {
		setText(comp.form?.text ?? '');
	}, [comp.form?.text, comp.id]);

	const submit = async () => {
		if (!text.trim() || posting) return;
		setPosting(true);
		try {
			await pakkiApi('notes/create', {
				text,
				cw: comp.form?.cw,
				visibility: comp.form?.visibility ?? 'public',
				localOnly: comp.form?.localOnly ?? false,
			});
			showToast(i18n.ts.done);
		} catch (err) {
			showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		} finally {
			setPosting(false);
		}
	};

	return (
		<div className={styles.stackSm}>
			<Textarea value={text} onChange={setText} />
			<div className={styles.rowBetween}>
				<Button
					size="sm"
					onClick={() => openPostForm({
						initialText: text,
						initialCw: comp.form?.cw,
						initialVisibility: comp.form?.visibility,
						initialLocalOnly: comp.form?.localOnly,
					})}
				>
					{i18n.ts.note}
				</Button>
				<Button size="sm" variant="primary" icon="send" loading={posting} onClick={() => void submit()}>
					{i18n.ts.send}
				</Button>
			</div>
		</div>
	);
});

const AsNodeView = memo(({ comp, rev }: { comp: AsUiComponent; rev?: number }) => {
	if (comp.hidden) return null;

	switch (comp.type) {
		case 'root':
			return (
				<div className={styles.asContainer}>
					{(comp.children ?? []).map((c) => <AsNodeView key={c.id} comp={c} rev={rev} />)}
				</div>
			);
		case 'container': {
			const containerStyle: CSSProperties = {
				textAlign: comp.align,
				alignItems: comp.align === 'center' ? 'center' : comp.align === 'right' ? 'flex-end' : undefined,
				backgroundColor: comp.bgColor,
				color: comp.fgColor,
				fontFamily: fontFamilyFor(comp.font),
				borderWidth: comp.borderWidth != null ? `${comp.borderWidth}px` : undefined,
				borderColor: comp.borderColor,
				borderStyle: comp.borderStyle,
				borderRadius: comp.borderRadius != null ? `${comp.borderRadius}px` : comp.rounded ? 'var(--pakki-radius-md)' : undefined,
				padding: comp.padding != null ? `${comp.padding}px` : undefined,
			};
			return (
				<div className={styles.asContainer} style={containerStyle}>
					{(comp.children ?? []).map((c) => <AsNodeView key={c.id} comp={c} rev={rev} />)}
				</div>
			);
		}
		case 'folder':
			return (
				<Folder title={comp.title ?? ''} defaultOpen={Boolean(comp.opened)}>
					<div className={styles.asContainer}>
						{(comp.children ?? []).map((c) => <AsNodeView key={c.id} comp={c} rev={rev} />)}
					</div>
				</Folder>
			);
		case 'text':
			return (
				<div
					style={{
						fontSize: comp.size != null ? `${comp.size}em` : undefined,
						fontWeight: comp.bold ? 700 : undefined,
						color: comp.color,
						fontFamily: fontFamilyFor(comp.font),
						whiteSpace: 'pre-wrap',
					}}
				>
					{comp.text ?? ''}
				</div>
			);
		case 'mfm':
			return (
				<div
					style={{
						fontSize: comp.size != null ? `${comp.size}em` : undefined,
						fontWeight: comp.bold ? 700 : undefined,
						color: comp.color,
						fontFamily: fontFamilyFor(comp.font),
					}}
				>
					<MfmRenderer text={comp.text ?? ''} />
				</div>
			);
		case 'button':
			return (
				<Button
					variant={comp.primary ? 'primary' : 'default'}
					pill={Boolean(comp.rounded)}
					disabled={Boolean(comp.disabled)}
					onClick={() => void comp.onClick?.()}
				>
					{comp.text ?? ''}
				</Button>
			);
		case 'buttons':
			return (
				<div className={styles.asButtonsRow}>
					{(comp.buttons ?? []).map((btn, idx) => (
						<Button
							key={idx}
							variant={btn.primary ? 'primary' : 'default'}
							pill={Boolean(btn.rounded)}
							disabled={Boolean(btn.disabled)}
							onClick={() => void btn.onClick?.()}
						>
							{btn.text ?? ''}
						</Button>
					))}
				</div>
			);
		case 'switch':
			return <AsSwitchNode comp={comp} rev={rev} />;
		case 'textInput':
		case 'textarea':
			return <AsTextInputNode comp={comp} rev={rev} />;
		case 'numberInput':
			return <AsNumberInputNode comp={comp} rev={rev} />;
		case 'select':
			return <AsSelectNode comp={comp} rev={rev} />;
		case 'postFormButton':
			return (
				<Button
					variant={comp.primary ? 'primary' : 'default'}
					pill={Boolean(comp.rounded)}
					icon="pencil"
					onClick={() => openPostForm({
						initialText: comp.form?.text,
						initialCw: comp.form?.cw,
						initialVisibility: comp.form?.visibility,
						initialLocalOnly: comp.form?.localOnly,
						instant: true,
					})}
				>
					{comp.text ?? i18n.ts.send}
				</Button>
			);
		case 'postForm':
			return <AsPostFormNode comp={comp} rev={rev} />;
	}
});

export const AiScriptUiRenderer = memo(({ root, revision }: { root: AsUiRoot; revision: number }) => (
	<AsNodeView comp={root} rev={revision} />
));
