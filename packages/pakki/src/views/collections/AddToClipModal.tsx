/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { showToast } from '@/core/overlay.js';
import { getAccount } from '@/core/session.js';
import { cx } from '@/shell/h.js';
import { Button, Icon, Input, Modal, Spinner, Switch } from '@/ui/index.js';
import styles from '@/views/collections/collections.module.scss';

let activeTargetNote: Misskey.entities.Note | null = null;
const targetListeners = new Set<() => void>();
let explicitHostCount = 0;
let singletonRoot: Root | null = null;
let singletonEl: HTMLDivElement | null = null;

function emitTarget(): void {
	for (const fn of targetListeners) fn();
}

function subscribeTarget(fn: () => void): () => void {
	targetListeners.add(fn);
	return () => targetListeners.delete(fn);
}

function getTargetSnapshot(): Misskey.entities.Note | null {
	return activeTargetNote;
}

export function closeAddToClipModal(): void {
	activeTargetNote = null;
	emitTarget();
}

function ensureSingletonHost(): void {
	if (typeof window === 'undefined' || explicitHostCount > 0 || singletonRoot) return;
	singletonEl = window.document.createElement('div');
	singletonEl.dataset.pakkiClipModalHost = 'true';
	window.document.body.appendChild(singletonEl);
	singletonRoot = createRoot(singletonEl);
	singletonRoot.render(<AddToClipModalHost />);
}

export function openAddToClipModal(note: Misskey.entities.Note): void {
	if (!getAccount()) {
		showToast(i18n.ts.signinRequired, 'info');
		return;
	}
	ensureSingletonHost();
	activeTargetNote = note;
	emitTarget();
}

