import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { AtmosphereState, ScenarioBlueprint } from '../core/schemas';
import { sampleTerrainHeight, sampleTerrainNormal } from '../physics/TerrainHeightfield';
import { getProceduralTextureSet } from './ProceduralTextures';

export interface BoostPadZone {
  x: number;
  z: number;
  radius: number;
  dirX: number;
  dirZ: number;
}

interface TreeInstanceData {
  x: number;
  y: number;
  z: number;
  scale: number;
  rotY: number;
  phase: number;
}

interface AsteroidOrbitData {
  angle: number;
  radius: number;
  y: number;
  orbitSpeed: number;
  spinX: number;
  spinY: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
}

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function lerpColor(out: THREE.Color, a: THREE.Color, b: THREE.Color, t: number): void {
  const k = Math.max(0, Math.min(1, t));
  out.setRGB(a.r + (b.r - a.r) * k, a.g + (b.g - a.g) * k, a.b + (b.b - a.b) * k);
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function createPlanetTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (!ctx) {
    return new THREE.CanvasTexture(c);
  }
  // Deep ocean gradient
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#cfe8ff');
  grad.addColorStop(0.14, '#1b649c');
  grad.addColorStop(0.5, '#0b3c70');
  grad.addColorStop(0.86, '#185e91');
  grad.addColorStop(1, '#dcefff');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  const rng = makeRng(9001);
  // Stylized continents
  for (let i = 0; i < 42; i++) {
    const x = rng() * 512;
    const y = 36 + rng() * 184;
    const rx = 18 + rng() * 44;
    const ry = 10 + rng() * 24;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(62, 138, 102, 0.72)' : 'rgba(130, 158, 108, 0.56)';
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rng() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  // Golden city-light speckles near equator
  for (let i = 0; i < 65; i++) {
    const x = rng() * 512;
    const y = 80 + rng() * 96;
    ctx.fillStyle = 'rgba(255, 224, 150, 0.45)';
    ctx.fillRect(x, y, 2, 2);
  }
  // Swirling atmospheric cloud bands
  for (let i = 0; i < 48; i++) {
    const x = rng() * 512;
    const y = rng() * 256;
    const w = 36 + rng() * 100;
    const h = 4 + rng() * 11;
    ctx.fillStyle = `rgba(240, 249, 255, ${0.14 + rng() * 0.24})`;
    ctx.beginPath();
    ctx.ellipse(x, y, w * 0.5, h * 0.5, (rng() - 0.5) * 0.16, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSolarPanelTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (!ctx) return new THREE.CanvasTexture(c);
  ctx.fillStyle = '#0f2854';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2;
  for (let i = 0; i <= 128; i += 16) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 128);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(128, i);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function normalizeForMerge(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const nonIndexed = g.index ? g.toNonIndexed() : g.clone();
  if (!nonIndexed.getAttribute('normal')) nonIndexed.computeVertexNormals();
  return nonIndexed;
}

function createPineCrownGeometry(): THREE.BufferGeometry {
  const t1 = new THREE.ConeGeometry(1.85, 2.5, 7);
  t1.translate(0, 2.3, 0);
  const t2 = new THREE.ConeGeometry(1.42, 2.25, 7);
  t2.translate(0, 3.65, 0);
  const t3 = new THREE.ConeGeometry(0.95, 1.9, 7);
  t3.translate(0, 4.9, 0);
  const merged = mergeGeometries([normalizeForMerge(t1), normalizeForMerge(t2), normalizeForMerge(t3)]);
  t1.dispose();
  t2.dispose();
  t3.dispose();
  if (merged) {
    merged.computeVertexNormals();
    return merged;
  }
  return new THREE.ConeGeometry(1.5, 4.5, 7);
}

/**
 * Complete stylized biome environment manager:
 * Rayleigh/Mie SkyDome + drifting clouds + stars/nebula space transition,
 * giant curved Planet Fanya-Prime + rotating Orbital Station + InstancedMesh asteroid belt,
 * Gerstner wave Ocean matching TerrainHeightfield.sampleWaterHeight() EXACTLY,
 * vertex-colored Terrain mesh, and rich InstancedMesh landmarks/props (< 80 draw calls).
 */
export class SkyOceanEnvironment {
  readonly group = new THREE.Group();

  private sceneGroup = new THREE.Group();
  private skyMesh: THREE.Mesh;
  private skyUniforms: Record<string, THREE.IUniform>;
  private oceanMesh: THREE.Mesh | null = null;
  private oceanUniforms: Record<string, THREE.IUniform> | null = null;

  private orbitalGroup = new THREE.Group();
  private stationGroup = new THREE.Group();
  private stationRingA: THREE.Mesh | null = null;
  private stationRingB: THREE.Mesh | null = null;
  private stationBeaconMat: THREE.MeshBasicMaterial | null = null;
  private planetMesh: THREE.Mesh | null = null;
  private asteroidMesh: THREE.InstancedMesh | null = null;
  private asteroids: AsteroidOrbitData[] = [];

  private pineFoliage: THREE.InstancedMesh | null = null;
  private treeData: TreeInstanceData[] = [];
  private lighthouseBeam: THREE.Group | null = null;
  private launchpadRing: THREE.Mesh | null = null;
  private runicMatList: THREE.MeshStandardMaterial[] = [];
  private buoyList: Array<{ obj: THREE.Object3D; baseX: number; baseZ: number; phase: number }> = [];
  private boostPadMeshes: THREE.Mesh[] = [];
  private boostPads: BoostPadZone[] = [];

  private keyLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private accentLight: THREE.PointLight;

  private scenarioId = 'sc_vale_coast';
  private biome: ScenarioBlueprint['biome'] = 'valley_coast';
  private spaceAltitude = 54;
  private waterEnabled = true;
  private isMobile: boolean;

  private dummy = new THREE.Object3D();
  private tmpVec = new THREE.Vector3();
  private fog = new THREE.FogExp2('#364666', 0.0026);
  private lightningTimer = 2.8;
  private lightningFlash = 0;

  private ownedDisposables: Array<{ dispose(): void }> = [];

  constructor(isMobile = false) {
    this.isMobile = isMobile;
    this.group.name = 'SkyOceanEnvironment';
    this.group.add(this.sceneGroup);

    // Lighting budget: 1 shadow key light + 1 non-shadow rim + 1 hemisphere + 1 local accent point light
    this.keyLight = new THREE.DirectionalLight('#ffcc8c', 2.75);
    this.keyLight.castShadow = true;
    const shadowSize = isMobile ? 1024 : 2048;
    this.keyLight.shadow.mapSize.set(shadowSize, shadowSize);
    this.keyLight.shadow.camera.near = 5;
    this.keyLight.shadow.camera.far = 260;
    const d = 68;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.04;
    this.keyLight.shadow.radius = 2.2;
    this.group.add(this.keyLight, this.keyLight.target);

    this.rimLight = new THREE.DirectionalLight('#7dd3fc', 0.85);
    this.rimLight.position.set(-45, 28, -50);
    this.group.add(this.rimLight);

    this.hemiLight = new THREE.HemisphereLight('#567cb5', '#2a332d', 0.78);
    this.group.add(this.hemiLight);

    this.accentLight = new THREE.PointLight('#fbbf24', 0, 28, 1.5);
    this.group.add(this.accentLight);

    // Uniform-only Rayleigh/Mie SkyDome + Clouds + Stars/Nebula
    this.skyUniforms = {
      uZenith: { value: new THREE.Color('#0c2352') },
      uHorizon: { value: new THREE.Color('#f08b4a') },
      uFogColor: { value: new THREE.Color('#364666') },
      uSunDir: { value: new THREE.Vector3(0.5, 0.35, 0.75).normalize() },
      uSunColor: { value: new THREE.Color('#ffcc8c') },
      uSunIntensity: { value: 2.6 },
      uTime: { value: 0 },
      uStormIntensity: { value: 0 },
      uSpaceBlend: { value: 0 },
    };

    const skyGeo = new THREE.SphereGeometry(460, 40, 24);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: this.skyUniforms,
      vertexShader: /* glsl */ `
        varying vec3 vWorldDir;
        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        uniform vec3 uFogColor;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uSunIntensity;
        uniform float uTime;
        uniform float uStormIntensity;
        uniform float uSpaceBlend;
        varying vec3 vWorldDir;

        float hash3(vec3 p) {
          p = fract(p * 0.3183099 + 0.1);
          p *= 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }

        float noise2(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5453);
          float b = fract(sin(dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7))) * 43758.5453);
          float c = fract(sin(dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
          float d = fract(sin(dot(i + vec2(1.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }

        float fbm2(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 4; i++) {
            v += a * noise2(p);
            p *= 2.07;
            a *= 0.5;
          }
          return v;
        }

        void main() {
          vec3 dir = normalize(vWorldDir);
          float elev = dir.y;
          float up = clamp(elev, 0.0, 1.0);

          // Rayleigh sky gradient
          vec3 sky = mix(uHorizon, uZenith, pow(up, 0.48));
          vec3 lower = mix(uHorizon * 0.72, uFogColor * 0.35, clamp(-elev * 2.5, 0.0, 1.0));
          vec3 col = elev >= 0.0 ? sky : lower;

          // Mie forward scattering halo + crisp sun disc
          float sunAmt = max(dot(dir, normalize(uSunDir)), 0.0);
          float atmoFade = 1.0 - smoothstep(0.35, 1.0, uSpaceBlend);
          col += uSunColor * pow(sunAmt, 10.0) * 0.42 * (0.4 + 0.6 * atmoFade);
          col += uSunColor * pow(sunAmt, 96.0) * 0.85;
          col += uSunColor * smoothstep(0.9965, 0.9992, sunAmt) * (1.2 + uSunIntensity * 0.45);

          // Horizon warm atmospheric band
          float band = exp(-abs(elev) * 9.5) * atmoFade;
          col = mix(col, uHorizon * 1.08, band * 0.36);

          // Drifting stylized clouds above horizon
          if (elev > 0.03 && atmoFade > 0.05) {
            vec2 cloudUv = dir.xz / (elev + 0.22) * 1.45 + vec2(uTime * 0.012, uTime * 0.006);
            float c1 = fbm2(cloudUv);
            float c2 = fbm2(cloudUv * 2.1 - vec2(uTime * 0.008, 0.0));
            float density = smoothstep(0.46 - uStormIntensity * 0.18, 0.78, c1 * 0.72 + c2 * 0.28);
            density *= smoothstep(0.03, 0.24, elev) * atmoFade;
            vec3 brightCloud = mix(vec3(0.95, 0.96, 1.0), uSunColor * 1.15, pow(sunAmt, 3.0) * 0.6 + 0.18);
            vec3 darkCloud = mix(vec3(0.11, 0.18, 0.26), vec3(0.24, 0.35, 0.46), pow(sunAmt, 2.0));
            vec3 cloudCol = mix(brightCloud, darkCloud, uStormIntensity * 0.85);
            col = mix(col, cloudCol, density * (0.45 + uStormIntensity * 0.42));
          }

          // Deep-space nebula & twinkling stars blended by uSpaceBlend
          float starVis = smoothstep(0.05, 0.85, uSpaceBlend + smoothstep(0.2, 0.75, up) * 0.22 * smoothstep(0.2, 0.8, 1.0 - max(uHorizon.r, uHorizon.g)));
          if (starVis > 0.01) {
            vec3 spaceBase = vec3(0.012, 0.02, 0.048);
            float n1 = fbm2(dir.xy * 3.2 + vec2(dir.z * 2.1, 1.4));
            float n2 = fbm2(dir.zy * 2.6 - vec2(dir.x * 1.9, 0.7));
            vec3 neb = mix(vec3(0.02, 0.12, 0.28), vec3(0.28, 0.08, 0.36), n1) * smoothstep(0.32, 0.85, n2);
            neb += vec3(0.05, 0.32, 0.44) * smoothstep(0.55, 0.9, n1 * n2 * 1.7) * 0.65;

            vec3 grid = floor(dir * 260.0);
            float rnd = hash3(grid);
            float twinkle = 0.68 + 0.32 * sin(uTime * 2.4 + rnd * 50.0);
            float star = step(0.9968, rnd) * twinkle * 1.4;
            float bigStar = step(0.9994, rnd) * twinkle * 2.2;
            vec3 starCol = mix(vec3(0.75, 0.88, 1.0), vec3(1.0, 0.9, 0.72), fract(rnd * 97.3));

            vec3 deepCol = spaceBase + neb * 0.85 + starCol * (star + bigStar);
            col = mix(col, deepCol, clamp(starVis * (0.15 + uSpaceBlend * 0.85), 0.0, 1.0));
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.skyMesh.frustumCulled = false;
    this.skyMesh.renderOrder = -10;
    this.group.add(this.skyMesh);

    this.buildOrbitalLayer();
    this.group.add(this.orbitalGroup);
  }

  getFog(): THREE.FogExp2 {
    return this.fog;
  }

  private buildOrbitalLayer(): void {
    this.orbitalGroup.clear();
    this.asteroids = [];

    // Giant curved Planet Fanya-Prime
    const planetTex = createPlanetTexture();
    const planetGeo = new THREE.SphereGeometry(118, 48, 32);
    const planetMat = new THREE.MeshStandardMaterial({
      map: planetTex,
      roughness: 0.76,
      metalness: 0.06,
      emissive: new THREE.Color('#0c2f59'),
      emissiveIntensity: 0.25,
    });
    const planet = new THREE.Mesh(planetGeo, planetMat);
    planet.position.set(16, -98, -145);
    planet.rotation.z = 0.24;
    this.planetMesh = planet;
    this.orbitalGroup.add(planet);

    // Atmospheric Fresnel rim shell around planet
    const atmoGeo = new THREE.SphereGeometry(124, 48, 32);
    const atmoMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.BackSide,
      uniforms: {
        uRimColor: { value: new THREE.Color('#38bdf8') },
      },
      vertexShader: /* glsl */ `
        varying vec3 vNormalW;
        varying vec3 vViewDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uRimColor;
        varying vec3 vNormalW;
        varying vec3 vViewDir;
        void main() {
          float facing = max(0.0, -dot(normalize(vNormalW), normalize(vViewDir)));
          float outerFade = smoothstep(0.0, 0.34, facing);
          float innerGlow = pow(clamp(1.0 - facing, 0.0, 1.0), 1.8);
          float rim = outerFade * innerGlow * 2.2;
          gl_FragColor = vec4(uRimColor * (1.1 + rim * 0.9), clamp(rim, 0.0, 0.95));
        }
      `,
    });
    const atmo = new THREE.Mesh(atmoGeo, atmoMat);
    atmo.position.copy(planet.position);
    this.orbitalGroup.add(atmo);

    // Translucent planetary ring
    const pRingGeo = new THREE.RingGeometry(142, 184, 72);
    pRingGeo.rotateX(Math.PI * 0.42);
    const pRingMat = new THREE.MeshBasicMaterial({
      color: '#7dd3fc',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const pRing = new THREE.Mesh(pRingGeo, pRingMat);
    pRing.position.copy(planet.position);
    pRing.rotation.z = 0.28;
    this.orbitalGroup.add(pRing);

    // Orbital Space Station Fanya
    this.stationGroup = new THREE.Group();
    const metalMat = new THREE.MeshStandardMaterial({
      color: '#cbd5e1',
      metalness: 0.85,
      roughness: 0.28,
    });
    const darkMat = new THREE.MeshStandardMaterial({
      color: '#1e293b',
      metalness: 0.75,
      roughness: 0.35,
    });
    const solarTex = createSolarPanelTexture();
    const solarMat = new THREE.MeshStandardMaterial({
      map: solarTex,
      metalness: 0.65,
      roughness: 0.2,
      emissive: new THREE.Color('#0284c7'),
      emissiveIntensity: 0.55,
    });
    const beaconMat = new THREE.MeshBasicMaterial({ color: '#22d3ee' });
    this.stationBeaconMat = beaconMat;

    // Central spine hub
    const spine = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.5, 22, 12), metalMat);
    const corePod = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.2, 4.8, 12), darkMat);
    this.stationGroup.add(spine, corePod);

    // Twin counter-rotating centrifuge habitat rings
    const ringGeoA = new THREE.TorusGeometry(11.5, 1.35, 10, 36);
    this.stationRingA = new THREE.Mesh(ringGeoA, metalMat);
    this.stationRingA.rotation.x = Math.PI * 0.5;
    this.stationRingA.position.y = 2.6;
    const spokeGeo = new THREE.BoxGeometry(22.5, 0.7, 0.9);
    const spokeA1 = new THREE.Mesh(spokeGeo, darkMat);
    const spokeA2 = new THREE.Mesh(spokeGeo, darkMat);
    spokeA2.rotation.y = Math.PI * 0.5;
    this.stationRingA.add(spokeA1, spokeA2);
    this.stationGroup.add(this.stationRingA);

    const ringGeoB = new THREE.TorusGeometry(8.5, 0.9, 10, 32);
    this.stationRingB = new THREE.Mesh(ringGeoB, darkMat);
    this.stationRingB.rotation.x = Math.PI * 0.5;
    this.stationRingB.position.y = -3.8;
    const spokeB = new THREE.Mesh(new THREE.BoxGeometry(16.8, 0.6, 0.7), metalMat);
    this.stationRingB.add(spokeB);
    this.stationGroup.add(this.stationRingB);

    // Docking halo beacon
    const dockRing = new THREE.Mesh(new THREE.TorusGeometry(3.8, 0.25, 8, 28), beaconMat);
    dockRing.rotation.x = Math.PI * 0.5;
    dockRing.position.y = -10.8;
    this.stationGroup.add(dockRing);

    // Solar array wings
    const wingGeo = new THREE.BoxGeometry(14, 0.18, 4.8);
    const wingL = new THREE.Mesh(wingGeo, solarMat);
    wingL.position.set(-10.5, 8.2, 0);
    const wingR = new THREE.Mesh(wingGeo, solarMat);
    wingR.position.set(10.5, 8.2, 0);
    const mast = new THREE.Mesh(new THREE.BoxGeometry(26, 0.45, 0.45), metalMat);
    mast.position.set(0, 8.2, 0);
    this.stationGroup.add(mast, wingL, wingR);

    // Comms spire tip beacon
    const spireBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.65, 10, 8), beaconMat);
    spireBeacon.position.y = 12.2;
    this.stationGroup.add(spireBeacon);
    this.orbitalGroup.add(this.stationGroup);

    // InstancedMesh asteroid belt
    const count = this.isMobile ? 64 : 110;
    const astGeo = new THREE.DodecahedronGeometry(1.0, 1);
    const posAttr = astGeo.getAttribute('position');
    for (let i = 0; i < posAttr.count; i++) {
      const vx = posAttr.getX(i);
      const vy = posAttr.getY(i);
      const vz = posAttr.getZ(i);
      const jitter = 0.78 + Math.abs(Math.sin(vx * 3.1 + vy * 2.7 + vz * 4.3)) * 0.42;
      posAttr.setXYZ(i, vx * jitter, vy * jitter, vz * jitter);
    }
    astGeo.computeVertexNormals();

    const stoneTex = getProceduralTextureSet('stone');
    const astMat = new THREE.MeshStandardMaterial({
      color: '#6b7280',
      map: stoneTex.map,
      bumpMap: stoneTex.bumpMap,
      bumpScale: 0.08,
      roughness: 0.9,
      metalness: 0.14,
    });
    const inst = new THREE.InstancedMesh(astGeo, astMat, count);
    inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const rng = makeRng(4207);
    for (let i = 0; i < count; i++) {
      this.asteroids.push({
        angle: rng() * Math.PI * 2,
        radius: 34 + rng() * 98,
        y: (rng() - 0.5) * 44,
        orbitSpeed: 0.015 + rng() * 0.04,
        spinX: (rng() - 0.5) * 0.5,
        spinY: (rng() - 0.5) * 0.5,
        scaleX: 0.9 + rng() * 3.8,
        scaleY: 0.7 + rng() * 2.9,
        scaleZ: 0.9 + rng() * 3.6,
      });
    }
    this.asteroidMesh = inst;
    this.orbitalGroup.add(inst);
  }

  private clearScenarioMeshes(): void {
    for (const d of this.ownedDisposables) {
      d.dispose();
    }
    this.ownedDisposables = [];
    this.sceneGroup.clear();
    this.oceanMesh = null;
    this.oceanUniforms = null;
    this.pineFoliage = null;
    this.treeData = [];
    this.lighthouseBeam = null;
    this.launchpadRing = null;
    this.runicMatList = [];
    this.buoyList = [];
    this.boostPadMeshes = [];
    this.boostPads = [];
  }

  private track<T extends { dispose(): void }>(obj: T): T {
    this.ownedDisposables.push(obj);
    return obj;
  }

  buildScenario(scenario: ScenarioBlueprint, atmosphere: AtmosphereState): void {
    this.clearScenarioMeshes();
    this.scenarioId = scenario.id;
    this.biome = scenario.biome;
    this.waterEnabled = scenario.waterEnabled;
    this.spaceAltitude = scenario.id === 'sc_orbital_sector' ? 0 : 54;
    this.accentLight.intensity = 0;

    if (scenario.biome === 'orbital_space') {
      this.stationGroup.position.set(0, 18, -38);
      this.stationGroup.scale.setScalar(1.0);
      this.buildOrbitalGates();
      this.orbitalGroup.visible = true;
    } else {
      this.stationGroup.position.set(14, 78, -54);
      this.stationGroup.scale.setScalar(0.85);
      this.buildTerrain(scenario);
      if (scenario.waterEnabled) {
        this.buildOcean(scenario, atmosphere);
      }
      if (scenario.biome === 'valley_coast') {
        this.buildValleyCoastProps(scenario.terrainSeed);
      } else if (scenario.biome === 'neon_alpine') {
        this.buildNeonAlpineProps(scenario.terrainSeed);
      } else if (scenario.biome === 'storm_archipelago') {
        this.buildStormArchipelagoProps(scenario.terrainSeed);
      } else {
        this.buildGenericBiomeProps(scenario.terrainSeed);
      }
    }

    this.applyAtmosphere(atmosphere, 0, this.biome === 'orbital_space' ? 100 : 0);
  }

  private buildTerrain(scenario: ScenarioBlueprint): void {
    const size = Math.max(180, scenario.size);
    const segs = this.isMobile ? 84 : 128;
    const geo = this.track(new THREE.PlaneGeometry(size, size, segs, segs));
    geo.rotateX(-Math.PI * 0.5);

    const pos = geo.getAttribute('position');
    const colors = new Float32Array(pos.count * 3);

    const cSand = new THREE.Color('#d9be8c');
    const cWetSand = new THREE.Color('#8e7a5c');
    const cGrass = new THREE.Color('#3f7d42');
    const cMeadow = new THREE.Color('#5a9848');
    const cRock = new THREE.Color('#55606e');
    const cSnow = new THREE.Color('#dce9f5');
    const cBasalt = new THREE.Color('#272b34');
    const cMoss = new THREE.Color('#2e5245');
    const cLava = new THREE.Color('#ff5a1f');
    const cAsphalt = new THREE.Color('#141c2b');
    const cPlaza = new THREE.Color('#8b8378');
    const cPad = new THREE.Color('#243044');
    const tmp = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = sampleTerrainHeight(scenario.id, x, z);
      pos.setY(i, h);
      const [, ny] = sampleTerrainNormal(scenario.id, x, z);
      const slope = 1 - ny;

      if (scenario.biome === 'neon_alpine') {
        const rx = x / 46;
        const rz = z / 60;
        const ellipseDist = Math.abs(Math.sqrt(rx * rx + rz * rz) - 1);
        if (ellipseDist < 0.088) {
          tmp.copy(cAsphalt);
          if (ellipseDist > 0.072) {
            tmp.set(x > 0 ? '#06b6d4' : '#f59e0b');
          }
        } else {
          lerpColor(tmp, cRock, cSnow, smoothstep(5, 16, h));
          if (slope > 0.28) lerpColor(tmp, tmp, cRock, 0.7);
          else if (h < 5.2) lerpColor(tmp, cMoss, tmp, smoothstep(3.2, 5.2, h));
        }
      } else if (scenario.biome === 'storm_archipelago') {
        lerpColor(tmp, cBasalt, cMoss, smoothstep(0.6, 5.2, h));
        if (slope > 0.26) lerpColor(tmp, tmp, cBasalt, 0.8);
        const lavaDist = Math.hypot(x - 42, z + 38);
        const crackNoise = Math.sin(x * 0.45 + z * 0.32) * Math.cos(z * 0.5 - x * 0.28);
        if (lavaDist < 12 && h > 4.5 && crackNoise > 0.35) {
          lerpColor(tmp, tmp, cLava, smoothstep(0.35, 0.75, crackNoise));
        } else if (lavaDist < 6.5 && h > 13.5) {
          tmp.copy(cLava);
        }
      } else {
        // sc_vale_coast rich splatting
        if (h < -0.6) {
          lerpColor(tmp, cWetSand, cSand, smoothstep(-3.0, -0.5, h));
        } else if (h < 1.8) {
          lerpColor(tmp, cSand, cGrass, smoothstep(0.2, 1.8, h));
        } else {
          const patch = Math.sin(x * 0.075) * Math.cos(z * 0.068) * 0.5 + 0.5;
          lerpColor(tmp, cGrass, cMeadow, patch * 0.65);
        }
        // Cliff rocks by slope
        if (slope > 0.22) {
          lerpColor(tmp, tmp, cRock, smoothstep(0.22, 0.48, slope));
        }
        // Alpine snow on Dragon Peak & western heights
        if (h > 13.5) {
          lerpColor(tmp, tmp, cSnow, smoothstep(13.5, 22.0, h) * (1 - slope * 0.65));
        }
        // Solar Plaza cobble tint around (0, 4)
        const plazaD = Math.hypot(x, z - 4);
        if (plazaD < 12.5) {
          lerpColor(tmp, tmp, cPlaza, 1 - smoothstep(8.0, 12.5, plazaD));
        }
        // Launchpad dark titanium pad around (-30, 18)
        const padD = Math.hypot(x + 30, z - 18);
        if (padD < 10.5) {
          lerpColor(tmp, tmp, cPad, 1 - smoothstep(6.5, 10.5, padD));
        }
      }

      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const terrainTex = getProceduralTextureSet('terrain');
    const repeat = Math.round(size / 26);
    const mapClone = this.track(terrainTex.map.clone());
    const bumpClone = this.track(terrainTex.bumpMap.clone());
    const roughClone = this.track(terrainTex.roughnessMap.clone());
    mapClone.repeat.set(repeat, repeat);
    bumpClone.repeat.set(repeat, repeat);
    roughClone.repeat.set(repeat, repeat);
    mapClone.needsUpdate = true;
    bumpClone.needsUpdate = true;
    roughClone.needsUpdate = true;

    const mat = this.track(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        map: mapClone,
        bumpMap: bumpClone,
        bumpScale: 0.14,
        roughnessMap: roughClone,
        roughness: 0.88,
        metalness: 0.04,
      }),
    );

    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    this.sceneGroup.add(mesh);
  }

  private buildOcean(scenario: ScenarioBlueprint, atmosphere: AtmosphereState): void {
    const size = Math.max(360, scenario.size * 1.9);
    const segs = this.isMobile ? 76 : 112;
    const geo = this.track(new THREE.PlaneGeometry(size, size, segs, segs));
    geo.rotateX(-Math.PI * 0.5);

    const pos = geo.getAttribute('position');
    const depths = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const ground = sampleTerrainHeight(scenario.id, x, z);
      depths[i] = Math.max(0, -ground);
    }
    geo.setAttribute('aDepth', new THREE.BufferAttribute(depths, 1));

    this.oceanUniforms = {
      uTime: { value: 0 },
      uRoughness: { value: atmosphere.seaRoughness },
      uShallowColor: { value: new THREE.Color('#0ea5b7') },
      uDeepColor: { value: new THREE.Color('#072a57') },
      uSkyColor: { value: new THREE.Color(atmosphere.skyHorizon) },
      uSunDir: { value: new THREE.Vector3(0.5, 0.35, 0.75).normalize() },
      uSunColor: { value: new THREE.Color(atmosphere.sunColor) },
      uFogColor: { value: new THREE.Color(atmosphere.fogColor) },
      uFogDensity: { value: atmosphere.fogDensity },
      uStorm: { value: atmosphere.stormIntensity },
    };

    const mat = this.track(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: true,
        uniforms: this.oceanUniforms,
        vertexShader: /* glsl */ `
          attribute float aDepth;
          uniform float uTime;
          uniform float uRoughness;
          varying vec3 vWorldPos;
          varying vec3 vNormalW;
          varying float vDepth;
          varying float vWaveHeight;

          void main() {
            vec4 worldBase = modelMatrix * vec4(position, 1.0);
            float x = worldBase.x;
            float z = worldBase.z;
            float amp = 0.25 + uRoughness * 1.1;

            // EXACT parity with TerrainHeightfield.sampleWaterHeight()
            float w1 = sin(x * 0.14 + uTime * 1.35) * amp * 0.55;
            float w2 = cos(z * 0.11 - uTime * 1.05 + x * 0.04) * amp * 0.45;
            float w3 = sin((x - z) * 0.27 + uTime * 2.1) * amp * 0.18;
            float h = w1 + w2 + w3;

            float dHdx =
              cos(x * 0.14 + uTime * 1.35) * 0.14 * amp * 0.55 -
              sin(z * 0.11 - uTime * 1.05 + x * 0.04) * 0.04 * amp * 0.45 +
              cos((x - z) * 0.27 + uTime * 2.1) * 0.27 * amp * 0.18;
            float dHdz =
              -sin(z * 0.11 - uTime * 1.05 + x * 0.04) * 0.11 * amp * 0.45 -
              cos((x - z) * 0.27 + uTime * 2.1) * 0.27 * amp * 0.18;

            vec3 n = normalize(vec3(-dHdx, 1.0, -dHdz));
            vec3 displaced = vec3(position.x, position.y + h, position.z);
            vec4 wp = modelMatrix * vec4(displaced, 1.0);
            vWorldPos = wp.xyz;
            vNormalW = n;
            vDepth = aDepth;
            vWaveHeight = h;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform float uRoughness;
          uniform vec3 uShallowColor;
          uniform vec3 uDeepColor;
          uniform vec3 uSkyColor;
          uniform vec3 uSunDir;
          uniform vec3 uSunColor;
          uniform vec3 uFogColor;
          uniform float uFogDensity;
          uniform float uStorm;
          varying vec3 vWorldPos;
          varying vec3 vNormalW;
          varying float vDepth;
          varying float vWaveHeight;

          void main() {
            vec3 viewDir = normalize(cameraPosition - vWorldPos);
            // Animated micro-ripple normal perturbation
            float microX = cos(vWorldPos.x * 1.65 + uTime * 2.2) * sin(vWorldPos.z * 1.25 - uTime * 1.5);
            float microZ = sin(vWorldPos.z * 1.9 - uTime * 2.4) * cos(vWorldPos.x * 1.3 + uTime * 1.7);
            vec3 n = normalize(vNormalW + vec3(microX, 0.0, microZ) * (0.045 + uRoughness * 0.065));

            float depthBlend = clamp(vDepth / 7.5, 0.0, 1.0);
            vec3 waterCol = mix(uShallowColor, uDeepColor, pow(depthBlend, 0.72));

            // Fresnel sky reflection
            float fresnel = pow(1.0 - max(dot(n, viewDir), 0.0), 3.6);
            waterCol = mix(waterCol, uSkyColor * 0.92, clamp(fresnel * 0.85, 0.0, 0.82));

            // Crisp solar specular sparkle
            vec3 halfVec = normalize(normalize(uSunDir) + viewDir);
            float spec = pow(max(dot(n, halfVec), 0.0), 120.0);
            float sheen = pow(max(dot(n, halfVec), 0.0), 18.0) * 0.16;
            waterCol += uSunColor * (spec * 1.9 + sheen);

            // Crest foam & shoreline foam band
            float crest = smoothstep(0.28 + uRoughness * 0.35, 0.65 + uRoughness * 0.55, vWaveHeight);
            float shoreFoam = (1.0 - smoothstep(0.0, 1.4, vDepth)) * (0.65 + 0.35 * sin(vWorldPos.x * 1.2 + uTime * 3.0));
            float foam = clamp(crest * (0.4 + uStorm * 0.45) + shoreFoam * 0.85, 0.0, 1.0);
            waterCol = mix(waterCol, vec3(0.92, 0.97, 1.0), foam * 0.78);

            // Storm electric surface tint
            waterCol = mix(waterCol, waterCol * vec3(0.62, 0.92, 1.1), uStorm * 0.35);

            // Exponential fog parity with THREE.FogExp2
            float dist = length(cameraPosition - vWorldPos);
            float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
            vec3 finalCol = mix(waterCol, uFogColor, clamp(fogFactor, 0.0, 1.0));

            float alpha = clamp(0.76 + depthBlend * 0.22 + foam * 0.12, 0.0, 0.98);
            gl_FragColor = vec4(finalCol, alpha);
          }
        `,
      }),
    );

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = 0;
    this.oceanMesh = mesh;
    this.sceneGroup.add(mesh);
  }

  private addPineForest(positions: TreeInstanceData[], snowTip = false): void {
    if (positions.length === 0) return;
    this.treeData = positions;

    const trunkGeo = this.track(new THREE.CylinderGeometry(0.22, 0.38, 2.2, 6));
    trunkGeo.translate(0, 1.0, 0);
    const woodTex = getProceduralTextureSet('wood');
    const trunkMat = this.track(
      new THREE.MeshStandardMaterial({
        color: '#5a3a22',
        map: woodTex.map,
        roughness: 0.92,
      }),
    );

    const crownGeo = this.track(createPineCrownGeometry());
    const crownMat = this.track(
      new THREE.MeshStandardMaterial({
        color: snowTip ? '#476b72' : '#245c38',
        roughness: 0.78,
        metalness: 0.02,
      }),
    );

    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, positions.length);
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, positions.length);
    trunks.castShadow = !this.isMobile;
    crowns.castShadow = !this.isMobile;
    crowns.receiveShadow = true;
    crowns.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const col = new THREE.Color();
    positions.forEach((t, i) => {
      this.dummy.position.set(t.x, t.y - 0.15, t.z);
      this.dummy.rotation.set(0, t.rotY, 0);
      this.dummy.scale.setScalar(t.scale);
      this.dummy.updateMatrix();
      trunks.setMatrixAt(i, this.dummy.matrix);
      crowns.setMatrixAt(i, this.dummy.matrix);

      col.set(snowTip ? '#5c828f' : i % 3 === 0 ? '#1f5434' : i % 3 === 1 ? '#2b6b3e' : '#3a7a42');
      if (snowTip && i % 2 === 0) col.lerp(new THREE.Color('#dbeafe'), 0.42);
      crowns.setColorAt(i, col);
    });
    trunks.instanceMatrix.needsUpdate = true;
    crowns.instanceMatrix.needsUpdate = true;
    if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;

    this.pineFoliage = crowns;
    this.sceneGroup.add(trunks, crowns);
  }

  private addBoulders(coords: Array<{ x: number; y: number; z: number; s: number; rx: number; ry: number }>, color = '#5b6572'): void {
    if (coords.length === 0) return;
    const geo = this.track(new THREE.DodecahedronGeometry(1.0, 0));
    const stoneTex = getProceduralTextureSet('stone');
    const mat = this.track(
      new THREE.MeshStandardMaterial({
        color,
        map: stoneTex.map,
        bumpMap: stoneTex.bumpMap,
        bumpScale: 0.08,
        roughness: 0.9,
      }),
    );
    const mesh = new THREE.InstancedMesh(geo, mat, coords.length);
    mesh.castShadow = !this.isMobile;
    mesh.receiveShadow = true;
    coords.forEach((b, i) => {
      this.dummy.position.set(b.x, b.y + b.s * 0.25, b.z);
      this.dummy.rotation.set(b.rx, b.ry, 0);
      this.dummy.scale.set(b.s * 1.15, b.s * 0.78, b.s * 0.98);
      this.dummy.updateMatrix();
      mesh.setMatrixAt(i, this.dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    this.sceneGroup.add(mesh);
  }

  private buildValleyCoastProps(seed: number): void {
    const rng = makeRng(seed);
    const trees: TreeInstanceData[] = [];
    for (let i = 0; i < (this.isMobile ? 65 : 115); i++) {
      const x = (rng() - 0.5) * 190;
      const z = (rng() - 0.5) * 190;
      // Keep plaza, camp, launchpad, and harbor clear
      if (Math.hypot(x, z - 4) < 18) continue;
      if (Math.hypot(x + 8, z + 34) < 15) continue;
      if (Math.hypot(x + 30, z - 18) < 15) continue;
      if (x > 20 && z > 8 && z < 38) continue;
      const h = sampleTerrainHeight(this.scenarioId, x, z);
      if (h < 1.8 || h > 16) continue;
      trees.push({ x, y: h, z, scale: 0.78 + rng() * 0.75, rotY: rng() * Math.PI * 2, phase: rng() * Math.PI * 2 });
    }
    this.addPineForest(trees, false);

    // Faceted coastal & cliff boulders
    const boulders: Array<{ x: number; y: number; z: number; s: number; rx: number; ry: number }> = [];
    for (let i = 0; i < 42; i++) {
      const x = (rng() - 0.5) * 180;
      const z = (rng() - 0.5) * 180;
      if (Math.hypot(x, z - 4) < 14 || Math.hypot(x + 30, z - 18) < 12) continue;
      const h = sampleTerrainHeight(this.scenarioId, x, z);
      if (h < -0.5) continue;
      boulders.push({ x, y: h, z, s: 0.8 + rng() * 2.2, rx: rng() * 2, ry: rng() * 3 });
    }
    this.addBoulders(boulders, '#5d6776');

    // Solar Plaza ornate compass ring & 4 glowing runic monoliths
    const plazaY = sampleTerrainHeight(this.scenarioId, 0, 4);
    const stoneMat = this.track(
      new THREE.MeshStandardMaterial({
        color: '#6e7684',
        map: getProceduralTextureSet('stone').map,
        bumpMap: getProceduralTextureSet('stone').bumpMap,
        bumpScale: 0.06,
        roughness: 0.82,
      }),
    );
    const runeMat = this.track(
      new THREE.MeshStandardMaterial({
        color: '#1e293b',
        map: getProceduralTextureSet('runes').map,
        emissive: new THREE.Color('#38bdf8'),
        emissiveIntensity: 0.85,
        roughness: 0.25,
        metalness: 0.6,
      }),
    );
    runeMat.userData.baseEmissive = 0.85;
    this.runicMatList.push(runeMat);

    const plazaRing = new THREE.Mesh(this.track(new THREE.RingGeometry(8.5, 9.25, 48)), runeMat);
    plazaRing.rotation.x = -Math.PI * 0.5;
    plazaRing.position.set(0, plazaY + 0.08, 4);
    this.sceneGroup.add(plazaRing);

    const monolithGeo = this.track(new THREE.BoxGeometry(1.1, 4.4, 0.72));
    const bandGeo = this.track(new THREE.BoxGeometry(1.18, 0.24, 0.8));
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
      const mx = Math.cos(a) * 10.6;
      const mz = 4 + Math.sin(a) * 10.6;
      const mono = new THREE.Mesh(monolithGeo, stoneMat);
      mono.position.set(mx, plazaY + 2.1, mz);
      mono.rotation.y = -a;
      mono.castShadow = true;
      const band = new THREE.Mesh(bandGeo, runeMat);
      band.position.y = 0.8;
      mono.add(band);
      this.sceneGroup.add(mono);
    }

    // Coastal Harbor Pier + warm glowing lantern posts + bobbing buoys
    const woodMat = this.track(
      new THREE.MeshStandardMaterial({
        color: '#734a2c',
        map: getProceduralTextureSet('wood').map,
        bumpMap: getProceduralTextureSet('wood').bumpMap,
        bumpScale: 0.06,
        roughness: 0.86,
      }),
    );
    const lanternMat = this.track(
      new THREE.MeshStandardMaterial({
        color: '#fef3c7',
        emissive: new THREE.Color('#f59e0b'),
        emissiveIntensity: 3.1,
        roughness: 0.2,
      }),
    );
    const pier = new THREE.Group();
    const deck = new THREE.Mesh(this.track(new THREE.BoxGeometry(20, 0.45, 5.2)), woodMat);
    deck.position.set(31, 1.35, 22);
    deck.receiveShadow = true;
    deck.castShadow = true;
    pier.add(deck);

    const pilingGeo = this.track(new THREE.CylinderGeometry(0.28, 0.34, 7.6, 8));
    const lampPostGeo = this.track(new THREE.CylinderGeometry(0.08, 0.1, 2.7, 6));
    const lampOrbGeo = this.track(new THREE.SphereGeometry(0.28, 10, 8));
    for (let px = 22; px <= 40; px += 4.5) {
      for (const pz of [19.8, 24.2]) {
        const piling = new THREE.Mesh(pilingGeo, woodMat);
        piling.position.set(px, -2.1, pz);
        pier.add(piling);
        if (px === 22 || px === 31 || px === 40) {
          const post = new THREE.Mesh(lampPostGeo, woodMat);
          post.position.set(px, 2.7, pz);
          const orb = new THREE.Mesh(lampOrbGeo, lanternMat);
          orb.position.set(px, 4.1, pz);
          pier.add(post, orb);
        }
      }
    }
    this.accentLight.position.set(33, 4.5, 22);
    this.accentLight.color.set('#f59e0b');
    this.accentLight.intensity = 2.6;
    this.sceneGroup.add(pier);

    // Harbor marker buoys
    const buoyGeo = this.track(new THREE.CylinderGeometry(0.42, 0.56, 1.1, 8));
    const buoyBeacon = this.track(new THREE.SphereGeometry(0.18, 8, 8));
    for (const [bx, bz] of [
      [48, 15],
      [49, 29],
    ]) {
      const buoy = new THREE.Mesh(buoyGeo, stoneMat);
      const glow = new THREE.Mesh(buoyBeacon, lanternMat);
      glow.position.y = 0.85;
      buoy.add(glow);
      buoy.position.set(bx, 0, bz);
      this.sceneGroup.add(buoy);
      this.buoyList.push({ obj: buoy, baseX: bx, baseZ: bz, phase: bx * 0.3 });
    }

    // Starfighter Launchpad (-30, 5.0, 18) with pulsing beacon ring
    const padY = sampleTerrainHeight(this.scenarioId, -30, 18);
    const padMat = this.track(
      new THREE.MeshStandardMaterial({
        color: '#253145',
        map: getProceduralTextureSet('brushed_metal').map,
        metalness: 0.72,
        roughness: 0.36,
      }),
    );
    const padBase = new THREE.Mesh(this.track(new THREE.CylinderGeometry(8.2, 9.4, 0.65, 8)), padMat);
    padBase.position.set(-30, padY + 0.25, 18);
    padBase.receiveShadow = true;
    this.sceneGroup.add(padBase);

    const ringMat = this.track(
      new THREE.MeshStandardMaterial({
        color: '#38bdf8',
        emissive: new THREE.Color('#0ea5e9'),
        emissiveIntensity: 1.2,
        roughness: 0.2,
      }),
    );
    ringMat.userData.baseEmissive = 1.2;
    this.runicMatList.push(ringMat);
    const padRing = new THREE.Mesh(this.track(new THREE.TorusGeometry(6.8, 0.22, 10, 48)), ringMat);
    padRing.rotation.x = Math.PI * 0.5;
    padRing.position.set(-30, padY + 0.65, 18);
    this.launchpadRing = padRing;
    this.sceneGroup.add(padRing);

    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
      const pylon = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.18, 0.36, 4.6, 6)), padMat);
      pylon.position.set(-30 + Math.cos(a) * 8.6, padY + 2.3, 18 + Math.sin(a) * 8.6);
      pylon.rotation.z = -Math.cos(a) * 0.22;
      pylon.rotation.x = Math.sin(a) * 0.22;
      const tip = new THREE.Mesh(lampOrbGeo, ringMat);
      tip.position.y = 2.4;
      pylon.add(tip);
      this.sceneGroup.add(pylon);
    }

    // Orc Camp (-8, 4.4, -34) spiky wooden palisade & war campfire
    const stakeGeo = this.track(new THREE.ConeGeometry(0.32, 3.2, 5));
    const stakes = new THREE.InstancedMesh(stakeGeo, woodMat, 14);
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 1.6 - Math.PI * 0.3;
      const sx = -8 + Math.cos(a) * 11.5;
      const sz = -34 + Math.sin(a) * 11.5;
      this.dummy.position.set(sx, sampleTerrainHeight(this.scenarioId, sx, sz) + 1.4, sz);
      this.dummy.rotation.set((rng() - 0.5) * 0.25, a, (rng() - 0.5) * 0.25);
      this.dummy.scale.setScalar(0.9 + rng() * 0.35);
      this.dummy.updateMatrix();
      stakes.setMatrixAt(i, this.dummy.matrix);
    }
    stakes.instanceMatrix.needsUpdate = true;
    this.sceneGroup.add(stakes);

    const emberMat = this.track(
      new THREE.MeshStandardMaterial({
        color: '#ffedd5',
        emissive: new THREE.Color('#f97316'),
        emissiveIntensity: 3.4,
      }),
    );
    const campY = sampleTerrainHeight(this.scenarioId, -8, -34);
    const fireCone = new THREE.Mesh(this.track(new THREE.ConeGeometry(0.9, 1.9, 7)), emberMat);
    fireCone.position.set(-8, campY + 0.9, -34);
    this.sceneGroup.add(fireCone);
  }

  private buildNeonAlpineProps(seed: number): void {
    const rng = makeRng(seed);
    const trees: TreeInstanceData[] = [];
    for (let i = 0; i < (this.isMobile ? 60 : 105); i++) {
      const x = (rng() - 0.5) * 200;
      const z = (rng() - 0.5) * 200;
      const rx = x / 46;
      const rz = z / 60;
      const ellipseDist = Math.abs(Math.sqrt(rx * rx + rz * rz) - 1);
      if (ellipseDist < 0.22) continue;
      const h = sampleTerrainHeight(this.scenarioId, x, z);
      if (h > 22) continue;
      trees.push({ x, y: h, z, scale: 0.85 + rng() * 0.8, rotY: rng() * Math.PI * 2, phase: rng() * Math.PI * 2 });
    }
    this.addPineForest(trees, true);

    // Track neon edge tubes hugging terrain oval
    const outerPts: THREE.Vector3[] = [];
    const innerPts: THREE.Vector3[] = [];
    const steps = 64;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const ox = Math.cos(a) * 51.2;
      const oz = Math.sin(a) * 65.2;
      const ix = Math.cos(a) * 40.8;
      const iz = Math.sin(a) * 54.8;
      outerPts.push(new THREE.Vector3(ox, sampleTerrainHeight(this.scenarioId, ox, oz) + 0.35, oz));
      innerPts.push(new THREE.Vector3(ix, sampleTerrainHeight(this.scenarioId, ix, iz) + 0.35, iz));
    }

    const cyanMat = this.track(
      new THREE.MeshStandardMaterial({
        color: '#22d3ee',
        emissive: new THREE.Color('#06b6d4'),
        emissiveIntensity: 1.35,
      }),
    );
    cyanMat.userData.baseEmissive = 1.35;
    const amberMat = this.track(
      new THREE.MeshStandardMaterial({
        color: '#fbbf24',
        emissive: new THREE.Color('#f59e0b'),
        emissiveIntensity: 1.35,
      }),
    );
    amberMat.userData.baseEmissive = 1.35;
    const carbonMat = this.track(
      new THREE.MeshStandardMaterial({
        color: '#1e293b',
        map: getProceduralTextureSet('carbon').map,
        metalness: 0.78,
        roughness: 0.25,
      }),
    );
    this.runicMatList.push(cyanMat, amberMat);

    const outerCurve = new THREE.CatmullRomCurve3(outerPts, true);
    const innerCurve = new THREE.CatmullRomCurve3(innerPts, true);
    this.sceneGroup.add(new THREE.Mesh(this.track(new THREE.TubeGeometry(outerCurve, 96, 0.24, 6, true)), cyanMat));
    this.sceneGroup.add(new THREE.Mesh(this.track(new THREE.TubeGeometry(innerCurve, 96, 0.24, 6, true)), amberMat));

    // 8 Neon Track Arches + 6 Glowing Boost Pads
    const archGeo = this.track(new THREE.TorusGeometry(6.6, 0.42, 8, 28, Math.PI));
    const archStripGeo = this.track(new THREE.TorusGeometry(6.2, 0.16, 6, 28, Math.PI));
    const padGeo = this.track(new THREE.PlaneGeometry(4.6, 6.2));
    padGeo.rotateX(-Math.PI * 0.5);

    for (let i = 0; i < 8; i++) {
      const t = (i / 8) * Math.PI * 2;
      const cx = Math.cos(t) * 46;
      const cz = Math.sin(t) * 60;
      const cy = sampleTerrainHeight(this.scenarioId, cx, cz);
      const tx = -Math.sin(t) * 46;
      const tz = Math.cos(t) * 60;
      const len = Math.hypot(tx, tz) || 1;
      const dx = tx / len;
      const dz = tz / len;
      const yaw = Math.atan2(dx, dz);

      const arch = new THREE.Mesh(archGeo, carbonMat);
      arch.position.set(cx, cy, cz);
      arch.rotation.y = yaw;
      const strip = new THREE.Mesh(archStripGeo, i % 2 === 0 ? cyanMat : amberMat);
      arch.add(strip);
      this.sceneGroup.add(arch);

      if (i % 4 !== 1) {
        const padMat = this.track(
          new THREE.MeshBasicMaterial({
            color: i % 2 === 0 ? '#22d3ee' : '#fbbf24',
            transparent: true,
            opacity: 0.78,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }),
        );
        const pad = new THREE.Mesh(padGeo, padMat);
        pad.position.set(cx, cy + 0.14, cz);
        pad.rotation.y = yaw;
        this.boostPadMeshes.push(pad);
        this.sceneGroup.add(pad);
        this.boostPads.push({ x: cx, z: cz, radius: 5.5, dirX: dx, dirZ: dz });
      }
    }
  }

  private buildStormArchipelagoProps(seed: number): void {
    const rng = makeRng(seed);
    // Storm-bent coastal pines on islands
    const trees: TreeInstanceData[] = [];
    for (let i = 0; i < 45; i++) {
      const x = (rng() - 0.5) * 160;
      const z = (rng() - 0.5) * 160;
      const h = sampleTerrainHeight(this.scenarioId, x, z);
      if (h < 2.2 || Math.hypot(x - 42, z + 38) < 13 || Math.hypot(x + 34, z + 20) < 6) continue;
      trees.push({ x, y: h, z, scale: 0.7 + rng() * 0.65, rotY: rng() * Math.PI * 2, phase: rng() * Math.PI * 2 });
    }
    this.addPineForest(trees, false);

    // Basalt sea-stacks
    const stacks: Array<{ x: number; y: number; z: number; s: number; rx: number; ry: number }> = [];
    for (let i = 0; i < 24; i++) {
      const x = (rng() - 0.5) * 170;
      const z = (rng() - 0.5) * 170;
      const h = sampleTerrainHeight(this.scenarioId, x, z);
      stacks.push({ x, y: Math.max(-0.8, h), z, s: 1.5 + rng() * 3.4, rx: rng() * 0.5, ry: rng() * 3 });
    }
    this.addBoulders(stacks, '#2f3846');

    // Lighthouse on Lighthouse Island (-34, -20)
    const lhY = sampleTerrainHeight(this.scenarioId, -34, -20);
    const lhGroup = new THREE.Group();
    lhGroup.position.set(-34, lhY - 0.3, -20);
    const stoneMat = this.track(new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.78 }));
    const redMat = this.track(new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.65 }));
    const lanternMat = this.track(
      new THREE.MeshStandardMaterial({
        color: '#fef9c3',
        emissive: new THREE.Color('#fbbf24'),
        emissiveIntensity: 3.6,
      }),
    );
    const towerA = new THREE.Mesh(this.track(new THREE.CylinderGeometry(1.75, 2.5, 4.5, 14)), stoneMat);
    towerA.position.y = 2.25;
    const towerB = new THREE.Mesh(this.track(new THREE.CylinderGeometry(1.42, 1.75, 3.6, 14)), redMat);
    towerB.position.y = 6.3;
    const towerC = new THREE.Mesh(this.track(new THREE.CylinderGeometry(1.18, 1.42, 3.4, 14)), stoneMat);
    towerC.position.y = 9.8;
    const room = new THREE.Mesh(this.track(new THREE.CylinderGeometry(1.15, 1.15, 1.8, 12)), lanternMat);
    room.position.y = 12.4;
    const roof = new THREE.Mesh(this.track(new THREE.ConeGeometry(1.5, 1.8, 12)), redMat);
    roof.position.y = 14.2;
    lhGroup.add(towerA, towerB, towerC, room, roof);

    // Sweeping volumetric light beam
    const beamPivot = new THREE.Group();
    beamPivot.position.y = 12.4;
    const beamGeo = this.track(new THREE.ConeGeometry(6.5, 48, 20, 1, true));
    beamGeo.translate(0, -24, 0);
    beamGeo.rotateX(Math.PI * 0.5);
    const beamMat = this.track(
      new THREE.MeshBasicMaterial({
        color: '#fde68a',
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const beamA = new THREE.Mesh(beamGeo, beamMat);
    const beamB = new THREE.Mesh(beamGeo, beamMat);
    beamB.rotation.y = Math.PI;
    beamPivot.add(beamA, beamB);
    lhGroup.add(beamPivot);
    this.lighthouseBeam = beamPivot;
    this.sceneGroup.add(lhGroup);

    // Volcanic Caldera glow pool & radial cracks at (42, -38)
    const peakY = sampleTerrainHeight(this.scenarioId, 42, -38);
    const lavaMat = this.track(
      new THREE.MeshStandardMaterial({
        color: '#ff9d2e',
        emissive: new THREE.Color('#ff4500'),
        emissiveIntensity: 1.95,
        roughness: 0.3,
      }),
    );
    lavaMat.userData.baseEmissive = 1.95;
    this.runicMatList.push(lavaMat);
    const caldera = new THREE.Mesh(this.track(new THREE.CircleGeometry(5.6, 20)), lavaMat);
    caldera.rotation.x = -Math.PI * 0.5;
    caldera.position.set(42, peakY - 0.1, -38);
    this.sceneGroup.add(caldera);

    this.accentLight.position.set(42, peakY + 4.5, -38);
    this.accentLight.color.set('#ff6a1a');
    this.accentLight.intensity = 3.2;
  }

  private buildOrbitalGates(): void {
    const mat = this.track(
      new THREE.MeshStandardMaterial({
        color: '#22d3ee',
        emissive: new THREE.Color('#0ea5e9'),
        emissiveIntensity: 1.3,
        roughness: 0.2,
      }),
    );
    mat.userData.baseEmissive = 1.3;
    this.runicMatList.push(mat);
    const gateGeo = this.track(new THREE.TorusGeometry(6.2, 0.34, 10, 40));
    const coords: Array<[number, number, number, number]> = [
      [0, 18, -14, 0],
      [-28, 22, -6, 0.5],
      [28, 20, -10, -0.5],
      [0, 26, -64, 0],
      [34, 16, 20, -0.9],
      [-32, 24, 18, 0.85],
    ];
    for (const [x, y, z, ry] of coords) {
      const gate = new THREE.Mesh(gateGeo, mat);
      gate.position.set(x, y, z);
      gate.rotation.y = ry;
      this.sceneGroup.add(gate);
    }
  }

  private buildGenericBiomeProps(seed: number): void {
    const rng = makeRng(seed);
    const trees: TreeInstanceData[] = [];
    for (let i = 0; i < 60; i++) {
      const x = (rng() - 0.5) * 160;
      const z = (rng() - 0.5) * 160;
      const h = sampleTerrainHeight(this.scenarioId, x, z);
      if (h < 2) continue;
      trees.push({ x, y: h, z, scale: 0.8 + rng() * 0.65, rotY: rng() * Math.PI * 2, phase: rng() * Math.PI * 2 });
    }
    this.addPineForest(trees, this.biome === 'frost_citadel');
  }

  private applyAtmosphere(atmosphere: AtmosphereState, time: number, altitude: number): void {
    const sunDir = new THREE.Vector3(
      Math.cos(atmosphere.sunElevation) * Math.sin(atmosphere.sunAzimuth),
      Math.sin(atmosphere.sunElevation),
      Math.cos(atmosphere.sunElevation) * Math.cos(atmosphere.sunAzimuth),
    ).normalize();

    const altSpace =
      this.biome === 'orbital_space'
        ? 1
        : smoothstep(this.spaceAltitude - 24, this.spaceAltitude + 8, altitude);
    const spaceBlend = Math.max(atmosphere.spaceBlend, altSpace);

    this.skyUniforms.uZenith.value.set(atmosphere.skyZenith);
    this.skyUniforms.uHorizon.value.set(atmosphere.skyHorizon);
    this.skyUniforms.uFogColor.value.set(atmosphere.fogColor);
    this.skyUniforms.uSunDir.value.copy(sunDir);
    this.skyUniforms.uSunColor.value.set(atmosphere.sunColor);
    this.skyUniforms.uSunIntensity.value = atmosphere.sunIntensity;
    this.skyUniforms.uTime.value = time;
    this.skyUniforms.uStormIntensity.value = atmosphere.stormIntensity;
    this.skyUniforms.uSpaceBlend.value = spaceBlend;

    this.fog.color.set(atmosphere.fogColor);
    this.fog.density = atmosphere.fogDensity * (1 - spaceBlend * 0.88);

    const flashBoost = this.lightningFlash * 3.8;
    this.keyLight.color.set(atmosphere.sunColor);
    this.keyLight.intensity = atmosphere.sunIntensity + flashBoost;
    this.hemiLight.color.set(atmosphere.ambientColor);
    this.hemiLight.intensity = atmosphere.ambientIntensity + this.lightningFlash * 1.4;

    if (this.oceanUniforms && this.oceanMesh) {
      this.oceanUniforms.uTime.value = time;
      this.oceanUniforms.uRoughness.value = atmosphere.seaRoughness;
      this.oceanUniforms.uSkyColor.value.set(atmosphere.skyHorizon);
      this.oceanUniforms.uSunDir.value.copy(sunDir);
      this.oceanUniforms.uSunColor.value.set(atmosphere.sunColor);
      this.oceanUniforms.uFogColor.value.set(atmosphere.fogColor);
      this.oceanUniforms.uFogDensity.value = this.fog.density;
      this.oceanUniforms.uStorm.value = atmosphere.stormIntensity;
      this.oceanMesh.visible = this.waterEnabled && spaceBlend < 0.96;
    }

    this.orbitalGroup.visible = this.biome === 'orbital_space' || altitude > 26 || spaceBlend > 0.25;
  }

  update(
    time: number,
    dt: number,
    atmosphere: AtmosphereState,
    cameraPos: THREE.Vector3,
    altitude: number,
  ): void {
    const step = Math.min(0.05, Math.max(0, dt));

    // Storm lightning flash cycle
    if (atmosphere.stormIntensity > 0.35) {
      this.lightningTimer -= step;
      if (this.lightningTimer <= 0) {
        this.lightningFlash = 0.85 + Math.random() * 0.3;
        this.lightningTimer = 2.6 + Math.random() * 4.5;
      } else {
        this.lightningFlash = Math.max(0, this.lightningFlash - step * 3.6);
      }
    } else {
      this.lightningFlash = 0;
    }

    this.applyAtmosphere(atmosphere, time, altitude);

    // Keep sky dome centered on camera & snap shadow frustum smoothly to avoid swimming
    this.skyMesh.position.copy(cameraPos);
    const sunDir = this.skyUniforms.uSunDir.value as THREE.Vector3;
    const snapX = Math.round(cameraPos.x / 2) * 2;
    const snapZ = Math.round(cameraPos.z / 2) * 2;
    this.tmpVec.set(snapX, 0, snapZ);
    this.keyLight.target.position.copy(this.tmpVec);
    this.keyLight.position.copy(this.tmpVec).addScaledVector(sunDir, 95);

    // Animate orbital station & planet & asteroids
    if (this.orbitalGroup.visible) {
      if (this.planetMesh) this.planetMesh.rotation.y = time * 0.012;
      if (this.stationRingA) this.stationRingA.rotation.z = time * 0.22;
      if (this.stationRingB) this.stationRingB.rotation.z = -time * 0.31;
      if (this.stationBeaconMat) {
        const blink = Math.sin(time * 4.2) > 0.2;
        this.stationBeaconMat.color.set(blink ? '#22d3ee' : '#0c4a6e');
      }
      if (this.asteroidMesh) {
        const cx = this.stationGroup.position.x;
        const cy = this.stationGroup.position.y;
        const cz = this.stationGroup.position.z;
        for (let i = 0; i < this.asteroids.length; i++) {
          const a = this.asteroids[i];
          const ang = a.angle + time * a.orbitSpeed;
          this.dummy.position.set(cx + Math.cos(ang) * a.radius, cy + a.y, cz + Math.sin(ang) * a.radius);
          this.dummy.rotation.set(time * a.spinX, time * a.spinY, 0);
          this.dummy.scale.set(a.scaleX, a.scaleY, a.scaleZ);
          this.dummy.updateMatrix();
          this.asteroidMesh.setMatrixAt(i, this.dummy.matrix);
        }
        this.asteroidMesh.instanceMatrix.needsUpdate = true;
      }
    }

    // Wind-swaying pine crowns
    if (this.pineFoliage && this.treeData.length > 0) {
      const swayAmp = 0.025 + atmosphere.stormIntensity * 0.065;
      for (let i = 0; i < this.treeData.length; i++) {
        const t = this.treeData[i];
        const swayX = Math.sin(time * 1.4 + t.phase) * swayAmp;
        const swayZ = Math.cos(time * 1.15 + t.phase * 1.3) * swayAmp * 0.8;
        this.dummy.position.set(t.x, t.y - 0.15, t.z);
        this.dummy.rotation.set(swayX, t.rotY, swayZ);
        this.dummy.scale.setScalar(t.scale);
        this.dummy.updateMatrix();
        this.pineFoliage.setMatrixAt(i, this.dummy.matrix);
      }
      this.pineFoliage.instanceMatrix.needsUpdate = true;
    }

    // Pulse runic monoliths, neon arches, launchpad ring, volcanic glow
    const pulse = 0.85 + Math.sin(time * 2.8) * 0.25;
    for (const m of this.runicMatList) {
      const baseEmissive = (m.userData.baseEmissive as number | undefined) ?? 1.1;
      m.emissiveIntensity = Math.min(2.8, baseEmissive * pulse);
    }
    if (this.launchpadRing) {
      this.launchpadRing.scale.setScalar(0.96 + Math.sin(time * 3.1) * 0.04);
    }
    if (this.lighthouseBeam) {
      this.lighthouseBeam.rotation.y = time * 0.72;
    }
    for (const b of this.buoyList) {
      b.obj.position.y = Math.sin(time * 1.6 + b.phase) * 0.35;
      b.obj.rotation.z = Math.cos(time * 1.3 + b.phase) * 0.14;
    }
    for (let i = 0; i < this.boostPadMeshes.length; i++) {
      const mat = this.boostPadMeshes[i].material as THREE.MeshBasicMaterial;
      mat.opacity = 0.52 + (Math.sin(time * 6.0 + i) * 0.5 + 0.5) * 0.38;
    }
  }

  getBoostPads(): BoostPadZone[] {
    return this.boostPads;
  }

  dispose(): void {
    this.clearScenarioMeshes();
    this.orbitalGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m instanceof THREE.MeshStandardMaterial && m.map && !m.map.userData?.sharedCache) {
            m.map.dispose();
          }
          m.dispose();
        }
      }
    });
    this.skyMesh.geometry.dispose();
    (this.skyMesh.material as THREE.Material).dispose();
    this.group.clear();
  }
}
