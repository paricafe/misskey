/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type ViewTransitionLike = {
	ready?: Promise<void>;
	updateCallbackDone?: Promise<void>;
	finished: Promise<void>;
	skipTransition?: () => void;
};

export function isViewTransitionSkipError(err: unknown): boolean {
	if (err == null || typeof err !== 'object') return false;
	const name = 'name' in err && typeof err.name === 'string' ? err.name : '';
	return name === 'AbortError' || name === 'InvalidStateError' || name === 'TimeoutError';
}

export function runViewTransition(
	doc: Pick<Document, 'startViewTransition'>,
	update: () => void | Promise<void>,
	onSettled?: () => void,
): { transition: ViewTransitionLike; finished: Promise<void> } {
	let callbackStarted = false;
	let callbackFailed = false;
	let callbackError: unknown;
	let settled = false;
	const settle = () => {
		if (settled) return;
		settled = true;
		onSettled?.();
	};
	let transition: ViewTransitionLike;
	try {
		transition = doc.startViewTransition!(async () => {
			callbackStarted = true;
			try {
				await update();
			} catch (err) {
				callbackFailed = true;
				callbackError = err;
				throw err;
			}
		}) as ViewTransitionLike;
	} catch (err) {
		if (!callbackStarted && isViewTransitionSkipError(err)) {
			const finished = Promise.resolve().then(() => update()).finally(settle);
			return { transition: { finished }, finished };
		}
		settle();
		throw err;
	}

	transition.ready?.catch((err) => {
		if (callbackFailed || isViewTransitionSkipError(err)) return;
		throw err;
	});
	transition.updateCallbackDone?.catch(() => {});

	const finished = transition.finished.then(
		() => {
			settle();
			if (callbackFailed) throw callbackError;
		},
		(err) => {
			settle();
			if (callbackFailed) throw callbackError;
			if (isViewTransitionSkipError(err)) return;
			throw err;
		},
	);

	return { transition, finished };
}
