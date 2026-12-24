/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

let signingOut = false;

export function beginSignout(): void {
	signingOut = true;
}

export function isSigningOut(): boolean {
	return signingOut;
}

export function resetSignoutStateForTest(): void {
	signingOut = false;
}
