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
	fur: number;
	furWarm: number;
	skirt: number;
	trim: number;
	beret: number;
	earInner: number;
	tailTip: number;
};

export const CAT_CAR_THEMES: readonly CatCarTheme[] = [
	{ id: 0, name: '奶油薰衣草', swatch: '#c084fc', fur: 0xfff3e0, furWarm: 0xf7dfc2, skirt: 0x8b49b8, trim: 0xc084fc, beret: 0x6b2fa0, earInner: 0xf7a8b8, tailTip: 0xc084fc },
	{ id: 1, name: '抹茶拿铁', swatch: '#52b788', fur: 0xf4f9eb, furWarm: 0xdcebd0, skirt: 0x2f7d57, trim: 0x74c69d, beret: 0x1f5c3f, earInner: 0xf6a9b6, tailTip: 0x74c69d },
	{ id: 2, name: '草莓牛奶', swatch: '#f472b6', fur: 0xfff0f5, furWarm: 0xfcd7e4, skirt: 0xdb4c89, trim: 0xf9a8d4, beret: 0xb8326d, earInner: 0xff8fab, tailTip: 0xf472b6 },
	{ id: 3, name: '焦糖玛奇朵', swatch: '#d98236', fur: 0xfff2dc, furWarm: 0xf3d4a7, skirt: 0x8c4a1c, trim: 0xe6a15c, beret: 0x613010, earInner: 0xf5a6a6, tailTip: 0xe6a15c },
	{ id: 4, name: '伯爵薄荷', swatch: '#2dd4bf', fur: 0xebfbf9, furWarm: 0xcbf1ec, skirt: 0x0f766e, trim: 0x5eead4, beret: 0x115e59, earInner: 0xf7a8b8, tailTip: 0x5eead4 },
	{ id: 5, name: '蓝莓夜曲', swatch: '#60a5fa', fur: 0xeef4ff, furWarm: 0xd2e1fc, skirt: 0x3b5bdb, trim: 0x93c5fd, beret: 0x263f9e, earInner: 0xf6a6c1, tailTip: 0x93c5fd },
	{ id: 6, name: '蜜桃乌龙', swatch: '#fb923c', fur: 0xfff3eb, furWarm: 0xfed9c4, skirt: 0xe05d38, trim: 0xfdba74, beret: 0xb84020, earInner: 0xff9eb5, tailTip: 0xfdba74 },
	{ id: 7, name: '黑芝麻拿铁', swatch: '#94a3b8', fur: 0xe5e7eb, furWarm: 0xcbd5e1, skirt: 0x334155, trim: 0xa78bfa, beret: 0x1e293b, earInner: 0xf4a5b8, tailTip: 0xa78bfa },
];

export type ActiveVehicle = {
	mesh: THREE.Group;
	kind: VehicleKind;
	lane: number;
	x: number;
	z: number;
	speed: number;
	halfW: number;
	halfL: number;
	nearMissed: boolean;
	active: boolean;
	launched: boolean;
	vx: number;
	vy: number;
	vz: number;
	rotVx: number;
	rotVz: number;
};

