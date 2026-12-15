/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as THREE from 'three';

export const LANE_X = [-3.6, -1.2, 1.2, 3.6] as const;
export const PLAYER_MIN_X = -4.2;
export const PLAYER_MAX_X = 4.2;

export type VehicleKind = 'sedan' | 'van' | 'bus';

export type CatCarTheme = {
	id: number;
	name: string;
	swatch: string;
	body: number;
	stripe: number;
	accent: number;
	accentDeep: number;
	blush: number;
};

export const CAT_CAR_THEMES: readonly CatCarTheme[] = [
	{ id: 0, name: '薰衣草拿铁', swatch: '#a78bfa', body: 0xdcc4ff, stripe: 0xb78bfa, accent: 0x7c3aed, accentDeep: 0x5b21b6, blush: 0xffa6c9 },
	{ id: 1, name: '抹茶拿铁', swatch: '#4ade80', body: 0xc2ebb8, stripe: 0x7bc97a, accent: 0x2f855a, accentDeep: 0x1e5c3e, blush: 0xffa3b5 },
	{ id: 2, name: '草莓牛奶', swatch: '#f472b6', body: 0xffc8dd, stripe: 0xf48fb1, accent: 0xd6337c, accentDeep: 0x9d174d, blush: 0xff7aa8 },
	{ id: 3, name: '焦糖布丁', swatch: '#f59e0b', body: 0xffe0a3, stripe: 0xf0ae56, accent: 0xb45309, accentDeep: 0x78350f, blush: 0xff9b9b },
	{ id: 4, name: '海盐薄荷', swatch: '#2dd4bf', body: 0xb5f5eb, stripe: 0x5cd6c6, accent: 0x0f766e, accentDeep: 0x115e59, blush: 0xffa8be },
	{ id: 5, name: '蓝莓慕斯', swatch: '#60a5fa', body: 0xc2dcff, stripe: 0x7aaeff, accent: 0x2563eb, accentDeep: 0x1d4ed8, blush: 0xffa6c4 },
	{ id: 6, name: '蜜桃乌龙', swatch: '#fb923c', body: 0xffcfb3, stripe: 0xf8966b, accent: 0xea580c, accentDeep: 0xb43c09, blush: 0xff8fab },
	{ id: 7, name: '黑芝麻奶盖', swatch: '#94a3b8', body: 0xcbd5e1, stripe: 0x94a3b8, accent: 0x334155, accentDeep: 0x1e293b, blush: 0xf4a5c0 },
];

export type ActiveVehicle = {
	carKey: string | null;
	mesh: THREE.Group;
	bodyMat: THREE.MeshStandardMaterial;
	kind: VehicleKind;
	lane: number;
	x: number;
	z: number;
	halfW: number;
	halfL: number;
	nearMissed: boolean;
	nearMissArmed: boolean;
	active: boolean;
	launched: boolean;
	vx: number;
	vy: number;
	vz: number;
	rotVx: number;
	rotVz: number;
};

export type NitroPickup = {
	pickupId: number | null;
	mesh: THREE.Group;
	ring: THREE.Mesh;
	bottle: THREE.Group;
	lane: number;
	x: number;
	z: number;
	active: boolean;
};

export type SyncVehicleInput = {
	carKey: string;
	lane: number;
	x: number;
	relZ: number;
	kind: VehicleKind;
	colorHex: number;
};

export type SyncPickupInput = {
	pickupId: number;
	lane: number;
	x: number;
	relZ: number;
};

export type PeerRenderInfo = {
	playerId: string;
	name: string;
	x: number;
	vx: number;
	relZ: number;
	speed: number;
	themeId: number;
	nitro: boolean;
	visible: boolean;
	rammedElapsed: number;
	ramDirX: number;
};

type SparkParticle = {
	mesh: THREE.Mesh;
	vx: number;
	vy: number;
	vz: number;
	life: number;
	maxLife: number;
};

type SkyPalette = {
	sky: THREE.Color;
	fog: THREE.Color;
	hemiSky: THREE.Color;
	hemiGround: THREE.Color;
	sun: THREE.Color;
	sunIntensity: number;
	lampGlow: number;
};

const SKY_PALETTES: readonly SkyPalette[] = [
	// 0: Afternoon Sky (0 - 500m)
	{
		sky: new THREE.Color('#8ec7f2'),
		fog: new THREE.Color('#d9e8f7'),
		hemiSky: new THREE.Color('#eef6ff'),
		hemiGround: new THREE.Color('#7f6d8f'),
		sun: new THREE.Color('#fff5e0'),
		sunIntensity: 1.45,
		lampGlow: 0.35,
	},
	// 1: Roast Caramel Dusk (500 - 1000m)
	{
		sky: new THREE.Color('#c97a7e'),
		fog: new THREE.Color('#efc19e'),
		hemiSky: new THREE.Color('#ffe0c2'),
		hemiGround: new THREE.Color('#5a3d52'),
		sun: new THREE.Color('#ffbe78'),
		sunIntensity: 1.35,
		lampGlow: 0.8,
	},
	// 2: Pari Lavender Neon Night (1000 - 1500m)
	{
		sky: new THREE.Color('#271442'),
		fog: new THREE.Color('#3b205e'),
		hemiSky: new THREE.Color('#b68cf0'),
		hemiGround: new THREE.Color('#211433'),
		sun: new THREE.Color('#e3c4ff'),
		sunIntensity: 0.95,
		lampGlow: 1.35,
	},
];

const MIST_TINT = new THREE.Color('#e2deef');

type CatCarRig = {
	root: THREE.Group;
	bodyPivot: THREE.Group;
	earsGroup: THREE.Group;
	tail: THREE.Group;
	wheelSpins: THREE.Group[];
	frontWheelSteers: THREE.Group[];
	steamPuffs: THREE.Mesh[];
	cupGroup: THREE.Group;
	nitroShield: THREE.Mesh;
	nitroCones: THREE.Mesh[];
	applyTheme: (theme: CatCarTheme) => void;
	disposeLocal: () => void;
};