const AddToClipDialogBody = memo(({
	note,
	onClose,
}: {
	note: Misskey.entities.Note;
	onClose: () => void;
}) => {
	const [clips, setClips] = useState<Misskey.entities.Clip[]>([]);
	const [memberIds, setMemberIds] = useState<Set<string>>(() => new Set());
	const [loading, setLoading] = useState(true);
	const [busyId, setBusyId] = useState<string | null>(null);
	const [creating, setCreating] = useState(false);
	const [newName, setNewName] = useState('');
	const [newPublic, setNewPublic] = useState(false);
	const [showCreate, setShowCreate] = useState(false);

	const load = useCallback(async () => {
		setLoading(true);
		try {
			const [allClips, noteClips] = await Promise.all([
				pakkiApi<Misskey.entities.Clip[]>('clips/list', {}),
				pakkiApi<Misskey.entities.Clip[]>('notes/clips', { noteId: note.id }).catch(() => []),
			]);
			setClips(Array.isArray(allClips) ? allClips : []);
			setMemberIds(new Set(Array.isArray(noteClips) ? noteClips.map((c) => c.id) : []));
		} catch {
			setClips([]);
		} finally {
			setLoading(false);
		}
	}, [note.id]);

	useEffect(() => {
		void load();
	}, [load]);

	const toggleClip = async (clip: Misskey.entities.Clip) => {
		if (busyId) return;
		setBusyId(clip.id);
		const included = memberIds.has(clip.id);
		try {
			await pakkiApi(included ? 'clips/remove-note' : 'clips/add-note', {
				clipId: clip.id,
				noteId: note.id,
			});
			setMemberIds((prev) => {
				const next = new Set(prev);
				if (included) next.delete(clip.id);
				else next.add(clip.id);
				return next;
			});
			showToast(included ? i18n.ts.unclip : i18n.ts.clip);
		} catch (err) {
			showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		} finally {
			setBusyId(null);
		}
	};

	const createAndAdd = async () => {
		const trimmed = newName.trim();
		if (!trimmed || creating) return;
		setCreating(true);
		try {
			const created = await pakkiApi<Misskey.entities.Clip>('clips/create', {
				name: trimmed,
				isPublic: newPublic,
			});
			await pakkiApi('clips/add-note', {
				clipId: created.id,
				noteId: note.id,
			});
			setClips((prev) => [created, ...prev]);
			setMemberIds((prev) => new Set([...prev, created.id]));
			setNewName('');
			setShowCreate(false);
			showToast(i18n.ts.clip);
		} catch (err) {
			showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		} finally {
			setCreating(false);
		}
	};

	return (
		<div className={styles.stack}>
			{loading ? (
				<div className={styles.centerBox}>
					<Spinner size="md" inline />
					<span>{i18n.ts.loading}</span>
				</div>
			) : clips.length === 0 ? (
				<div className={styles.centerBox}>
					<Icon name="paperclip" size={22} />
					<span>{i18n.ts.nothing}</span>
				</div>
			) : (
				<div className={styles.stackSm}>
					{clips.map((clip) => {
						const included = memberIds.has(clip.id);
						const busy = busyId === clip.id;
						return (
							<button
								key={clip.id}
								type="button"
								disabled={Boolean(busyId)}
								className={cx(styles.clipRow, included && styles.clipRowActive)}
								onClick={() => void toggleClip(clip)}
							>
								<span className={styles.row} style={{ minWidth: 0 }}>
									<Icon name={clip.isPublic ? 'world' : 'lock'} size={16} />
									<span style={{ fontWeight: 600 }}>{clip.name}</span>
								</span>
								{busy ? (
									<Spinner size="xs" inline />
								) : included ? (
									<Icon name="check" size={18} />
								) : (
									<Icon name="plus" size={18} />
								)}
							</button>
						);
					})}
				</div>
			)}

			{showCreate ? (
				<div className={cx(styles.panelCard, styles.stackSm)}>
					<Input
						autoFocus
						value={newName}
						onChange={setNewName}
						label={i18n.ts.name}
						placeholder={tr(i18n.ts.createNewClip, 'New clip')}
						onEnter={() => void createAndAdd()}
					/>
					<Switch
						checked={newPublic}
						onChange={setNewPublic}
						label={i18n.ts.public}
					/>
					<div className={styles.rowBetween}>
						<Button size="sm" onClick={() => setShowCreate(false)}>
							{i18n.ts.cancel}
						</Button>
						<Button
							size="sm"
							variant="primary"
							icon="plus"
							loading={creating}
							disabled={!newName.trim()}
							onClick={() => void createAndAdd()}
						>
							{i18n.ts.create}
						</Button>
					</div>
				</div>
			) : (
				<Button
					icon="plus"
					variant="tonal"
					full
					onClick={() => setShowCreate(true)}
				>
					{tr(i18n.ts.createNewClip, 'New clip')}
				</Button>
			)}

			<div className={styles.rowBetween}>
				<span />
				<Button onClick={onClose}>{i18n.ts.close}</Button>
			</div>
		</div>
	);
});

export const AddToClipModal = memo(({
	open,
	note,
	onClose,
}: {
	open?: boolean;
	note?: Misskey.entities.Note | null;
	onClose?: () => void;
}) => {
	const storeNote = useSyncExternalStore(subscribeTarget, getTargetSnapshot, getTargetSnapshot);
	const resolvedOpen = open ?? Boolean(storeNote);
	const resolvedNote = note !== undefined ? note : storeNote;
	const handleClose = onClose ?? closeAddToClipModal;

	return (
		<Modal
			open={resolvedOpen && Boolean(resolvedNote)}
			onClose={handleClose}
			title={tr(i18n.ts.clip, 'Clip')}
			icon="paperclip"
			width={440}
		>
			{resolvedNote && <AddToClipDialogBody note={resolvedNote} onClose={handleClose} />}
		</Modal>
	);
});

export const AddToClipModalHost = memo(() => {
	useEffect(() => {
		explicitHostCount += 1;
		return () => {
			explicitHostCount = Math.max(0, explicitHostCount - 1);
		};
	}, []);
	return <AddToClipModal />;
});
