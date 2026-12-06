/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { PakkiBubbleGameMode } from '@pakki/core/types.js';

export type BubbleGameMonoDefinition = {
	id: string;
	img: string;
	imgSizeX: number;
	imgSizeY: number;
	spriteScale: number;
	sfxPitch: number;
};

const NORMAL_MONOS: readonly BubbleGameMonoDefinition[] = [
	{
		id: '9377076d-c980-4d83-bdaf-175bc58275b7',
		sfxPitch: 0.25,
		img: '/client-assets/drop-and-fusion/normal_monos/exploding_head.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 1.12,
	},
	{
		id: 'be9f38d2-b267-4b1a-b420-904e22e80568',
		sfxPitch: 0.5,
		img: '/client-assets/drop-and-fusion/normal_monos/face_with_symbols_on_mouth.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 1.12,
	},
	{
		id: 'beb30459-b064-4888-926b-f572e4e72e0c',
		sfxPitch: 0.75,
		img: '/client-assets/drop-and-fusion/normal_monos/cold_face.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 1.12,
	},
	{
		id: 'feab6426-d9d8-49ae-849c-048cdbb6cdf0',
		sfxPitch: 1,
		img: '/client-assets/drop-and-fusion/normal_monos/zany_face.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 1.12,
	},
	{
		id: 'd6d8fed6-6d18-4726-81a1-6cf2c974df8a',
		sfxPitch: 1.5,
		img: '/client-assets/drop-and-fusion/normal_monos/pleading_face.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 1.12,
	},
	{
		id: '249c728e-230f-4332-bbbf-281c271c75b2',
		sfxPitch: 2,
		img: '/client-assets/drop-and-fusion/normal_monos/face_with_open_mouth.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 1.12,
	},
	{
		id: '23d67613-d484-4a93-b71e-3e81b19d6186',
		sfxPitch: 2.5,
		img: '/client-assets/drop-and-fusion/normal_monos/smiling_face_with_sunglasses.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 1.12,
	},
	{
		id: '3cbd0add-ad7d-4685-bad0-29f6dddc0b99',
		sfxPitch: 3,
		img: '/client-assets/drop-and-fusion/normal_monos/grinning_squinting_face.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 1.12,
	},
	{
		id: '8f86d4f4-ee02-41bf-ad38-1ce0ae457fb5',
		sfxPitch: 3.5,
		img: '/client-assets/drop-and-fusion/normal_monos/smiling_face_with_hearts.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 1.12,
	},
	{
		id: '64ec4add-ce39-42b4-96cb-33908f3f118d',
		sfxPitch: 4,
		img: '/client-assets/drop-and-fusion/normal_monos/heart_suit.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 1.12,
	},
];

