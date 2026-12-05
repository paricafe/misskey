/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const PAKKI_LAYER_BANDS = {
	content: 1,
	inPagePopover: 22,
	shellChrome: 40,
	modalVeryLow: 500_000,
	modalLow: 1_000_000,
	modalMiddle: 2_000_000,
	modalHigh: 3_000_000,
	toast: 4_000_000,
} as const;

export type PakkiLayerName = keyof typeof PAKKI_LAYER_BANDS;

export function getPakkiLayerZIndex(layer: PakkiLayerName): number {
	return PAKKI_LAYER_BANDS[layer];
}
