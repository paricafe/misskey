/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { generateKeyPair } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { DataSource, IsNull } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { ChannelsRepository, MiMeta, UsedUsernamesRepository, UsersRepository } from '@/models/_.js';
import { MiUser } from '@/models/User.js';
import { MiUserProfile } from '@/models/UserProfile.js';
import { IdService } from '@/core/IdService.js';
import { MiUserKeypair, MiUsedUsername } from '@/models/user-models.js';
import { generateNativeUserToken } from '@/misc/token.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { bindThis } from '@/decorators.js';
import { UsersChart } from '@/core/chart/charts.js';
import { UtilityService } from '@/core/UtilityService.js';
import { UserService } from '@/core/UserService.js';
import { SystemAccountService } from '@/core/SystemAccountService.js';
import { MetaService } from '@/core/MetaService.js';

@Injectable()
export class SignupService {
	constructor(
		@Inject(DI.db) private db: DataSource,
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.usedUsernamesRepository) private usedUsernamesRepository: UsedUsernamesRepository,
		private utilityService: UtilityService,
		private userService: UserService,
		private userEntityService: UserEntityService,
		private idService: IdService,
		private systemAccountService: SystemAccountService,
		private metaService: MetaService,
		private usersChart: UsersChart,
		@Optional() @Inject(DI.channelsRepository) private channelsRepository?: ChannelsRepository,
	) {}

	@bindThis
	public async signup(opts: {
		username: MiUser['username'];
		password?: string | null;
		passwordHash?: MiUserProfile['password'] | null;
		host?: string | null;
		reason?: string | null;
		ignorePreservedUsernames?: boolean;
		approved?: boolean;
	}) {
		const { username, password, passwordHash, host, reason } = opts;
		const usernameLower = username.toLowerCase();
		let hash = passwordHash;

		if (!this.userEntityService.validateLocalUsername(username)) throw new Error('INVALID_USERNAME');
		if (password != null && passwordHash == null) {
			if (!this.userEntityService.validatePassword(password)) throw new Error('INVALID_PASSWORD');
			hash = await bcrypt.hash(password, await bcrypt.genSalt(8));
		}

		const secret = generateNativeUserToken();
		if (await this.usersRepository.exists({ where: { usernameLower, host: IsNull() } })) throw new Error('DUPLICATED_USERNAME');
		if (await this.usedUsernamesRepository.exists({ where: { username: usernameLower } })) throw new Error('USED_USERNAME');
		if (this.channelsRepository && await this.channelsRepository.exists({ where: { handleLower: usernameLower } })) throw new Error('USED_USERNAME');

		if (!opts.ignorePreservedUsernames && this.meta.rootUserId != null) {
			if (this.meta.preservedUsernames.some(x => x.toLowerCase() === usernameLower) ||
				this.utilityService.isKeyWordIncluded(usernameLower, this.meta.prohibitedWordsForNameOfUser)) {
				throw new Error('USED_USERNAME');
			}
		}

		const keyPair = await new Promise<string[]>((res, rej) => generateKeyPair('rsa', {
			modulusLength: 2048,
			publicKeyEncoding: { type: 'spki', format: 'pem' },
			privateKeyEncoding: { type: 'pkcs8', format: 'pem', cipher: undefined, passphrase: undefined },
		}, (err, publicKey, privateKey) => err ? rej(err) : res([publicKey, privateKey])));

		let account!: MiUser;
		await this.db.transaction(async em => {
			await em.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`signup:username:${usernameLower}`]);
			if (await em.findOneBy(MiUser, { usernameLower, host: IsNull() })) throw new Error(' the username is already used');

			account = await em.save(new MiUser({
				id: this.idService.gen(),
				username,
				usernameLower,
				host: this.utilityService.toPunyNullable(host),
				token: secret,
				approved: opts.approved ?? !this.meta.approvalRequiredForSignup,
				signupReason: reason,
			}));
			await em.save(new MiUserKeypair({ publicKey: keyPair[0], privateKey: keyPair[1], userId: account.id }));
			await em.save(new MiUserProfile({ userId: account.id, autoAcceptFollowed: true, password: hash }));
			await em.save(new MiUsedUsername({ createdAt: new Date(), username: usernameLower }));
		});

		this.usersChart.update(account, true);
		this.userService.notifySystemWebhook(account, 'userCreated');
		if (this.meta.rootUserId == null) await this.metaService.update({ rootUserId: account.id });

		return { account, secret };
	}
}
