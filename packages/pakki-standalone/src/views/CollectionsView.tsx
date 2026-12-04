/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo } from 'react';
import { AntennasEditor } from '@/views/collections/AntennasEditor.js';
import { ClipsManager } from '@/views/collections/ClipsManager.js';
import { ListsEditor } from '@/views/collections/ListsEditor.js';

export { AddToClipModal, AddToClipModalHost, closeAddToClipModal, openAddToClipModal } from '@/views/collections/AddToClipModal.js';
export { FavoritesView, FollowRequestsView } from '@/views/collections/CollectionExtrasViews.js';
export { DriveExplorerView } from '@/views/collections/DriveExplorerView.js';

export const ListsView = memo(({ listId }: { listId?: string }) => (
	<ListsEditor listId={listId} />
));

export const AntennasView = memo(({ antennaId }: { antennaId?: string }) => (
	<AntennasEditor antennaId={antennaId} />
));

export const ClipsView = memo(({ clipId }: { clipId?: string }) => (
	<ClipsManager clipId={clipId} />
));