function createCatCarRig(
	theme: CatCarTheme,
	disposables: { geometries: THREE.BufferGeometry[]; materials: THREE.Material[] },
	localOnly = false,
): CatCarRig {
	const localGeos: THREE.BufferGeometry[] = [];
	const localMats: THREE.Material[] = [];
	const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
		if (localOnly) localGeos.push(g);
		else disposables.geometries.push(g);
		return g;
	};
	const trackMat = <T extends THREE.Material>(m: T): T => {
		if (localOnly) localMats.push(m);
		else disposables.materials.push(m);
		return m;
	};

	const bodyMat = trackMat(new THREE.MeshStandardMaterial({ color: theme.body, roughness: 0.72, metalness: 0.02 }));
	const stripeMat = trackMat(new THREE.MeshStandardMaterial({ color: theme.stripe, roughness: 0.7, metalness: 0.02 }));
	const accentMat = trackMat(new THREE.MeshStandardMaterial({ color: theme.accent, roughness: 0.56, metalness: 0.05 }));
	const accentDeepMat = trackMat(new THREE.MeshStandardMaterial({ color: theme.accentDeep, roughness: 0.55 }));
	const blushMat = trackMat(new THREE.MeshStandardMaterial({ color: theme.blush, roughness: 0.65 }));
	const creamMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xfffaf2, roughness: 0.62 }));
	const goldMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xffdf7e, roughness: 0.3, metalness: 0.35, emissive: 0x8a6110, emissiveIntensity: 0.35 }));
	const tireMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x2a2338, roughness: 0.85 }));
	const chromeMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xeee8f8, roughness: 0.28, metalness: 0.52 }));
	const eyeMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1e162b, roughness: 0.14 }));
	const eyeSparkMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xffffff }));
	const tailLightMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xff6b8b, emissive: 0xff3b6b, emissiveIntensity: 1.2, roughness: 0.25 }));
	const latteMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xc98a4b, roughness: 0.4 }));
	const steamMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, roughness: 0.9 }));
	const nitroShieldMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x38e8ff, transparent: true, opacity: 0.24, depthWrite: false }));
	const nitroConeMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x5ef2ff, transparent: true, opacity: 0.86 }));

	const root = new THREE.Group();
	const bodyPivot = new THREE.Group();
	root.add(bodyPivot);

	// 1. Plump squishy mochi cat-loaf body (bathed in signature pastel theme color!)
	const mainMochi = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.68, 28, 22)), bodyMat);
	mainMochi.scale.set(1.06, 0.84, 1.36);
	mainMochi.position.set(0, 0.72, 0.02);
	bodyPivot.add(mainMochi);

	// Chubby pear-soft lower mochi cushion
	const lowerPuff = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.64, 24, 16)), bodyMat);
	lowerPuff.scale.set(1.13, 0.55, 1.28);
	lowerPuff.position.set(0, 0.52, 0.04);
	bodyPivot.add(lowerPuff);

	// Soft cream milk-foam belly patch
	const belly = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.54, 18, 14)), creamMat);
	belly.scale.set(0.92, 0.42, 1.05);
	belly.position.set(0, 0.37, -0.06);
	bodyPivot.add(belly);

	// Cute soft curved tabby stripes hugging the mochi back (high visual charm from chase cam!)
	const stripeGeo = trackGeo(new THREE.TorusGeometry(0.56, 0.058, 10, 22, Math.PI * 0.72));
	for (const sz of [-0.08, 0.16, 0.4]) {
		const st = new THREE.Mesh(stripeGeo, stripeMat);
		st.position.set(0, 0.78 - Math.abs(sz - 0.1) * 0.16, sz);
		st.rotation.z = Math.PI * 0.14;
		st.scale.set(1.18, 0.94, 0.9);
		bodyPivot.add(st);
	}

	// 2. Pari Cafe barista apron-cape wrap + ruffled cream collar + big fluffy bow on the back!
	const apronBand = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.66, 0.73, 0.28, 24, 1, true)), accentMat);
	apronBand.scale.set(1.05, 1, 1.24);
	apronBand.position.set(0, 0.52, 0.04);
	bodyPivot.add(apronBand);

	const collarTrim = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.67, 0.045, 10, 28)), creamMat);
	collarTrim.rotation.x = Math.PI / 2;
	collarTrim.scale.set(1.05, 1.23, 1);
	collarTrim.position.set(0, 0.65, 0.04);
	bodyPivot.add(collarTrim);

	// Big adorable puffy cream barista bow on the rear back
	const bowGroup = new THREE.Group();
	bowGroup.position.set(0, 0.71, 0.89);
	bodyPivot.add(bowGroup);
	const bowWingGeo = trackGeo(new THREE.SphereGeometry(0.16, 14, 12));
	const bowTailGeo = trackGeo(new THREE.CapsuleGeometry(0.055, 0.18, 6, 10));
	for (const side of [-1, 1]) {
		const wing = new THREE.Mesh(bowWingGeo, creamMat);
		wing.scale.set(1.25, 0.82, 0.55);
		wing.position.set(side * 0.17, 0.02, 0);
		wing.rotation.z = -side * 0.25;
		bowGroup.add(wing);

		const rib = new THREE.Mesh(bowTailGeo, accentMat);
		rib.position.set(side * 0.1, -0.14, 0.02);
		rib.rotation.z = side * 0.34;
		bowGroup.add(rib);
	}
	const bowCenter = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.085, 12, 10)), goldMat);
	bowCenter.position.set(0, 0.01, 0.05);
	bowGroup.add(bowCenter);

	// 3. Soft chubby rounded cat ears + plush tilted Pari Cafe barista beret + golden 4-point star
	const earsGroup = new THREE.Group();
	earsGroup.position.set(0, 1.18, -0.18);
	bodyPivot.add(earsGroup);

	const earOuterGeo = trackGeo(new THREE.SphereGeometry(0.22, 16, 14));
	const earInnerGeo = trackGeo(new THREE.SphereGeometry(0.13, 12, 10));
	for (const side of [-1, 1]) {
		const ear = new THREE.Mesh(earOuterGeo, bodyMat);
		ear.scale.set(0.86, 1.32, 0.66);
		ear.position.set(side * 0.4, 0.14, -0.04);
		ear.rotation.z = -side * 0.36;
		ear.rotation.y = side * 0.14;
		earsGroup.add(ear);

		const inner = new THREE.Mesh(earInnerGeo, blushMat);
		inner.scale.set(0.82, 1.24, 0.5);
		inner.position.set(side * 0.4, 0.13, -0.11);
		inner.rotation.z = -side * 0.36;
		inner.rotation.y = side * 0.14;
		earsGroup.add(inner);
	}

	// Plush puffed barista beret in rich theme accent color
	const beret = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.39, 20, 14)), accentMat);
	beret.scale.set(1.08, 0.44, 1.04);
	beret.position.set(-0.04, 0.16, 0.14);
	beret.rotation.z = 0.17;
	beret.rotation.x = 0.1;
	earsGroup.add(beret);

	const beretBrim = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.32, 0.042, 8, 22)), accentDeepMat);
	beretBrim.rotation.x = Math.PI / 2 + 0.1;
	beretBrim.rotation.y = -0.17;
	beretBrim.position.set(-0.04, 0.08, 0.14);
	earsGroup.add(beretBrim);

	const beretPom = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.065, 10, 10)), creamMat);
	beretPom.position.set(-0.08, 0.33, 0.16);
	earsGroup.add(beretPom);

	// Glowing golden Pari Cafe 4-point star badge visible from behind
	const starPin = new THREE.Group();
	starPin.position.set(0.14, 0.16, 0.48);
	const starGeo = trackGeo(new THREE.OctahedronGeometry(0.095, 0));
	const starMesh = new THREE.Mesh(starGeo, goldMat);
	starMesh.scale.set(1.05, 1.05, 0.42);
	starPin.add(starMesh);
	earsGroup.add(starPin);

	// 4. Steaming Pari Cafe Latte Cup with whipped cream swirl on side-back carrier
	const cupGroup = new THREE.Group();
	cupGroup.position.set(0.52, 1.12, 0.24);
	cupGroup.rotation.z = -0.14;
	bodyPivot.add(cupGroup);

	cupGroup.add(new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.15, 0.11, 0.32, 16)), creamMat));
	cupGroup.add(new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.148, 0.132, 0.13, 16)), accentMat));
	const foam = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.138, 0.138, 0.036, 16)), latteMat);
	foam.position.y = 0.155;
	cupGroup.add(foam);
	const whip = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.085, 12, 10)), creamMat);
	whip.scale.set(1.1, 0.85, 1.1);
	whip.position.y = 0.2;
	cupGroup.add(whip);

	const steamPuffs: THREE.Mesh[] = [];
	const steamGeo = trackGeo(new THREE.SphereGeometry(0.055, 8, 8));
	for (let i = 0; i < 3; i++) {
		const puff = new THREE.Mesh(steamGeo, steamMat);
		puff.position.set(0, 0.3 + i * 0.13, 0);
		cupGroup.add(puff);
		steamPuffs.push(puff);
	}

	// 5. Super-kawaii mochi cat face (big shiny boba eyes + white highlight + rosy cheeks + :3 mouth)
	const eyeGeo = trackGeo(new THREE.SphereGeometry(0.095, 14, 12));
	const sparkDotGeo = trackGeo(new THREE.SphereGeometry(0.03, 8, 8));
	const blushGeo = trackGeo(new THREE.SphereGeometry(0.09, 10, 10));
	const whiskerGeo = trackGeo(new THREE.CapsuleGeometry(0.012, 0.15, 4, 6));
	whiskerGeo.rotateZ(Math.PI / 2);
	for (const side of [-1, 1]) {
		const eye = new THREE.Mesh(eyeGeo, eyeMat);
		eye.position.set(side * 0.25, 0.8, -0.84);
		eye.scale.set(1, 1.08, 0.72);
		bodyPivot.add(eye);

		const dot = new THREE.Mesh(sparkDotGeo, eyeSparkMat);
		dot.position.set(side * 0.25 - 0.025, 0.84, -0.905);
		bodyPivot.add(dot);

		const cheek = new THREE.Mesh(blushGeo, blushMat);
		cheek.position.set(side * 0.42, 0.68, -0.78);
		cheek.scale.set(1.3, 0.68, 0.45);
		bodyPivot.add(cheek);

		for (const wy of [-0.03, 0.04]) {
			const wh = new THREE.Mesh(whiskerGeo, accentDeepMat);
			wh.position.set(side * 0.56, 0.69 + wy, -0.68);
			wh.rotation.y = side * 0.32;
			wh.rotation.z = side * (wy > 0 ? 0.12 : -0.1);
			bodyPivot.add(wh);
		}
	}
	const nose = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.052, 10, 10)), blushMat);
	nose.scale.set(1.2, 0.85, 0.7);
	nose.position.set(0, 0.71, -0.92);
	bodyPivot.add(nose);

	// Tiny cute :3 mouth arcs
	const mouthGeo = trackGeo(new THREE.TorusGeometry(0.055, 0.014, 6, 12, Math.PI));
	for (const side of [-1, 1]) {
		const mArc = new THREE.Mesh(mouthGeo, eyeMat);
		mArc.position.set(side * 0.05, 0.66, -0.91);
		mArc.rotation.z = Math.PI;
		bodyPivot.add(mArc);
	}

	// 6. Cute rear berry taillights, tiny twin exhaust pips & nitro cones
	const tailLightGeo = trackGeo(new THREE.SphereGeometry(0.095, 12, 10));
	const exhaustGeo = trackGeo(new THREE.CylinderGeometry(0.048, 0.055, 0.18, 10));
	exhaustGeo.rotateX(Math.PI / 2);
	const coneGeo = trackGeo(new THREE.ConeGeometry(0.11, 0.82, 10));
	coneGeo.rotateX(Math.PI / 2);

	const nitroCones: THREE.Mesh[] = [];
	for (const side of [-1, 1]) {
		const tl = new THREE.Mesh(tailLightGeo, tailLightMat);
		tl.position.set(side * 0.38, 0.49, 0.87);
		tl.scale.set(1.15, 0.85, 0.55);
		bodyPivot.add(tl);

		const ex = new THREE.Mesh(exhaustGeo, chromeMat);
		ex.position.set(side * 0.24, 0.25, 0.88);
		bodyPivot.add(ex);

		const cone = new THREE.Mesh(coneGeo, nitroConeMat);
		cone.position.set(side * 0.24, 0.25, 1.38);
		cone.visible = false;
		bodyPivot.add(cone);
		nitroCones.push(cone);
	}

	// Translucent cyan Nitro invincibility shield
	const nitroShield = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(1.16, 18, 14)), nitroShieldMat);
	nitroShield.scale.set(0.86, 0.8, 1.16);
	nitroShield.position.set(0, 0.74, 0.02);
	nitroShield.visible = false;
	bodyPivot.add(nitroShield);

	// 7. Chubby wagging mochi tail (theme body color + rich accent tip!)
	const tail = new THREE.Group();
	tail.position.set(0, 0.5, 0.89);
	bodyPivot.add(tail);
	const tailSeg = new THREE.Mesh(trackGeo(new THREE.CapsuleGeometry(0.088, 0.28, 8, 12)), bodyMat);
	tailSeg.position.set(0, 0.1, 0.12);
	tailSeg.rotation.x = 0.78;
	tail.add(tailSeg);
	const tailTip = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.105, 12, 10)), accentMat);
	tailTip.position.set(0, 0.24, 0.25);
	tail.add(tailTip);

	// 8. 4 chubby hamster-car style toy wheels with cream rims & theme-colored hubcaps
	const wheelSpins: THREE.Group[] = [];
	const frontWheelSteers: THREE.Group[] = [];
	const tireGeo = trackGeo(new THREE.CylinderGeometry(0.25, 0.25, 0.21, 18));
	tireGeo.rotateZ(Math.PI / 2);
	const rimGeo = trackGeo(new THREE.CylinderGeometry(0.175, 0.175, 0.222, 16));
	rimGeo.rotateZ(Math.PI / 2);
	const hubGeo = trackGeo(new THREE.CylinderGeometry(0.115, 0.115, 0.236, 14));
	hubGeo.rotateZ(Math.PI / 2);
	const spokeGeo = trackGeo(new THREE.BoxGeometry(0.242, 0.04, 0.24));

	const wheelSpecs: { x: number; z: number; front: boolean }[] = [
		{ x: -0.64, z: -0.46, front: true },
		{ x: 0.64, z: -0.46, front: true },
		{ x: -0.64, z: 0.48, front: false },
		{ x: 0.64, z: 0.48, front: false },
	];
	for (const ws of wheelSpecs) {
		const steerPivot = new THREE.Group();
		steerPivot.position.set(ws.x, 0.25, ws.z);
		root.add(steerPivot);
		if (ws.front) frontWheelSteers.push(steerPivot);

		const spinGroup = new THREE.Group();
		steerPivot.add(spinGroup);
		wheelSpins.push(spinGroup);

		spinGroup.add(new THREE.Mesh(tireGeo, tireMat));
		spinGroup.add(new THREE.Mesh(rimGeo, creamMat));
		spinGroup.add(new THREE.Mesh(hubGeo, accentMat));
		spinGroup.add(new THREE.Mesh(spokeGeo, accentMat));
		const sp2 = new THREE.Mesh(spokeGeo, accentMat);
		sp2.rotation.x = Math.PI / 2;
		spinGroup.add(sp2);
	}

	// Soft oval ground shadow
	const shadowMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x120820, transparent: true, opacity: 0.34 }));
	const shadowDisc = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(0.86, 22)), shadowMat);
	shadowDisc.rotation.x = -Math.PI / 2;
	shadowDisc.scale.set(0.96, 1.28, 1);
	shadowDisc.position.y = 0.025;
	root.add(shadowDisc);

	const applyTheme = (next: CatCarTheme) => {
		bodyMat.color.setHex(next.body);
		stripeMat.color.setHex(next.stripe);
		accentMat.color.setHex(next.accent);
		accentDeepMat.color.setHex(next.accentDeep);
		blushMat.color.setHex(next.blush);
	};

	const disposeLocal = () => {
		for (const g of localGeos) g.dispose();
		for (const m of localMats) m.dispose();
	};

	return { root, bodyPivot, earsGroup, tail, wheelSpins, frontWheelSteers, steamPuffs, cupGroup, nitroShield, nitroCones, applyTheme, disposeLocal };
}

