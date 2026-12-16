/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createElement, useEffect, useRef, useState } from 'react';
import type { ComponentType, ReactElement } from 'react';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const loadedOverlays = new Map<string, ComponentType<any>>();

export function registerLazyPakkiOverlay<P>(id: string, component: ComponentType<P>): void {
	loadedOverlays.set(id, component);
}

export function renderLazyPakkiOverlay<P extends object>(
	id: string,
	loader: () => Promise<ComponentType<P>>,
	props: P,
	onLoadError?: (err: unknown) => void,
): ReactElement {
	return createElement(LazyPakkiOverlayHost<P>, { id, loader, componentProps: props, onLoadError });
}

function LazyPakkiOverlayHost<P extends object>({
	id,
	loader,
	componentProps,
	onLoadError,
}: {
	id: string;
	loader: () => Promise<ComponentType<P>>;
	componentProps: P;
	onLoadError?: (err: unknown) => void;
}) {
	const [Comp, setComp] = useState<ComponentType<P> | null>(
		() => (loadedOverlays.get(id) as ComponentType<P> | undefined) ?? null,
	);
	const propsRef = useRef(componentProps);
	propsRef.current = componentProps;
	const onLoadErrorRef = useRef(onLoadError);
	onLoadErrorRef.current = onLoadError;

	useEffect(() => {
		if (Comp) return;
		let active = true;
		void loader().then((loaded) => {
			loadedOverlays.set(id, loaded);
			if (active) setComp(() => loaded);
		}, (err: unknown) => {
			if (!active) return;
			if (onLoadErrorRef.current) {
				onLoadErrorRef.current(err);
				return;
			}
			if ('onClosed' in propsRef.current && typeof propsRef.current.onClosed === 'function') {
				(propsRef.current.onClosed as () => void)();
			}
			console.error(err);
		});
		return () => {
			active = false;
		};
	}, [Comp, id, loader]);

	return Comp ? createElement(Comp, componentProps) : null;
}
