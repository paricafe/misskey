/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { ulid } from 'ulid';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { genAid, isSafeAidT, parseAid, parseAidFull } from '@/misc/id/aid.js';
import { genAidx, isSafeAidxT, parseAidx, parseAidxFull } from '@/misc/id/aidx.js';
import { genMeid, isSafeMeidT, parseMeid, parseMeidFull } from '@/misc/id/meid.js';
import { genMeidg, isSafeMeidgT, parseMeidg, parseMeidgFull } from '@/misc/id/meidg.js';
import { genObjectId, isSafeObjectIdT, parseObjectId, parseObjectIdFull } from '@/misc/id/object-id.js';
import { bindThis } from '@/decorators.js';
import { parseUlid, parseUlidFull } from '@/misc/id/ulid.js';

type IdDriver = {
	isSafeT: (t: number) => boolean;
	gen: (t: number) => string;
	parse: (id: string) => { date: Date };
	parseFull: (id: string) => { date: number; additional: bigint };
};

const ID_DRIVERS: Record<string, IdDriver> = {
	aid: { isSafeT: isSafeAidT, gen: genAid, parse: parseAid, parseFull: parseAidFull },
	aidx: { isSafeT: isSafeAidxT, gen: genAidx, parse: parseAidx, parseFull: parseAidxFull },
	meid: { isSafeT: isSafeMeidT, gen: genMeid, parse: parseMeid, parseFull: parseMeidFull },
	meidg: { isSafeT: isSafeMeidgT, gen: genMeidg, parse: parseMeidg, parseFull: parseMeidgFull },
	ulid: { isSafeT: (t) => t > 0, gen: ulid, parse: parseUlid, parseFull: parseUlidFull },
	objectid: { isSafeT: isSafeObjectIdT, gen: genObjectId, parse: parseObjectId, parseFull: parseObjectIdFull },
};

@Injectable()
export class IdService {
	private method: string;

	constructor(@Inject(DI.config) private config: Config) {
		this.method = config.id.toLowerCase();
	}

	private getDriver(): IdDriver {
		const driver = ID_DRIVERS[this.method];
		if (!driver) throw new Error('unrecognized id generation method');
		return driver;
	}

	@bindThis
	public isSafeT(t: number): boolean {
		return this.getDriver().isSafeT(t);
	}

	@bindThis
	public gen(time?: number): string {
		const t = (!time || time > Date.now()) ? Date.now() : time;
		return this.getDriver().gen(t);
	}

	@bindThis
	public parse(id: string): { date: Date } {
		return this.getDriver().parse(id);
	}

	@bindThis
	public parseFull(id: string): { date: number; additional: bigint } {
		return this.getDriver().parseFull(id);
	}
}