function createNameplateSprite(name: string): { sprite: THREE.Sprite; texture: THREE.CanvasTexture; material: THREE.SpriteMaterial } {
	const canvas = window.document.createElement('canvas');
	canvas.width = 256;
	canvas.height = 64;
	const ctx = canvas.getContext('2d');
	if (ctx) {
		ctx.clearRect(0, 0, 256, 64);
		ctx.fillStyle = 'rgba(22, 13, 36, 0.78)';
		ctx.strokeStyle = 'rgba(233, 198, 252, 0.68)';
		ctx.lineWidth = 3;
		ctx.beginPath();
		ctx.roundRect(12, 10, 232, 44, 22);
		ctx.fill();
		ctx.stroke();

		ctx.fillStyle = '#fffdf8';
		ctx.font = '700 24px system-ui, "PingFang SC", sans-serif';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		const label = name.length > 10 ? `${name.slice(0, 9)}…` : name;
		ctx.fillText(label, 128, 33);
	}
	const texture = new THREE.CanvasTexture(canvas);
	texture.needsUpdate = true;
	const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false });
	const sprite = new THREE.Sprite(material);
	sprite.scale.set(2.2, 0.55, 1);
	sprite.position.set(0, 2.05, 0);
	return { sprite, texture, material };
}

function createVehicleMesh(
	kind: VehicleKind,
	colorHex: number,
	disposables: { geometries: THREE.BufferGeometry[]; materials: THREE.Material[] },
): { mesh: THREE.Group; bodyMat: THREE.MeshStandardMaterial; halfW: number; halfL: number } {
	const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
		disposables.geometries.push(g);
		return g;
	};
	const trackMat = <T extends THREE.Material>(m: T): T => {
		disposables.materials.push(m);
		return m;
	};

	const bodyMat = trackMat(new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.42, metalness: 0.12 }));
	const glassMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x26324d, roughness: 0.2, metalness: 0.3 }));
	const wheelMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1d1a26, roughness: 0.85 }));
	const tailLightMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xff4e6a, emissive: 0xff2b52, emissiveIntensity: 1.1, roughness: 0.3 }));
	const trimMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xfff7ec, roughness: 0.5 }));

	const group = new THREE.Group();
	const wheelGeo = trackGeo(new THREE.CylinderGeometry(0.32, 0.32, 0.24, 12));
	wheelGeo.rotateZ(Math.PI / 2);

	const addWheels = (wx: number, zs: number[]) => {
		for (const z of zs) {
			for (const side of [-1, 1]) {
				const w = new THREE.Mesh(wheelGeo, wheelMat);
				w.position.set(side * wx, 0.32, z);
				group.add(w);
			}
		}
	};

	if (kind === 'sedan') {
		const chassis = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.78, 0.68, 3.6)), bodyMat);
		chassis.position.y = 0.62;
		group.add(chassis);

		const cabin = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.52, 0.56, 1.95)), bodyMat);
		cabin.position.set(0, 1.16, 0.1);
		group.add(cabin);

		const rearGlass = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.36, 0.38, 0.08)), glassMat);
		rearGlass.position.set(0, 1.16, 1.08);
		group.add(rearGlass);

		const sideGlass = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.56, 0.34, 1.6)), glassMat);
		sideGlass.position.set(0, 1.16, 0.1);
		group.add(sideGlass);

		for (const side of [-1, 1]) {
			const tl = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.34, 0.18, 0.08)), tailLightMat);
			tl.position.set(side * 0.58, 0.72, 1.81);
			group.add(tl);
		}
		addWheels(0.88, [-1.1, 1.1]);
		return { mesh: group, bodyMat, halfW: 0.86, halfL: 1.75 };
	}

	if (kind === 'van') {
		const box = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.9, 1.56, 4.4)), bodyMat);
		box.position.y = 1.12;
		group.add(box);

		const stripe = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.94, 0.24, 4.44)), trimMat);
		stripe.position.y = 1.05;
		group.add(stripe);

		const rearWin = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.48, 0.52, 0.08)), glassMat);
		rearWin.position.set(0, 1.48, 2.21);
		group.add(rearWin);

		for (const side of [-1, 1]) {
			const tl = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.32, 0.26, 0.08)), tailLightMat);
			tl.position.set(side * 0.66, 0.68, 2.21);
			group.add(tl);
		}
		addWheels(0.95, [-1.35, 1.35]);
		return { mesh: group, bodyMat, halfW: 0.92, halfL: 2.15 };
	}

	// Double-decker cafe bus
	const body = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.04, 2.38, 6.4)), bodyMat);
	body.position.y = 1.54;
	group.add(body);

	const band = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.08, 0.22, 6.44)), trimMat);
	band.position.y = 1.56;
	group.add(band);

	for (const wy of [1.08, 2.08]) {
		const sideWin = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.08, 0.44, 5.4)), glassMat);
		sideWin.position.y = wy;
		group.add(sideWin);
		const backWin = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.66, 0.48, 0.08)), glassMat);
		backWin.position.set(0, wy, 3.21);
		group.add(backWin);
	}
	for (const side of [-1, 1]) {
		const tl = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.38, 0.24, 0.08)), tailLightMat);
		tl.position.set(side * 0.72, 0.62, 3.21);
		group.add(tl);
	}
	addWheels(1.02, [-2.05, 2.05]);
	return { mesh: group, bodyMat, halfW: 0.98, halfL: 3.12 };
}