export type NitroPickup = {
	mesh: THREE.Group;
	ring: THREE.Mesh;
	bottle: THREE.Group;
	lane: number;
	x: number;
	z: number;
	active: boolean;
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

	const furMat = trackMat(new THREE.MeshStandardMaterial({ color: theme.fur, roughness: 0.56 }));
	const furWarmMat = trackMat(new THREE.MeshStandardMaterial({ color: theme.furWarm, roughness: 0.62 }));
	const earInnerMat = trackMat(new THREE.MeshStandardMaterial({ color: theme.earInner, roughness: 0.6 }));
	const apronMat = trackMat(new THREE.MeshStandardMaterial({ color: theme.skirt, roughness: 0.45, metalness: 0.08 }));
	const trimMat = trackMat(new THREE.MeshStandardMaterial({ color: theme.trim, roughness: 0.42 }));
	const tailTipMat = trackMat(new THREE.MeshStandardMaterial({ color: theme.tailTip, roughness: 0.42 }));
	const beretMat = trackMat(new THREE.MeshStandardMaterial({ color: theme.beret, roughness: 0.52 }));
	const goldMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xf6d57a, roughness: 0.32, metalness: 0.38, emissive: 0x6b4e10, emissiveIntensity: 0.35 }));
	const glassMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x261f3d, roughness: 0.16, metalness: 0.35 }));
	const tireMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1e1a28, roughness: 0.85 }));
	const rimMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xfff7ec, roughness: 0.38, metalness: 0.2 }));
	const chromeMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xdcd6e8, roughness: 0.25, metalness: 0.65 }));
	const eyeMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1b1526, roughness: 0.2 }));
	const headlightMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xfff7d6, emissive: 0xffe48f, emissiveIntensity: 1.0, roughness: 0.2 }));
	const tailLightMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xff5277, emissive: 0xff2b59, emissiveIntensity: 1.25, roughness: 0.25 }));
	const blinkerMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xffc857, emissive: 0xffaa2b, emissiveIntensity: 0.85, roughness: 0.3 }));
	const cupMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xfdf7ee, roughness: 0.5 }));
	const latteMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xc98a4b, roughness: 0.4 }));
	const steamMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.78, roughness: 0.9 }));
	const nitroShieldMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x38e8ff, transparent: true, opacity: 0.24, wireframe: false, depthWrite: false }));
	const nitroConeMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x5ef2ff, transparent: true, opacity: 0.86 }));

	const root = new THREE.Group();
	const bodyPivot = new THREE.Group();
	root.add(bodyPivot);

	// Plump rounded cat-car chassis
	const mainHull = new THREE.Mesh(trackGeo(new THREE.CapsuleGeometry(0.56, 0.74, 12, 20)), furMat);
	mainHull.rotation.x = Math.PI / 2;
	mainHull.scale.set(1.06, 1.0, 0.88);
	mainHull.position.set(0, 0.66, 0);
	bodyPivot.add(mainHull);

	// Cozy cabin dome
	const cabin = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.54, 18, 14)), furMat);
	cabin.scale.set(0.96, 0.76, 1.18);
	cabin.position.set(0, 0.94, 0.06);
	bodyPivot.add(cabin);

	// Barista apron skirt & accent trim
	const sideSkirt = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.18, 0.22, 1.32)), apronMat);
	sideSkirt.position.set(0, 0.38, 0.02);
	bodyPivot.add(sideSkirt);

	const accentStripe = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.22, 0.06, 1.28)), trimMat);
	accentStripe.position.set(0, 0.49, 0.02);
	bodyPivot.add(accentStripe);

	// Soft fenders over the 4 wheels
	const archGeo = trackGeo(new THREE.TorusGeometry(0.28, 0.065, 8, 14, Math.PI));
	archGeo.rotateY(Math.PI / 2);
	for (const z of [-0.54, 0.54]) {
		for (const side of [-1, 1]) {
			const arch = new THREE.Mesh(archGeo, furWarmMat);
			arch.position.set(side * 0.58, 0.28, z);
			bodyPivot.add(arch);
		}
	}

	// Cabin windows
	const frontGlass = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.84, 0.28, 0.14)), glassMat);
	frontGlass.position.set(0, 0.98, -0.52);
	frontGlass.rotation.x = -0.45;
	bodyPivot.add(frontGlass);

	const rearGlass = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.82, 0.28, 0.12)), glassMat);
	rearGlass.position.set(0, 0.96, 0.64);
	rearGlass.rotation.x = 0.38;
	bodyPivot.add(rearGlass);

	const sideGlass = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.04, 0.24, 0.62)), glassMat);
	sideGlass.position.set(0, 0.95, 0.06);
	bodyPivot.add(sideGlass);

	// Cat ears + tilted barista beret
	const earsGroup = new THREE.Group();
	earsGroup.position.set(0, 1.22, 0.04);
	bodyPivot.add(earsGroup);

	const earGeo = trackGeo(new THREE.ConeGeometry(0.21, 0.38, 4));
	const earInGeo = trackGeo(new THREE.ConeGeometry(0.12, 0.24, 4));
	for (const side of [-1, 1]) {
		const ear = new THREE.Mesh(earGeo, furMat);
		ear.position.set(side * 0.34, 0.16, -0.06);
		ear.rotation.z = -side * 0.34;
		ear.rotation.y = Math.PI / 4;
		earsGroup.add(ear);

		const inner = new THREE.Mesh(earInGeo, earInnerMat);
		inner.position.set(side * 0.34, 0.15, -0.12);
		inner.rotation.z = -side * 0.34;
		inner.rotation.y = Math.PI / 4;
		earsGroup.add(inner);
	}

	const beret = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.32, 0.26, 0.14, 16)), beretMat);
	beret.position.set(-0.04, 0.14, 0.04);
	beret.rotation.z = 0.16;
	beret.rotation.x = 0.08;
	earsGroup.add(beret);

	const beretStem = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.025, 0.025, 0.08, 8)), beretMat);
	beretStem.position.set(-0.06, 0.23, 0.05);
	earsGroup.add(beretStem);

	const badge = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.085, 0)), goldMat);
	badge.position.set(0.11, 0.15, 0.26);
	badge.scale.set(1, 1, 0.5);
	earsGroup.add(badge);

	// Roof-mounted Pari Cafe steaming latte cup
	const cupGroup = new THREE.Group();
	cupGroup.position.set(0.24, 1.38, 0.28);
	bodyPivot.add(cupGroup);

	cupGroup.add(new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.14, 0.105, 0.3, 14)), cupMat));
	cupGroup.add(new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.136, 0.122, 0.12, 14)), trimMat));
	const foam = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.128, 0.128, 0.035, 14)), latteMat);
	foam.position.y = 0.148;
	cupGroup.add(foam);

	const steamPuffs: THREE.Mesh[] = [];
	const steamGeo = trackGeo(new THREE.SphereGeometry(0.055, 8, 8));
	for (let i = 0; i < 3; i++) {
		const puff = new THREE.Mesh(steamGeo, steamMat);
		puff.position.set(0, 0.24 + i * 0.13, 0);
		cupGroup.add(puff);
		steamPuffs.push(puff);
	}

	// Front cat face
	const headLightGeo = trackGeo(new THREE.SphereGeometry(0.11, 10, 10));
	const eyeGeo = trackGeo(new THREE.SphereGeometry(0.065, 10, 10));
	const blushGeo = trackGeo(new THREE.SphereGeometry(0.075, 8, 8));
	for (const side of [-1, 1]) {
		const hl = new THREE.Mesh(headLightGeo, headlightMat);
		hl.position.set(side * 0.36, 0.56, -0.9);
		hl.scale.set(1, 1, 0.55);
		bodyPivot.add(hl);

		const eye = new THREE.Mesh(eyeGeo, eyeMat);
		eye.position.set(side * 0.24, 0.72, -0.91);
		bodyPivot.add(eye);

		const blush = new THREE.Mesh(blushGeo, earInnerMat);
		blush.position.set(side * 0.44, 0.62, -0.82);
		blush.scale.set(1.2, 0.65, 0.5);
		bodyPivot.add(blush);
	}
	const nose = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.055, 8, 8)), earInnerMat);
	nose.position.set(0, 0.64, -0.95);
	bodyPivot.add(nose);

	// Rear bumper, glowing taillights, license plate & twin chrome exhausts
	const rearBumper = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.06, 0.16, 0.16)), chromeMat);
	rearBumper.position.set(0, 0.34, 0.9);
	bodyPivot.add(rearBumper);

	const plateBack = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.38, 0.16, 0.05)), goldMat);
	plateBack.position.set(0, 0.49, 0.91);
	bodyPivot.add(plateBack);
	const plateInner = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.32, 0.1, 0.06)), apronMat);
	plateInner.position.set(0, 0.49, 0.92);
	bodyPivot.add(plateInner);

	const tailLightGeo = trackGeo(new THREE.SphereGeometry(0.105, 12, 10));
	const blinkerGeo = trackGeo(new THREE.SphereGeometry(0.055, 8, 8));
	const exhaustGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.062, 0.22, 10));
	exhaustGeo.rotateX(Math.PI / 2);
	const coneGeo = trackGeo(new THREE.ConeGeometry(0.11, 0.82, 10));
	coneGeo.rotateX(Math.PI / 2);

	const nitroCones: THREE.Mesh[] = [];
	for (const side of [-1, 1]) {
		const tl = new THREE.Mesh(tailLightGeo, tailLightMat);
		tl.position.set(side * 0.38, 0.6, 0.87);
		tl.scale.set(1.15, 0.9, 0.55);
		bodyPivot.add(tl);

		const bl = new THREE.Mesh(blinkerGeo, blinkerMat);
		bl.position.set(side * 0.49, 0.56, 0.83);
		bl.scale.set(1, 0.85, 0.6);
		bodyPivot.add(bl);

		const ex = new THREE.Mesh(exhaustGeo, chromeMat);
		ex.position.set(side * 0.28, 0.24, 0.93);
		bodyPivot.add(ex);

		const cone = new THREE.Mesh(coneGeo, nitroConeMat);
		cone.position.set(side * 0.28, 0.24, 1.44);
		cone.visible = false;
		bodyPivot.add(cone);
		nitroCones.push(cone);
	}

	// Translucent cyan Nitro invincibility shield aura
	const nitroShield = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(1.14, 18, 14)), nitroShieldMat);
	nitroShield.scale.set(0.84, 0.78, 1.18);
	nitroShield.position.set(0, 0.74, 0.02);
	nitroShield.visible = false;
	bodyPivot.add(nitroShield);

	// Wagging fluffy cat tail
	const tail = new THREE.Group();
	tail.position.set(0, 0.68, 0.88);
	bodyPivot.add(tail);
	const tailSeg1 = new THREE.Mesh(trackGeo(new THREE.CapsuleGeometry(0.068, 0.32, 6, 10)), furMat);
	tailSeg1.position.set(0, 0.12, 0.12);
	tailSeg1.rotation.x = 0.72;
	tail.add(tailSeg1);
	const tailTip = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.085, 10, 10)), tailTipMat);
	tailTip.position.set(0, 0.28, 0.26);
	tail.add(tailTip);

	// 4 chunky spinning wheels with hubcap spokes
	const wheelSpins: THREE.Group[] = [];
	const frontWheelSteers: THREE.Group[] = [];
	const tireGeo = trackGeo(new THREE.CylinderGeometry(0.27, 0.27, 0.22, 16));
	tireGeo.rotateZ(Math.PI / 2);
	const hubGeo = trackGeo(new THREE.CylinderGeometry(0.15, 0.15, 0.235, 12));
	hubGeo.rotateZ(Math.PI / 2);
	const spokeGeo = trackGeo(new THREE.BoxGeometry(0.245, 0.045, 0.22));

	const wheelSpecs: { x: number; z: number; front: boolean }[] = [
		{ x: -0.6, z: -0.54, front: true },
		{ x: 0.6, z: -0.54, front: true },
		{ x: -0.6, z: 0.54, front: false },
		{ x: 0.6, z: 0.54, front: false },
	];
	for (const ws of wheelSpecs) {
		const steerPivot = new THREE.Group();
		steerPivot.position.set(ws.x, 0.27, ws.z);
		root.add(steerPivot);
		if (ws.front) frontWheelSteers.push(steerPivot);

		const spinGroup = new THREE.Group();
		steerPivot.add(spinGroup);
		wheelSpins.push(spinGroup);

		spinGroup.add(new THREE.Mesh(tireGeo, tireMat));
		spinGroup.add(new THREE.Mesh(hubGeo, rimMat));
		spinGroup.add(new THREE.Mesh(spokeGeo, apronMat));
		const sp2 = new THREE.Mesh(spokeGeo, apronMat);
		sp2.rotation.x = Math.PI / 2;
		spinGroup.add(sp2);
	}

	// Ground contact shadow
	const shadowMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x120820, transparent: true, opacity: 0.38 }));
	const shadowDisc = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(0.82, 20)), shadowMat);
	shadowDisc.rotation.x = -Math.PI / 2;
	shadowDisc.scale.set(0.95, 1.32, 1);
	shadowDisc.position.y = 0.025;
	root.add(shadowDisc);

	const applyTheme = (next: CatCarTheme) => {
		furMat.color.setHex(next.fur);
		furWarmMat.color.setHex(next.furWarm);
		earInnerMat.color.setHex(next.earInner);
		apronMat.color.setHex(next.skirt);
		trimMat.color.setHex(next.trim);
		tailTipMat.color.setHex(next.tailTip);
		beretMat.color.setHex(next.beret);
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
): { mesh: THREE.Group; halfW: number; halfL: number } {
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
		return { mesh: group, halfW: 0.86, halfL: 1.75 };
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
		return { mesh: group, halfW: 0.92, halfL: 2.15 };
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
	return { mesh: group, halfW: 0.98, halfL: 3.12 };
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
		const sedanColors = [0xf7d8b5, 0xc9a3f2, 0x93d4c7, 0xf29fb4, 0xa8c8f5, 0xf5df8e];
		const vanColors = [0xfff5e4, 0xd8c2f0, 0xbbe0d4];
		const busColors = [0xd48b4b, 0x9b59b6];

		const specs: { kind: VehicleKind; color: number }[] = [
			...sedanColors.map((c) => ({ kind: 'sedan' as const, color: c })),
			...sedanColors.slice(0, 4).map((c) => ({ kind: 'sedan' as const, color: c })),
			...vanColors.map((c) => ({ kind: 'van' as const, color: c })),
			...vanColors.slice(0, 2).map((c) => ({ kind: 'van' as const, color: c })),
			...busColors.map((c) => ({ kind: 'bus' as const, color: c })),
			{ kind: 'bus', color: 0xe27d60 },
		];

		for (const spec of specs) {
			const { mesh, halfW, halfL } = createVehicleMesh(spec.kind, spec.color, this.disposables);
			mesh.visible = false;
			this.scene.add(mesh);
			this.vehicles.push({
				mesh,
				kind: spec.kind,
				lane: 0,
				x: 0,
				z: -200,
				speed: 14,
				halfW,
				halfL,
				nearMissed: false,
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

		for (let i = 0; i < 3; i++) {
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
			v.active = false;
			v.launched = false;
			v.mesh.visible = false;
			v.mesh.position.set(0, 0, -200);
			v.mesh.rotation.set(0, 0, 0);
			v.nearMissed = false;
		}
		for (const p of this.pickups) {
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

	public spawnVehicleWave(playerSpeed: number, distance: number): void {
		const blockedLanes = new Set<number>();
		for (const v of this.vehicles) {
			if (v.active && !v.launched && v.z < -95 && v.z > -168) {
				blockedLanes.add(v.lane);
			}
		}
		const availableLanes = [0, 1, 2, 3].filter((l) => !blockedLanes.has(l));
		if (availableLanes.length <= 1) return;

		const difficulty = Math.min(1, distance / 2000);
		const maxWave = difficulty > 0.45 ? 3 : 2;
		const desiredCount = Math.min(availableLanes.length - 1, Math.random() < (0.35 + difficulty * 0.42) ? maxWave : 1);

		for (let i = availableLanes.length - 1; i > 0; i--) {
			const j = Math.floor(Math.random() * (i + 1));
			const tmp = availableLanes[i]!;
			availableLanes[i] = availableLanes[j]!;
			availableLanes[j] = tmp;
		}

		for (let i = 0; i < desiredCount; i++) {
			const lane = availableLanes[i]!;
			const pickPool = this.vehicles.filter((v) => !v.active);
			if (pickPool.length === 0) break;
			const v = pickPool[Math.floor(Math.random() * pickPool.length)]!;
			v.active = true;
			v.launched = false;
			v.nearMissed = false;
			v.lane = lane;
			v.x = LANE_X[lane]!;
			v.z = -152 - i * (10 + Math.random() * 14);
			const baseTraffic = v.kind === 'bus' ? 12 : v.kind === 'van' ? 15 : 19;
			v.speed = Math.min(playerSpeed * 0.54, baseTraffic + Math.random() * 7);
			v.mesh.position.set(v.x, 0, v.z);
			v.mesh.rotation.set(0, 0, 0);
			v.mesh.visible = true;
		}
	}

	public spawnNitroPickup(): boolean {
		const slot = this.pickups.find((p) => !p.active);
		if (!slot) return false;
		const spawnZ = -138;
		const busy = new Set<number>();
		for (const v of this.vehicles) {
			if (v.active && !v.launched && Math.abs(v.z - spawnZ) < 18) {
				busy.add(v.lane);
			}
		}
		const openLanes = [0, 1, 2, 3].filter((l) => !busy.has(l));
		const lane = openLanes.length > 0
			? openLanes[Math.floor(Math.random() * openLanes.length)]!
			: Math.floor(Math.random() * 4);
		slot.active = true;
		slot.lane = lane;
		slot.x = LANE_X[lane]!;
		slot.z = spawnZ;
		slot.mesh.position.set(slot.x, 0, slot.z);
		slot.mesh.visible = true;
		return true;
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

			const rumble = Math.sin(elapsedSec * (16 + effectiveSpeed * 0.16)) * (nitroActive ? 0.045 : 0.032);
			this.catCar.bodyPivot.position.y = Math.abs(rumble) + 0.01;
			const tilt = Math.max(-0.28, Math.min(0.28, -playerVx * 0.028));
			this.catCar.bodyPivot.rotation.z += (tilt - this.catCar.bodyPivot.rotation.z) * Math.min(1, dt * 14);
			this.catCar.bodyPivot.rotation.x = -0.04 - Math.min(0.08, (effectiveSpeed - 34) * 0.0012);
			this.catCar.bodyPivot.rotation.y = Math.max(-0.24, Math.min(0.24, -playerVx * 0.022));

			this.catCar.earsGroup.rotation.z = -tilt * 0.55;
			this.catCar.tail.rotation.z = Math.sin(elapsedSec * (nitroActive ? 16 : 9.5)) * 0.44 - tilt * 1.1;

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
				? 0.045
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

		this.updateAtmosphere(distance, fogAmount);
	}

	public render(): void {
		this.renderer.render(this.scene, this.camera);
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
