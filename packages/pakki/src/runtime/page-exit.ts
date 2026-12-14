/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Navigation can still be cancelled at beforeunload, and cached pages resume without booting again.
export function onPageExit(dispose: () => void): void {
	const onHide = (event: PageTransitionEvent) => {
		if (event.persisted) return;
		window.removeEventListener('pagehide', onHide);
		dispose();
	};
	window.addEventListener('pagehide', onHide);
}