type PeerVisualEntry = {
	rig: CatCarRig;
	nameplate: { sprite: THREE.Sprite; texture: THREE.CanvasTexture; material: THREE.SpriteMaterial };
	name: string;
	themeId: number;
	wheelAngle: number;
};

export class PariDashScene3D {
	private renderer: THREE.WebGLRenderer;
	private scene: THREE.Scene;
	private camera: THREE.PerspectiveCamera;
	private hemiLight: THREE.HemisphereLight;
	private dirLight: THREE.DirectionalLight;
	private lampMat: THREE.MeshStandardMaterial;
	private catCar: CatCarRig;
	private roadMarkers: THREE.Mesh[] = [];
	private roadsideProps: THREE.Group[] = [];
	private vehicles: ActiveVehicle[] = [];
	private pickups: NitroPickup[] = [];
	private peerVisuals = new Map<string, PeerVisualEntry>();
	private sparks: SparkParticle[] = [];
	private disposables: { geometries: THREE.BufferGeometry[]; materials: THREE.Material[] } = {
		geometries: [],
		materials: [],
	};
	private skyColor = new THREE.Color();
	private fogColor = new THREE.Color();
	private tmpProj = new THREE.Vector3();
	private sparkGeo: THREE.BufferGeometry;
	private sparkMatGold: THREE.MeshBasicMaterial;
	private sparkMatLavender: THREE.MeshBasicMaterial;
	private sparkMatCyan: THREE.MeshBasicMaterial;
	private trailTimer = 0;
	private wheelAngle = 0;
	private baseFov = 54;
	private curFov = 54;

