import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { disposeTextureCache } from './ProceduralTextures';

export type QualityTierSetting = 'auto' | 'desktop' | 'mobile';
export type ResolvedQualityTier = 'desktop' | 'mobile';
export type RenderBackend = 'webgpu' | 'webgl2';

export interface RendererStats {
  drawCalls: number;
  triangles: number;
}

function detectMobileTier(): ResolvedQualityTier {
  if (typeof window === 'undefined') return 'desktop';
  const narrow = window.innerWidth < 820;
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const uaMobile =
    typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  return narrow || (coarse && uaMobile) ? 'mobile' : 'desktop';
}

/**
 * Single shared renderer context used across the main 3D world, Studio 3D turntable,
 * and offscreen thumbnail captures (prevents WebGL context exhaustion on mobile).
 */
export class RendererBootstrap {
  private renderer: THREE.WebGLRenderer | null = null;
  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private outputPass: OutputPass | null = null;
  private pmremGenerator: THREE.PMREMGenerator | null = null;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private envMap: THREE.Texture | null = null;
  private thumbCanvas: HTMLCanvasElement | null = null;
  private container: HTMLElement | null = null;

  private backend: RenderBackend = 'webgl2';
  private qualitySetting: QualityTierSetting = 'auto';
  private qualityTier: ResolvedQualityTier = 'desktop';
  private width = 1280;
  private height = 720;
  private postProcessingActive = false;
  private lastIblKey = '';
  private webGpuDetected = false;

