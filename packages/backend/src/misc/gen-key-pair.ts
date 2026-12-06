/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as crypto from 'node:crypto';
import * as util from 'node:util';

const generateKeyPair = util.promisify(crypto.generateKeyPair);
const PEM_ENCODING = {
	publicKeyEncoding: { type: 'spki' as const, format: 'pem' as const },
	privateKeyEncoding: { type: 'pkcs8' as const, format: 'pem' as const, cipher: undefined, passphrase: undefined },
};

export const genRsaKeyPair = (modulusLength = 2048) => generateKeyPair('rsa', { modulusLength, ...PEM_ENCODING });
export const genEcKeyPair = (namedCurve: 'prime256v1' | 'secp384r1' | 'secp521r1' | 'curve25519' = 'prime256v1') =>
	generateKeyPair('ec', { namedCurve, ...PEM_ENCODING });
