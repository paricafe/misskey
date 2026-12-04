/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare module 'react-dom/client' {
	export type Root = {
		render(children: import('react').ReactNode): void;
		unmount(): void;
	};
	export function createRoot(container: Element | DocumentFragment): Root;
}
