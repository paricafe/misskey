/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as tmp from 'tmp';

const prodCleanup = (cleanup: () => void) => (process.env.NODE_ENV === 'production' ? cleanup : () => {});

export const createTemp = (): Promise<[string, () => void]> => new Promise((res, rej) =>
	tmp.file((e, p, _fd, cleanup) => (e ? rej(e) : res([p, prodCleanup(cleanup)]))),
);

export const createTempDir = (): Promise<[string, () => void]> => new Promise((res, rej) =>
	tmp.dir({ unsafeCleanup: true }, (e, p, cleanup) => (e ? rej(e) : res([p, prodCleanup(cleanup)]))),
);