const YEN_MONOS: readonly BubbleGameMonoDefinition[] = [
	{
		id: '880f9bd9-802f-4135-a7e1-fd0e0331f726',
		sfxPitch: 0.25,
		img: '/client-assets/drop-and-fusion/yen_monos/10000yen.png',
		imgSizeX: 512,
		imgSizeY: 256,
		spriteScale: 0.97,
	},
	{
		id: 'e807beb6-374a-4314-9cc2-aa5f17d96b6b',
		sfxPitch: 0.5,
		img: '/client-assets/drop-and-fusion/yen_monos/5000yen.png',
		imgSizeX: 512,
		imgSizeY: 256,
		spriteScale: 0.97,
	},
	{
		id: '033445b7-8f90-4fc9-beca-71a9e87cb530',
		sfxPitch: 0.75,
		img: '/client-assets/drop-and-fusion/yen_monos/2000yen.png',
		imgSizeX: 512,
		imgSizeY: 256,
		spriteScale: 0.97,
	},
	{
		id: '410a09ec-5f7f-46f6-b26f-cbca4ccbd091',
		sfxPitch: 1,
		img: '/client-assets/drop-and-fusion/yen_monos/1000yen.png',
		imgSizeX: 512,
		imgSizeY: 256,
		spriteScale: 0.97,
	},
	{
		id: '2aae82bc-3fa4-49ad-a6b5-94d888e809f5',
		sfxPitch: 1.5,
		img: '/client-assets/drop-and-fusion/yen_monos/500yen.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 0.97,
	},
	{
		id: 'a619bd67-d08f-4cc0-8c7e-c8072a4950cd',
		sfxPitch: 2,
		img: '/client-assets/drop-and-fusion/yen_monos/100yen.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 0.97,
	},
	{
		id: 'c1c5d8e4-17d6-4455-befd-12154d731faa',
		sfxPitch: 2.5,
		img: '/client-assets/drop-and-fusion/yen_monos/50yen.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 0.97,
	},
	{
		id: '7082648c-e428-44c4-887a-25c07a8ebdd5',
		sfxPitch: 3,
		img: '/client-assets/drop-and-fusion/yen_monos/10yen.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 0.97,
	},
	{
		id: '0d8d40d5-e6e0-4d26-8a95-b8d842363379',
		sfxPitch: 3.5,
		img: '/client-assets/drop-and-fusion/yen_monos/5yen.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 0.97,
	},
	{
		id: '9dec1b38-d99d-40de-8288-37367b983d0d',
		sfxPitch: 4,
		img: '/client-assets/drop-and-fusion/yen_monos/1yen.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 0.97,
	},
];

const SQUARE_MONOS: readonly BubbleGameMonoDefinition[] = [
	{
		id: 'f75fd0ba-d3d4-40a4-9712-b470e45b0525',
		sfxPitch: 0.25,
		img: '/client-assets/drop-and-fusion/square_monos/keycap_10.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 1.12,
	},
	{
		id: '7b70f4af-1c01-45fd-af72-61b1f01e03d1',
		sfxPitch: 0.5,
		img: '/client-assets/drop-and-fusion/square_monos/keycap_9.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 1.12,
	},
	{
		id: '41607ef3-b6d6-4829-95b6-3737bf8bb956',
		sfxPitch: 0.75,
		img: '/client-assets/drop-and-fusion/square_monos/keycap_8.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 1.12,
	},
	{
		id: '8a8310d2-0374-460f-bb50-ca9cd3ee3416',
		sfxPitch: 1,
		img: '/client-assets/drop-and-fusion/square_monos/keycap_7.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 1.12,
	},
	{
		id: '1092e069-fe1a-450b-be97-b5d477ec398c',
		sfxPitch: 1.5,
		img: '/client-assets/drop-and-fusion/square_monos/keycap_6.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 1.12,
	},
	{
		id: '2294734d-7bb8-4781-bb7b-ef3820abf3d0',
		sfxPitch: 2,
		img: '/client-assets/drop-and-fusion/square_monos/keycap_5.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 1.12,
	},
	{
		id: 'ea8a61af-e350-45f7-ba6a-366fcd65692a',
		sfxPitch: 2.5,
		img: '/client-assets/drop-and-fusion/square_monos/keycap_4.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 1.12,
	},
	{
		id: 'd0c74815-fc1c-4fbe-9953-c92e4b20f919',
		sfxPitch: 3,
		img: '/client-assets/drop-and-fusion/square_monos/keycap_3.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 1.12,
	},
	{
		id: 'd8fbd70e-611d-402d-87da-1a7fd8cd2c8d',
		sfxPitch: 3.5,
		img: '/client-assets/drop-and-fusion/square_monos/keycap_2.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 1.12,
	},
	{
		id: '35e476ee-44bd-4711-ad42-87be245d3efd',
		sfxPitch: 4,
		img: '/client-assets/drop-and-fusion/square_monos/keycap_1.png',
		imgSizeX: 256,
		imgSizeY: 256,
		spriteScale: 1.12,
	},
];

