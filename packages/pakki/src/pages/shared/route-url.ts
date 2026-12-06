/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useRef } from 'react';
import { notePage } from '@@/js/note.js';
import { appendQuery, maybeMakeRelative, parseUrlForDisplay, query, safeURIDecode, tryParseUrl } from '@@/js/url.js';
import { acct, userName, userPage } from '@@/js/user.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { parsePakkiRouteContext } from '../../core/route-registry.js';
import { stripQueryAndHash } from '../../shell/layout-rules.js';
import type { PakkiPageMetadataInput } from '../../core/types.js';

export {
	acct,
	appendQuery,
	maybeMakeRelative,
	notePage,
	parsePakkiRouteContext,
	parseUrlForDisplay,
	query,
	safeURIDecode,
	stripQueryAndHash,
	tryParseUrl,
	userName,
	userPage,
};

export function decodePathSegment(raw: string): string {
	return safeURIDecode(raw);
}

function resolveDocumentTitle(title: string, instanceName: string | undefined, fullPath: string): string {
	if (!instanceName) return title;
	const pathname = stripQueryAndHash(fullPath);
	if (pathname === '/' && title === instanceName) {
		return instanceName;
	}
	return `${title} | ${instanceName}`;
}

export function usePakkiPageMetadata(
	metadata: PakkiPageMetadataInput | null,
	deps?: readonly unknown[],
): void {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();

	const depsVersionRef = useRef(0);
	const prevDepsRef = useRef<readonly unknown[] | undefined>(deps);
	if (deps !== prevDepsRef.current) {
		const prev = prevDepsRef.current;
		if (!prev || !deps || prev.length !== deps.length || deps.some((v, idx) => !Object.is(v, prev[idx]))) {
			depsVersionRef.current += 1;
		}
		prevDepsRef.current = deps;
	}

	const metadataRef = useRef(metadata);
	metadataRef.current = metadata;

	const setPageMetadata = bridge?.actions.setPageMetadata;
	const setPageMetadataRef = useRef(setPageMetadata);
	setPageMetadataRef.current = setPageMetadata;

	const isNull = metadata == null;
	const title = metadata?.title;
	const subtitle = metadata?.subtitle;
	const icon = metadata?.icon;
	const needWideArea = metadata?.needWideArea;
	const instanceName = snapshot?.instanceName;
	const fullPath = snapshot?.fullPath;

	useEffect(() => {
		const currentMetadata = metadataRef.current;
		if (setPageMetadata) {
			setPageMetadata(currentMetadata);
			return;
		}
		if (typeof window !== 'undefined' && window.document && currentMetadata?.title) {
			const resolvedPath = fullPath ?? window.location?.pathname ?? '/';
			window.document.title = resolveDocumentTitle(currentMetadata.title, instanceName, resolvedPath);
		}
	}, [depsVersionRef.current, fullPath, icon, instanceName, isNull, needWideArea, setPageMetadata, subtitle, title]);

	useEffect(() => () => {
		setPageMetadataRef.current?.(null);
	}, []);
}