	constructor(canvas: HTMLCanvasElement) {
		this.renderer = new THREE.WebGLRenderer({
			canvas,
			antialias: true,
			alpha: false,
			powerPreference: 'high-performance',
		});
		this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
		this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
		this.renderer.toneMappingExposure = 1.06;

		this.scene = new THREE.Scene();
		this.scene.background = SKY_PALETTES[0]!.sky.clone();
		this.scene.fog = new THREE.Fog(SKY_PALETTES[0]!.fog.clone(), 42, 165);

		this.camera = new THREE.PerspectiveCamera(56, 1, 0.2, 220);
		this.camera.position.set(0, 3.35, 6.2);
		this.camera.lookAt(0, 1.05, -14);

		this.hemiLight = new THREE.HemisphereLight(0xeef6ff, 0x7f6d8f, 1.15);
		this.scene.add(this.hemiLight);

		this.dirLight = new THREE.DirectionalLight(0xfff5e0, 1.45);
		this.dirLight.position.set(14, 24, 12);
		this.scene.add(this.dirLight);

		this.lampMat = this.trackMat(new THREE.MeshStandardMaterial({
			color: 0xffeeb3,
			emissive: 0xffd26b,
			emissiveIntensity: 0.4,
			roughness: 0.3,
		}));

		this.sparkGeo = this.trackGeo(new THREE.OctahedronGeometry(0.11, 0));
		this.sparkMatGold = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xffe07d, transparent: true, opacity: 1 }));
		this.sparkMatLavender = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xe9c6fc, transparent: true, opacity: 0.9 }));
		this.sparkMatCyan = this.trackMat(new THREE.MeshBasicMaterial({ color: 0x38e8ff, transparent: true, opacity: 0.95 }));

		this.buildHighway();
		this.catCar = createCatCarRig(CAT_CAR_THEMES[0]!, this.disposables, false);
		this.scene.add(this.catCar.root);
		this.buildVehiclePool();
		this.buildNitroPickupPool();
	}

	private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
		this.disposables.geometries.push(g);
		return g;
	}

	private trackMat<T extends THREE.Material>(m: T): T {
		this.disposables.materials.push(m);
		return m;
	}

	private buildHighway(): void {
		const roadMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x3b3847, roughness: 0.88 }));
		const road = new THREE.Mesh(this.trackGeo(new THREE.PlaneGeometry(11.2, 240)), roadMat);
		road.rotation.x = -Math.PI / 2;
		road.position.set(0, 0, -90);
		this.scene.add(road);

		const curbMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xeae2f2, roughness: 0.7 }));
		const railNeonMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xd8a8ff, emissive: 0x8b49b8, emissiveIntensity: 0.55, roughness: 0.4 }));
		const curbGeo = this.trackGeo(new THREE.BoxGeometry(0.55, 0.78, 240));
		const neonGeo = this.trackGeo(new THREE.BoxGeometry(0.12, 0.14, 240));
		for (const side of [-1, 1]) {
			const curb = new THREE.Mesh(curbGeo, curbMat);
			curb.position.set(side * 5.75, 0.39, -90);
			this.scene.add(curb);

			const neon = new THREE.Mesh(neonGeo, railNeonMat);
			neon.position.set(side * 5.44, 0.56, -90);
			this.scene.add(neon);
		}

		const lowerMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x2d2440, roughness: 0.95 }));
		const lower = new THREE.Mesh(this.trackGeo(new THREE.PlaneGeometry(240, 260)), lowerMat);
		lower.rotation.x = -Math.PI / 2;
		lower.position.set(0, -6, -90);
		this.scene.add(lower);

		const dashMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xf7f1e3 }));
		const dashGeo = this.trackGeo(new THREE.PlaneGeometry(0.15, 2.8));
		dashGeo.rotateX(-Math.PI / 2);
		for (const lx of [-2.4, 0, 2.4]) {
			for (let i = 0; i < 24; i++) {
				const dash = new THREE.Mesh(dashGeo, dashMat);
				dash.position.set(lx, 0.015, 12 - i * 8);
				this.scene.add(dash);
				this.roadMarkers.push(dash);
			}
		}

		const poleMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x5c5370, roughness: 0.6 }));
		const treeLeafMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x62a87c, roughness: 0.8 }));
		const treeLavMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xa675db, roughness: 0.8 }));
		const trunkMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x6b4b38, roughness: 0.9 }));
		const signMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x8b49b8, emissive: 0x56287a, emissiveIntensity: 0.45 }));

		const poleGeo = this.trackGeo(new THREE.CylinderGeometry(0.08, 0.1, 5.2, 8));
		const armGeo = this.trackGeo(new THREE.BoxGeometry(1.1, 0.08, 0.08));
		const bulbGeo = this.trackGeo(new THREE.SphereGeometry(0.2, 10, 10));
		const crownGeo = this.trackGeo(new THREE.ConeGeometry(1.1, 2.8, 7));
		const trunkGeo = this.trackGeo(new THREE.CylinderGeometry(0.2, 0.26, 1.8, 6));
		const signGeo = this.trackGeo(new THREE.BoxGeometry(2.4, 1.1, 0.18));

		for (let i = 0; i < 12; i++) {
			const z = 10 - i * 16;
			const pair = new THREE.Group();
			pair.position.set(0, 0, z);

			for (const side of [-1, 1]) {
				const pole = new THREE.Mesh(poleGeo, poleMat);
				pole.position.set(side * 6.05, 2.6, 0);
				pair.add(pole);

				const arm = new THREE.Mesh(armGeo, poleMat);
				arm.position.set(side * 5.55, 5.1, 0);
				pair.add(arm);

				const bulb = new THREE.Mesh(bulbGeo, this.lampMat);
				bulb.position.set(side * 5.1, 5.02, 0);
				pair.add(bulb);

				const trunk = new THREE.Mesh(trunkGeo, trunkMat);
				trunk.position.set(side * 8.4, 0.1, -4);
				pair.add(trunk);

				const crown = new THREE.Mesh(crownGeo, (i + (side > 0 ? 1 : 0)) % 3 === 0 ? treeLavMat : treeLeafMat);
				crown.position.set(side * 8.4, 2.1, -4);
				pair.add(crown);
			}

			if (i % 3 === 0) {
				const sign = new THREE.Mesh(signGeo, signMat);
				sign.position.set(i % 6 === 0 ? -7.6 : 7.6, 3.6, -8);
				sign.rotation.y = i % 6 === 0 ? 0.25 : -0.25;
				pair.add(sign);
			}

			this.scene.add(pair);
			this.roadsideProps.push(pair);
		}
	}

	private buildVehiclePool(): void {
		const specs: VehicleKind[] = [
			...Array<VehicleKind>(16).fill('sedan'),
			...Array<VehicleKind>(8).fill('van'),
			...Array<VehicleKind>(6).fill('bus'),
		];

		for (const kind of specs) {
			const { mesh, bodyMat, halfW, halfL } = createVehicleMesh(kind, 0xf7d8b5, this.disposables);
			mesh.visible = false;
			this.scene.add(mesh);
			this.vehicles.push({
				carKey: null,
				mesh,
				bodyMat,
				kind,
				lane: 0,
				x: 0,
				z: -200,
				halfW,
				halfL,
				nearMissed: false,
				nearMissArmed: false,
				active: false,
				launched: false,
				vx: 0,
				vy: 0,
				vz: 0,
				rotVx: 0,
				rotVz: 0,
			});
		}
	}

	private buildNitroPickupPool(): void {
		const tankMat = this.trackMat(new THREE.MeshStandardMaterial({
			color: 0x0ea5e9,
			emissive: 0x06b6d4,
			emissiveIntensity: 0.85,
			roughness: 0.22,
			metalness: 0.42,
		}));
		const capMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.3, metalness: 0.5 }));
		const stripeMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xe0faff }));
		const ringMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0x38e8ff, transparent: true, opacity: 0.78 }));
		const beamMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0x38e8ff, transparent: true, opacity: 0.16, depthWrite: false }));

		const tankGeo = this.trackGeo(new THREE.CapsuleGeometry(0.24, 0.52, 8, 14));
		const bandGeo = this.trackGeo(new THREE.CylinderGeometry(0.255, 0.255, 0.14, 14));
		const nozzleGeo = this.trackGeo(new THREE.CylinderGeometry(0.08, 0.12, 0.16, 10));
		const ringGeo = this.trackGeo(new THREE.RingGeometry(0.55, 0.78, 22));
		ringGeo.rotateX(-Math.PI / 2);
		const beamGeo = this.trackGeo(new THREE.CylinderGeometry(0.42, 0.62, 2.8, 14, 1, true));

		for (let i = 0; i < 5; i++) {
			const group = new THREE.Group();
			const ring = new THREE.Mesh(ringGeo, ringMat);
			ring.position.y = 0.04;
			group.add(ring);

			const beam = new THREE.Mesh(beamGeo, beamMat);
			beam.position.y = 1.4;
			group.add(beam);

			const bottle = new THREE.Group();
			bottle.position.y = 0.92;
			bottle.rotation.z = 0.32;
			bottle.add(new THREE.Mesh(tankGeo, tankMat));
			bottle.add(new THREE.Mesh(bandGeo, stripeMat));
			const nozzle = new THREE.Mesh(nozzleGeo, capMat);
			nozzle.position.y = 0.44;
			bottle.add(nozzle);
			group.add(bottle);

			group.visible = false;
			this.scene.add(group);
			this.pickups.push({
				pickupId: null,
				mesh: group,
				ring,
				bottle,
				lane: 0,
				x: 0,
				z: -200,
				active: false,
			});
		}
	}

	public setPlayerTheme(themeId: number): CatCarTheme {
		const theme = CAT_CAR_THEMES[((themeId % CAT_CAR_THEMES.length) + CAT_CAR_THEMES.length) % CAT_CAR_THEMES.length]!;
		this.catCar.applyTheme(theme);
		return theme;
	}

	public resize(width: number, height: number): void {
		const w = Math.max(1, width);
		const h = Math.max(1, height);
		this.renderer.setSize(w, h, false);
		this.camera.aspect = w / h;
		this.baseFov = w < h ? 65 : 54;
		this.curFov = this.baseFov;
		this.camera.fov = this.curFov;
		this.camera.updateProjectionMatrix();
	}

	public reset(): void {
		for (const v of this.vehicles) {
			v.carKey = null;
			v.active = false;
			v.launched = false;
			v.mesh.visible = false;
			v.mesh.position.set(0, 0, -200);
			v.mesh.rotation.set(0, 0, 0);
			v.nearMissed = false;
			v.nearMissArmed = false;
		}
		for (const p of this.pickups) {
			p.pickupId = null;
			p.active = false;
			p.mesh.visible = false;
		}
		for (const s of this.sparks) {
			this.scene.remove(s.mesh);
		}
		this.sparks = [];
		this.catCar.root.position.set(0, 0, 0);
		this.catCar.bodyPivot.rotation.set(0, 0, 0);
		this.catCar.bodyPivot.position.set(0, 0, 0);
		this.catCar.bodyPivot.scale.set(1, 1, 1);
		this.catCar.nitroShield.visible = false;
		this.catCar.nitroCones.forEach((c) => { c.visible = false; });
		this.catCar.frontWheelSteers.forEach((p) => { p.rotation.y = 0; });
		this.updateAtmosphere(0, 0);
	}

	public getVehicles(): readonly ActiveVehicle[] {
		return this.vehicles;
	}

	public getPickups(): readonly NitroPickup[] {
		return this.pickups;
	}

	public launchVehicle(v: ActiveVehicle, fromX: number): void {
		if (v.launched) return;
		v.launched = true;
		v.nearMissed = true;
		const pushDir = v.x >= fromX ? 1 : -1;
		v.vx = pushDir * (11 + Math.random() * 8);
		v.vy = 15 + Math.random() * 6;
		v.vz = -(22 + Math.random() * 12);
		v.rotVx = -(4.5 + Math.random() * 3.5);
		v.rotVz = -pushDir * (5.5 + Math.random() * 4);
	}

	public launchVehicleByKey(carKey: string, fromX: number): ActiveVehicle | null {
		const target = this.vehicles.find((v) => v.active && !v.launched && v.carKey === carKey);
		if (!target) return null;
		this.launchVehicle(target, fromX);
		return target;
	}

	public syncWorldVehicles(specs: readonly SyncVehicleInput[], rammedKeys: ReadonlySet<string>): void {
		const wantedKeys = new Set<string>();
		for (const sp of specs) wantedKeys.add(sp.carKey);

		const activeByKey = new Map<string, ActiveVehicle>();
		for (const v of this.vehicles) {
			if (!v.active) continue;
			if (v.launched) {
				if (v.carKey) activeByKey.set(v.carKey, v);
				continue;
			}
			if (!v.carKey || !wantedKeys.has(v.carKey) || rammedKeys.has(v.carKey)) {
				v.carKey = null;
				v.active = false;
				v.mesh.visible = false;
				v.nearMissed = false;
				v.nearMissArmed = false;
				continue;
			}
			activeByKey.set(v.carKey, v);
		}

		for (const sp of specs) {
			if (rammedKeys.has(sp.carKey)) continue;
			let v = activeByKey.get(sp.carKey);
			if (!v) {
				v = this.vehicles.find((slot) => !slot.active && slot.kind === sp.kind);
				if (!v) continue;
				v.carKey = sp.carKey;
				v.active = true;
				v.launched = false;
				v.nearMissed = false;
				v.nearMissArmed = false;
				v.lane = sp.lane;
				v.bodyMat.color.setHex(sp.colorHex);
				v.mesh.rotation.set(0, 0, 0);
				v.mesh.visible = true;
				activeByKey.set(sp.carKey, v);
			}
			if (!v.launched) {
				v.x = sp.x;
				v.z = sp.relZ;
				v.mesh.position.set(sp.x, 0, sp.relZ);
			}
		}
	}

	public syncWorldPickups(specs: readonly SyncPickupInput[]): void {
		for (let i = 0; i < this.pickups.length; i++) {
			const slot = this.pickups[i]!;
			const sp = specs[i];
			if (!sp) {
				slot.pickupId = null;
				slot.active = false;
				slot.mesh.visible = false;
				continue;
			}
			slot.pickupId = sp.pickupId;
			slot.active = true;
			slot.lane = sp.lane;
			slot.x = sp.x;
			slot.z = sp.relZ;
			slot.mesh.position.set(sp.x, 0, sp.relZ);
			slot.mesh.visible = true;
		}
	}

	public burstSparks(x: number, y: number, z: number, count: number, colorMode: 'gold' | 'lavender' | 'cyan'): void {
		const mat = colorMode === 'cyan'
			? this.sparkMatCyan
			: colorMode === 'gold'
				? this.sparkMatGold
				: this.sparkMatLavender;
		for (let i = 0; i < count; i++) {
			const mesh = new THREE.Mesh(this.sparkGeo, mat);
			mesh.position.set(x + (Math.random() - 0.5) * 0.65, y + Math.random() * 0.5, z);
			const angle = Math.random() * Math.PI * 2;
			const sp = (colorMode === 'lavender' ? 2.2 : 4.2) + Math.random() * 4.8;
			this.scene.add(mesh);
			this.sparks.push({
				mesh,
				vx: Math.cos(angle) * sp,
				vy: 2.2 + Math.random() * 4.6,
				vz: 4 + Math.random() * 6,
				life: 0,
				maxLife: 0.36 + Math.random() * 0.26,
			});
		}
	}

	public syncPeers(dt: number, elapsedSec: number, peers: readonly PeerRenderInfo[]): void {
		const seen = new Set<string>();
		for (const peer of peers) {
			seen.add(peer.playerId);
			let entry = this.peerVisuals.get(peer.playerId);
			const safeThemeId = ((peer.themeId % CAT_CAR_THEMES.length) + CAT_CAR_THEMES.length) % CAT_CAR_THEMES.length;
			if (!entry) {
				const rig = createCatCarRig(CAT_CAR_THEMES[safeThemeId]!, this.disposables, true);
				const nameplate = createNameplateSprite(peer.name);
				rig.root.add(nameplate.sprite);
				this.scene.add(rig.root);
				entry = { rig, nameplate, name: peer.name, themeId: safeThemeId, wheelAngle: 0 };
				this.peerVisuals.set(peer.playerId, entry);
			} else {
				if (entry.themeId !== safeThemeId) {
					entry.themeId = safeThemeId;
					entry.rig.applyTheme(CAT_CAR_THEMES[safeThemeId]!);
				}
				if (entry.name !== peer.name) {
					entry.rig.root.remove(entry.nameplate.sprite);
					entry.nameplate.texture.dispose();
					entry.nameplate.material.dispose();
					entry.nameplate = createNameplateSprite(peer.name);
					entry.rig.root.add(entry.nameplate.sprite);
					entry.name = peer.name;
				}
			}

			entry.rig.root.visible = peer.visible;
			if (!peer.visible) continue;

			entry.rig.root.position.set(peer.x, 0, peer.relZ);
			if (peer.rammedElapsed > 0) {
				const t = Math.min(1, peer.rammedElapsed / 0.7);
				entry.rig.bodyPivot.position.y = Math.sin(t * Math.PI) * 3.8 + t * 2.2;
				entry.rig.bodyPivot.position.x = peer.ramDirX * t * 4.6;
				entry.rig.bodyPivot.rotation.x = -t * Math.PI * 2.4;
				entry.rig.bodyPivot.rotation.z = -peer.ramDirX * t * Math.PI * 2.2;
				entry.rig.nitroShield.visible = false;
				entry.rig.nitroCones.forEach((c) => { c.visible = false; });
			} else {
				entry.wheelAngle -= (Math.max(12, peer.speed) / 0.27) * dt;
				for (const w of entry.rig.wheelSpins) w.rotation.x = entry.wheelAngle;
				const tilt = Math.max(-0.28, Math.min(0.28, -peer.vx * 0.028));
				entry.rig.bodyPivot.position.set(0, Math.abs(Math.sin(elapsedSec * 18) * 0.03) + 0.01, 0);
				entry.rig.bodyPivot.rotation.set(-0.04, Math.max(-0.22, Math.min(0.22, -peer.vx * 0.02)), tilt);
				entry.rig.earsGroup.rotation.z = -tilt * 0.5;
				entry.rig.tail.rotation.z = Math.sin(elapsedSec * 9.5) * 0.4;
				entry.rig.nitroShield.visible = peer.nitro;
				entry.rig.nitroCones.forEach((c) => { c.visible = peer.nitro; });
			}
		}

		for (const [id, entry] of this.peerVisuals) {
			if (!seen.has(id)) {
				this.scene.remove(entry.rig.root);
				entry.nameplate.texture.dispose();
				entry.nameplate.material.dispose();
				entry.rig.disposeLocal();
				this.peerVisuals.delete(id);
			}
		}
	}

	public updateAtmosphere(distance: number, fogAmount: number): void {
		const cyclePos = (distance / 500) % SKY_PALETTES.length;
		const idxA = Math.floor(cyclePos) % SKY_PALETTES.length;
		const idxB = (idxA + 1) % SKY_PALETTES.length;
		const frac = cyclePos - Math.floor(cyclePos);
		const t = frac < 0.72 ? 0 : (frac - 0.72) / 0.28;
		const a = SKY_PALETTES[idxA]!;
		const b = SKY_PALETTES[idxB]!;

		this.skyColor.copy(a.sky).lerp(b.sky, t);
		this.fogColor.copy(a.fog).lerp(b.fog, t);
		if (fogAmount > 0.001) {
			this.skyColor.lerp(MIST_TINT, fogAmount * 0.48);
			this.fogColor.lerp(MIST_TINT, fogAmount * 0.65);
		}
		this.scene.background = this.skyColor;
		if (this.scene.fog instanceof THREE.Fog) {
			this.scene.fog.color.copy(this.fogColor);
			this.scene.fog.near = 42 - fogAmount * 28; // 42 -> 14
			this.scene.fog.far = 165 - fogAmount * 109; // 165 -> 56 (clear reaction distance kept)
		}
		this.hemiLight.color.copy(a.hemiSky).lerp(b.hemiSky, t);
		this.hemiLight.groundColor.copy(a.hemiGround).lerp(b.hemiGround, t);
		this.dirLight.color.copy(a.sun).lerp(b.sun, t);
		this.dirLight.intensity = a.sunIntensity + (b.sunIntensity - a.sunIntensity) * t;
		this.lampMat.emissiveIntensity = a.lampGlow + (b.lampGlow - a.lampGlow) * t;
	}

	public stepVisuals(
		dt: number,
		elapsedSec: number,
		playerX: number,
		playerVx: number,
		effectiveSpeed: number,
		distance: number,
		crashed: boolean,
		crashElapsed: number,
		nitroActive: boolean,
		fogAmount: number,
	): void {
		const scrollDelta = effectiveSpeed * dt;
		for (const dash of this.roadMarkers) {
			dash.position.z += scrollDelta;
			if (dash.position.z > 16) dash.position.z -= 192;
		}
		for (const prop of this.roadsideProps) {
			prop.position.z += scrollDelta;
			if (prop.position.z > 20) prop.position.z -= 192;
		}

		// Animate floating N2O nitro pickups
		for (const p of this.pickups) {
			if (!p.active) continue;
			p.bottle.rotation.y += dt * 3.2;
			p.bottle.position.y = 0.92 + Math.sin(elapsedSec * 5) * 0.14;
			const pulse = 0.92 + Math.sin(elapsedSec * 7) * 0.14;
			p.ring.scale.setScalar(pulse);
		}

		// Advance launched traffic vehicles flipping through the air
		for (const v of this.vehicles) {
			if (!v.active || !v.launched) continue;
			v.mesh.position.x += v.vx * dt;
			v.mesh.position.y += v.vy * dt;
			v.mesh.position.z += v.vz * dt;
			v.vy -= 28 * dt;
			v.mesh.rotation.x += v.rotVx * dt;
			v.mesh.rotation.z += v.rotVz * dt;
			if (v.mesh.position.y < -8 || v.mesh.position.z < -180 || v.mesh.position.z > 28) {
				v.carKey = null;
				v.active = false;
				v.launched = false;
				v.mesh.visible = false;
				v.mesh.rotation.set(0, 0, 0);
			}
		}

		// Update Player Cat-Car rig
		this.catCar.root.position.x = playerX;
		if (!crashed) {
			this.wheelAngle -= (effectiveSpeed / 0.27) * dt;
			for (const w of this.catCar.wheelSpins) {
				w.rotation.x = this.wheelAngle;
			}
			const steerAngle = Math.max(-0.34, Math.min(0.34, -playerVx * 0.04));
			for (const pivot of this.catCar.frontWheelSteers) {
				pivot.rotation.y += (steerAngle - pivot.rotation.y) * Math.min(1, dt * 16);
			}

			const squishPhase = elapsedSec * (nitroActive ? 14 : 9.5);
			const squish = Math.sin(squishPhase) * (nitroActive ? 0.02 : 0.012);
			this.catCar.bodyPivot.position.y = Math.max(0, squish) * 0.25 + 0.01;
			this.catCar.bodyPivot.scale.set(1 - squish * 0.5, 1 + squish, 1 - squish * 0.25);
			const tilt = Math.max(-0.28, Math.min(0.28, -playerVx * 0.028));
			this.catCar.bodyPivot.rotation.z += (tilt - this.catCar.bodyPivot.rotation.z) * Math.min(1, dt * 14);
			this.catCar.bodyPivot.rotation.x = -0.04 - Math.min(0.08, (effectiveSpeed - 34) * 0.0012);
			this.catCar.bodyPivot.rotation.y = Math.max(-0.24, Math.min(0.24, -playerVx * 0.022));

			this.catCar.earsGroup.rotation.z = -tilt * 0.68;
			this.catCar.tail.rotation.z = Math.sin(elapsedSec * (nitroActive ? 16 : 9.5)) * 0.48 - tilt * 1.1;

			// Nitro shield & twin cyan exhaust flame jets
			this.catCar.nitroShield.visible = nitroActive;
			if (nitroActive) {
				const sPulse = 1 + Math.sin(elapsedSec * 24) * 0.045;
				this.catCar.nitroShield.scale.set(0.84 * sPulse, 0.78 * sPulse, 1.18 * sPulse);
			}
			for (const cone of this.catCar.nitroCones) {
				cone.visible = nitroActive;
				if (nitroActive) {
					const fl = 0.85 + Math.random() * 0.45;
					cone.scale.set(1, 1, fl);
					cone.position.z = 1.2 + fl * 0.34;
				}
			}

			this.catCar.steamPuffs.forEach((puff, i) => {
				const sPhase = (elapsedSec * 2.2 + i * 0.33) % 1;
				puff.position.y = 0.22 + sPhase * 0.4;
				puff.position.z = sPhase * 0.32;
				const sc = 0.65 + Math.sin(sPhase * Math.PI) * 0.6;
				puff.scale.setScalar(sc);
			});

			this.trailTimer += dt;
			const trailInterval = nitroActive ? 0.025 : 0.065;
			if (this.trailTimer >= trailInterval) {
				this.trailTimer = 0;
				const side = Math.random() < 0.5 ? -0.28 : 0.28;
				this.burstSparks(playerX + side, 0.24, 1.05, nitroActive ? 2 : 1, nitroActive ? 'cyan' : 'lavender');
			}
		} else {
			this.catCar.nitroShield.visible = false;
			this.catCar.nitroCones.forEach((c) => { c.visible = false; });
			this.catCar.bodyPivot.scale.set(1, 1, 1);
			const t = Math.min(1, crashElapsed / 0.58);
			this.catCar.bodyPivot.position.y = Math.sin(t * Math.PI) * 1.5;
			this.catCar.bodyPivot.rotation.x = t * Math.PI * 1.15;
			this.catCar.bodyPivot.rotation.z = t * 1.35;
		}

		// Follow camera + dynamic nitro FOV punch + crash shake
		const targetFov = this.baseFov + (nitroActive && !crashed ? 9.5 : 0) + Math.min(4, Math.max(0, (effectiveSpeed - 34) * 0.05));
		if (Math.abs(targetFov - this.curFov) > 0.05) {
			this.curFov += (targetFov - this.curFov) * Math.min(1, dt * 8);
			this.camera.fov = this.curFov;
			this.camera.updateProjectionMatrix();
		}
		const targetCamX = playerX * 0.46;
		this.camera.position.x += (targetCamX - this.camera.position.x) * Math.min(1, dt * 8);
		const shake = crashed && crashElapsed < 0.38
			? (1 - crashElapsed / 0.38) * 0.32
			: nitroActive
				? 0.018
				: 0;
		this.camera.position.y = 3.25 + (Math.random() - 0.5) * shake;
		this.camera.position.z = 5.95 + Math.min(0.75, (effectiveSpeed - 34) * 0.01);
		this.camera.lookAt(this.camera.position.x * 0.55, 1.05, -14);

		// Update spark particles
		for (let i = this.sparks.length - 1; i >= 0; i--) {
			const sp = this.sparks[i]!;
			sp.life += dt;
			if (sp.life >= sp.maxLife) {
				this.scene.remove(sp.mesh);
				this.sparks.splice(i, 1);
				continue;
			}
			sp.mesh.position.x += sp.vx * dt;
			sp.mesh.position.y += sp.vy * dt;
			sp.mesh.position.z += sp.vz * dt;
			sp.vy -= 11 * dt;
			const scale = Math.max(0.01, 1 - sp.life / sp.maxLife);
			sp.mesh.scale.setScalar(scale);
		}

		this.updateAtmosphere(Math.abs(distance), fogAmount);
	}

	public render(): void {
		this.renderer.render(this.scene, this.camera);
	}

	public projectPoint(x: number, y: number, z: number): { ndcX: number; ndcY: number; behindCam: boolean } {
		this.tmpProj.set(x, y, z).project(this.camera);
		return {
			ndcX: this.tmpProj.x,
			ndcY: this.tmpProj.y,
			behindCam: this.tmpProj.z > 1,
		};
	}

	public destroy(): void {
		for (const entry of this.peerVisuals.values()) {
			this.scene.remove(entry.rig.root);
			entry.nameplate.texture.dispose();
			entry.nameplate.material.dispose();
			entry.rig.disposeLocal();
		}
		this.peerVisuals.clear();
		for (const g of this.disposables.geometries) g.dispose();
		for (const m of this.disposables.materials) m.dispose();
		this.renderer.dispose();
	}
}
