import assert from 'node:assert/strict';
import { portToPid } from 'pid-port';
import fkill from 'fkill';
import Fastify from 'fastify';
import { ModuleRef, NestFactory } from '@nestjs/core';
import { INestApplicationContext } from '@nestjs/common';
import { MainModule } from '@/MainModule.js';
import { ServerModule } from '@/server/ServerModule.js';
import { ServerService } from '@/server/ServerService.js';
import { BackendContextProvider } from '@/server/api/endpoint-context.js';
import { endpointRegistry } from '@/server/api/endpoint-registry.js';
import { loadConfig } from '@/config.js';
import { NestLogger } from '@/NestLogger.js';
import type { FastifyInstance } from 'fastify';

const config = loadConfig();
const originEnv = JSON.stringify(process.env);

process.env.NODE_ENV = 'test';

let app: INestApplicationContext;
let serverService: ServerService;
let controller: FastifyInstance | undefined;

async function assertEndpointHandlers(app: INestApplicationContext) {
	const serverScope = app.select(ServerModule);
	const moduleRef = serverScope.get(ModuleRef, { strict: true });
	const ctxProvider = serverScope.get(BackendContextProvider, { strict: false });
	const resolvedCtx = ctxProvider.ensureInitialized();
	assert.ok(endpointRegistry.length > 0, 'API endpoint registry is empty');
	for (const { name, create, handler } of endpointRegistry) {
		try {
			const instance = create ? create(resolvedCtx) : await moduleRef.create(handler!);
			assert.equal(typeof instance.exec, 'function');
		} catch (cause) {
			throw new Error(`Failed to create API handler for "${name}"`, { cause });
		}
	}
	console.log(`Verified ${endpointRegistry.length} API endpoint handlers.`);
}

export async function setup() {
	await killTestServer();

	console.log('starting application...');

	app = await NestFactory.createApplicationContext(MainModule, {
		logger: new NestLogger(),
	});
	serverService = app.get(ServerService);
	await serverService.launch();

	try {
		await assertEndpointHandlers(app);
	} catch (err) {
		await app.close();
		throw err;
	}

	await startControllerEndpoints();

	console.log('application initialized.');
}

export async function teardown() {
	await controller?.close();
	controller = undefined;

	await serverService.dispose();
	await app.close();
	await killTestServer();
}

async function killTestServer() {
	try {
		const pid = await portToPid(config.port);
		if (pid) {
			await fkill(pid, { force: true });
		}
	} catch {
	}
}

async function startControllerEndpoints(port = config.port + 1000) {
	const fastify = Fastify();
	controller = fastify;

	fastify.post<{ Body: { key?: string, value?: string } }>('/env', async (req, res) => {
		console.log(req.body);
		const key = req.body['key'];
		if (!key) {
			res.code(400).send({ success: false });
			return;
		}

		process.env[key] = req.body['value'];

		res.code(200).send({ success: true });
	});

	fastify.post<{ Body: { key?: string, value?: string } }>('/env-reset', async (req, res) => {
		process.env = JSON.parse(originEnv);

		await serverService.dispose();
		await app.close();

		await killTestServer();

		console.log('starting application...');

		app = await NestFactory.createApplicationContext(MainModule, {
			logger: new NestLogger(),
		});
		serverService = app.get(ServerService);
		await serverService.launch();

		res.code(200).send({ success: true });
	});

	await fastify.listen({ port: port, host: 'localhost' });
}