const SWEETS_MONOS: readonly BubbleGameMonoDefinition[] = [
	{
		id: '77f724c0-88be-4aeb-8e1a-a00ed18e3844',
		sfxPitch: 0.25,
		img: '/client-assets/drop-and-fusion/sweets_monos/shortcake_color.svg',
		imgSizeX: 32,
		imgSizeY: 32,
		spriteScale: 1,
	},
	{
		id: 'f3468ef4-2e1e-4906-8795-f147f39f7e1f',
		sfxPitch: 0.5,
		img: '/client-assets/drop-and-fusion/sweets_monos/pancakes_color.svg',
		imgSizeX: 32,
		imgSizeY: 32,
		spriteScale: 1,
	},
	{
		id: 'bcb41129-6f2d-44ee-89d3-86eb2df564ba',
		sfxPitch: 0.75,
		img: '/client-assets/drop-and-fusion/sweets_monos/shaved_ice_color.svg',
		imgSizeX: 32,
		imgSizeY: 32,
		spriteScale: 1,
	},
	{
		id: 'f058e1ad-1981-409b-b3a7-302de0a43744',
		sfxPitch: 1,
		img: '/client-assets/drop-and-fusion/sweets_monos/soft_ice_cream_color.svg',
		imgSizeX: 32,
		imgSizeY: 32,
		spriteScale: 1,
	},
	{
		id: 'd22cfe38-5a3b-4b9c-a1a6-907930a3d732',
		sfxPitch: 1.5,
		img: '/client-assets/drop-and-fusion/sweets_monos/doughnut_color.svg',
		imgSizeX: 32,
		imgSizeY: 32,
		spriteScale: 1,
	},
	{
		id: '79867083-a073-427e-ae82-07a70d9f3b4f',
		sfxPitch: 2,
		img: '/client-assets/drop-and-fusion/sweets_monos/custard_color.svg',
		imgSizeX: 32,
		imgSizeY: 32,
		spriteScale: 1,
	},
	{
		id: '2e152a12-a567-4100-b4d4-d15d81ba47b1',
		sfxPitch: 2.5,
		img: '/client-assets/drop-and-fusion/sweets_monos/chocolate_bar_color.svg',
		imgSizeX: 32,
		imgSizeY: 32,
		spriteScale: 1,
	},
	{
		id: '12250376-2258-4716-8eec-b3a7239461fc',
		sfxPitch: 3,
		img: '/client-assets/drop-and-fusion/sweets_monos/lollipop_color.svg',
		imgSizeX: 32,
		imgSizeY: 32,
		spriteScale: 1,
	},
	{
		id: '4d4f2668-4be7-44a3-aa3a-856df6e25aa6',
		sfxPitch: 3.5,
		img: '/client-assets/drop-and-fusion/sweets_monos/candy_color.svg',
		imgSizeX: 32,
		imgSizeY: 32,
		spriteScale: 1,
	},
	{
		id: 'c9984b40-4045-44c3-b260-d47b7b4625b2',
		sfxPitch: 4,
		img: '/client-assets/drop-and-fusion/sweets_monos/cookie_color.svg',
		imgSizeX: 32,
		imgSizeY: 32,
		spriteScale: 1,
	},
];

export function getBubbleGameMonoDefinitions(gameMode: PakkiBubbleGameMode): readonly BubbleGameMonoDefinition[] {
	switch (gameMode) {
		case 'square':
			return SQUARE_MONOS;
		case 'yen':
			return YEN_MONOS;
		case 'sweets':
			return SWEETS_MONOS;
		case 'normal':
		case 'space':
		default:
			return NORMAL_MONOS;
	}
}

export function getBubbleGameScoreUnit(gameMode: string): string {
	switch (gameMode) {
		case 'yen':
			return '円';
		case 'sweets':
			return 'kcal';
		case 'normal':
		case 'square':
		case 'space':
		default:
			return 'pt';
	}
}