  async init(container: HTMLElement): Promise<RenderBackend> {
    if (this.renderer) {
      if (this.container !== container) {
        container.appendChild(this.renderer.domElement);
        this.container = container;
      }
      this.resize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
      return this.backend;
    }

    this.container = container;
    this.qualityTier = this.qualitySetting === 'auto' ? detectMobileTier() : this.qualitySetting;
    this.width = Math.max(1, container.clientWidth || window.innerWidth || 1280);
    this.height = Math.max(1, container.clientHeight || window.innerHeight || 720);

    // Probe WebGPU gracefully without breaking offline/headless or GLSL ShaderMaterial compatibility.
    this.webGpuDetected = await this.probeWebGpuGracefully();
    if (this.webGpuDetected) {
      console.info(
        '[RendererBootstrap] WebGPU adapter detected; using WebGL2 + EffectComposer pipeline for full ShaderMaterial/UnrealBloomPass parity.',
      );
    }
    this.backend = 'webgl2';

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
      // captureThumbnail() renders synchronously right before ctx.drawImage on the same tick.
      preserveDrawingBuffer: false,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.shadowMap.enabled = true;
    // Three r187 uses PCFShadowMap for soft PCF shadows (PCFSoftShadowMap logs a deprecation warning).
    renderer.shadowMap.type = THREE.PCFShadowMap;

    const pixelRatio = this.getTargetPixelRatio();
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(this.width, this.height, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';

    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    // Procedural IBL generator (zero external HDRI fetches)
    try {
      this.pmremGenerator = new THREE.PMREMGenerator(renderer);
      this.pmremGenerator.compileEquirectangularShader();
      this.updateProceduralIBL('#0c2352', '#f08b4a', '#ffcc8c');
    } catch (err) {
      console.warn('[RendererBootstrap] PMREMGenerator unavailable; continuing without procedural IBL.', err);
    }

    // Attempt EffectComposer + UnrealBloomPass + OutputPass; fall back cleanly on SwiftShader edge cases.
    this.initComposer(renderer, this.width, this.height);

    return this.backend;
  }

  private async probeWebGpuGracefully(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !('gpu' in navigator)) return false;
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter?: () => Promise<unknown> } }).gpu;
    if (!gpu || typeof gpu.requestAdapter !== 'function') return false;
    try {
      const adapter = await gpu.requestAdapter();
      return Boolean(adapter);
    } catch (err) {
      console.warn('[RendererBootstrap] WebGPU probe skipped, falling back to WebGL2.', err);
      return false;
    }
  }

  private initComposer(renderer: THREE.WebGLRenderer, width: number, height: number): void {
    try {
      const dummyScene = new THREE.Scene();
      const dummyCam = new THREE.PerspectiveCamera(60, width / Math.max(1, height), 0.1, 100);
      const renderPass = new RenderPass(dummyScene, dummyCam);
      const bloomPass = new UnrealBloomPass(
        new THREE.Vector2(Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height))),
        0.36,
        0.45,
        0.86,
      );
      const outputPass = new OutputPass();

      const composer = new EffectComposer(renderer);
      composer.setPixelRatio(this.getTargetPixelRatio());
      composer.setSize(width, height);
      composer.addPass(renderPass);
      composer.addPass(bloomPass);
      composer.addPass(outputPass);

      this.renderPass = renderPass;
      this.bloomPass = bloomPass;
      this.outputPass = outputPass;
      this.composer = composer;
      this.postProcessingActive = true;
      this.bloomPass.enabled = this.qualityTier === 'desktop';
    } catch (err) {
      console.warn('[RendererBootstrap] Post-processing fallback to direct WebGL2 render.', err);
      this.composer = null;
      this.renderPass = null;
      this.bloomPass = null;
      this.outputPass = null;
      this.postProcessingActive = false;
    }
  }

  private getTargetPixelRatio(): number {
    const raw = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    return this.qualityTier === 'mobile' ? Math.min(raw, 1.35) : Math.min(raw, 2.0);
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    if (!this.renderer) return;
    const dpr = this.getTargetPixelRatio();
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(this.width, this.height, false);
    if (this.composer) {
      this.composer.setPixelRatio(dpr);
      this.composer.setSize(this.width, this.height);
    }
    if (this.bloomPass) {
      this.bloomPass.resolution.set(this.width, this.height);
    }
  }

  setQualityTier(tier: QualityTierSetting): void {
    this.qualitySetting = tier;
    this.qualityTier = tier === 'auto' ? detectMobileTier() : tier;
    if (this.bloomPass) {
      this.bloomPass.enabled = this.qualityTier === 'desktop';
    }
    if (this.renderer) {
      this.resize(this.width, this.height);
    }
  }

  getQualityTier(): ResolvedQualityTier {
    return this.qualityTier;
  }

  getBackend(): RenderBackend {
    return this.backend;
  }

  getWebGpuDetected(): boolean {
    return this.webGpuDetected;
  }

  getEnvironmentMap(): THREE.Texture | null {
    return this.envMap;
  }

  renderActiveScene(scene: THREE.Scene, camera: THREE.Camera): void {
    if (!this.renderer) return;
    if (!scene.environment && this.envMap && !scene.userData.customEnvironment) {
      scene.environment = this.envMap;
    }

    if (this.postProcessingActive && this.composer && this.renderPass && this.qualityTier === 'desktop') {
      try {
        this.renderPass.scene = scene;
        this.renderPass.camera = camera;
        this.composer.render();
        return;
      } catch (err) {
        console.warn('[RendererBootstrap] EffectComposer failed during frame; switching to direct render.', err);
        this.postProcessingActive = false;
      }
    }

    this.renderer.render(scene, camera);
  }

  /**
   * Renders any scene/camera to a JPEG dataURL using the SAME shared WebGLRenderer context.
   * Restores previous viewport/size/pixelRatio safely.
   */
  captureThumbnail(scene: THREE.Scene, camera: THREE.Camera, width = 320, height = 200): string {
    if (!this.renderer) return '';
    const w = Math.max(64, Math.floor(width));
    const h = Math.max(64, Math.floor(height));

    const prevRatio = this.renderer.getPixelRatio();
    const prevSize = new THREE.Vector2();
    this.renderer.getSize(prevSize);
    const prevEnv = scene.environment;
    if (!scene.environment && this.envMap && !scene.userData.customEnvironment) {
      scene.environment = this.envMap;
    }

    try {
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(w, h, false);
      this.renderer.render(scene, camera);

      if (!this.thumbCanvas) {
        this.thumbCanvas = document.createElement('canvas');
      }
      this.thumbCanvas.width = w;
      this.thumbCanvas.height = h;
      const ctx = this.thumbCanvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(this.renderer.domElement, 0, 0, w, h);
        return this.thumbCanvas.toDataURL('image/jpeg', 0.82);
      }
      return this.renderer.domElement.toDataURL('image/png');
    } catch (err) {
      console.warn('[RendererBootstrap] captureThumbnail failed:', err);
      return '';
    } finally {
      scene.environment = prevEnv;
      this.renderer.setPixelRatio(prevRatio);
      this.renderer.setSize(Math.max(1, prevSize.x), Math.max(1, prevSize.y), false);
    }
  }

  /**
   * Generates a crisp procedural IBL environment map via PMREMGenerator on a tiny gradient sky sphere.
   * Zero external HDRI files.
   */
  updateProceduralIBL(skyZenith: string, skyHorizon: string, sunColor: string): void {
    const key = `${skyZenith}|${skyHorizon}|${sunColor}`;
    if (key === this.lastIblKey || !this.pmremGenerator) return;
    this.lastIblKey = key;

    const iblScene = new THREE.Scene();
    const domeGeo = new THREE.SphereGeometry(20, 24, 16);
    const domeMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {
        uZenith: { value: new THREE.Color(skyZenith) },
        uHorizon: { value: new THREE.Color(skyHorizon) },
        uSun: { value: new THREE.Color(sunColor) },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        uniform vec3 uSun;
        varying vec3 vDir;
        void main() {
          float h = clamp(vDir.y, -1.0, 1.0);
          vec3 ground = uHorizon * 0.28 + vec3(0.05, 0.08, 0.12);
          vec3 sky = mix(uHorizon, uZenith, pow(max(h, 0.0), 0.55));
          vec3 col = h >= 0.0 ? sky : mix(uHorizon * 0.72, ground, min(1.0, -h * 2.2));
          float sunDot = max(dot(normalize(vDir), normalize(vec3(0.55, 0.42, 0.65))), 0.0);
          col += uSun * (pow(sunDot, 24.0) * 1.6 + pow(sunDot, 160.0) * 3.0);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const dome = new THREE.Mesh(domeGeo, domeMat);
    iblScene.add(dome);

    // Subtle soft key bounce card for glossy metallic silhouettes
    const cardGeo = new THREE.PlaneGeometry(10, 10);
    const cardMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(sunColor).multiplyScalar(1.35) });
    const card = new THREE.Mesh(cardGeo, cardMat);
    card.position.set(10, 8, 10);
    card.lookAt(0, 0, 0);
    iblScene.add(card);

    try {
      const nextRt = this.pmremGenerator.fromScene(iblScene, 0.035);
      if (this.envRenderTarget) {
        this.envRenderTarget.dispose();
      }
      this.envRenderTarget = nextRt;
      this.envMap = nextRt.texture;
    } catch (err) {
      console.warn('[RendererBootstrap] Failed updating procedural IBL:', err);
    } finally {
      domeGeo.dispose();
      domeMat.dispose();
      cardGeo.dispose();
      cardMat.dispose();
    }
  }

  getStats(): RendererStats {
    if (!this.renderer) return { drawCalls: 0, triangles: 0 };
    return {
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
    };
  }

  dispose(): void {
    this.renderPass?.dispose?.();
    this.bloomPass?.dispose();
    this.outputPass?.dispose();
    this.composer?.dispose();
    this.envRenderTarget?.dispose();
    this.pmremGenerator?.dispose();
    disposeTextureCache();
    if (this.renderer) {
      this.renderer.domElement.remove();
      try {
        this.renderer.forceContextLoss?.();
      } catch {
        // Ignore context loss errors on detached or software WebGL contexts.
      }
      this.renderer.dispose();
    }
    this.composer = null;
    this.renderPass = null;
    this.bloomPass = null;
    this.outputPass = null;
    this.envRenderTarget = null;
    this.envMap = null;
    this.pmremGenerator = null;
    this.renderer = null;
    this.thumbCanvas = null;
    this.container = null;
    this.lastIblKey = '';
  }
}
