import {
  Camera, HalfFloatType, LinearFilter, NoBlending,
  AdditiveBlending, Scene, ShaderMaterial, Vector2, WebGLRenderer, WebGLRenderTarget,
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

export class Post {
  private scene: WebGLRenderTarget;
  private down: WebGLRenderTarget[] = [];
  private readonly quad = new FullScreenQuad();
  private readonly prefilter: ShaderMaterial;
  private readonly downMat: ShaderMaterial;
  private readonly upMat: ShaderMaterial;
  private readonly finalMat: ShaderMaterial;
  bloom = true;
  bloomStrength = 0.09;
  grain = 0.022;
  vignette = 0.22;
  exposure = 1.0;

  static supported(renderer: WebGLRenderer) {
    return renderer.capabilities.isWebGL2 && (renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float'));
  }

  constructor(private readonly renderer: WebGLRenderer, samples = 4) {
    this.scene = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples, depthBuffer: true, minFilter: LinearFilter, magFilter: LinearFilter });
    for (let i = 0; i < 5; i++) this.down.push(new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter }));

    this.prefilter = new ShaderMaterial({
      uniforms: { tMap: { value: null }, texel: { value: new Vector2() }, threshold: { value: 1.05 }, knee: { value: 0.25 } },
      vertexShader: VERT,
      fragmentShader: `
        uniform sampler2D tMap; uniform vec2 texel; uniform float threshold, knee;
        varying vec2 vUv;
        vec3 pick(vec3 c) {
          float l = max(c.r, max(c.g, c.b));
          float soft = clamp(l - threshold + knee, 0.0, 2.0 * knee);
          soft = soft * soft / (4.0 * knee + 1e-4);
          float w = max(soft, l - threshold) / max(l, 1e-4);
          return c * w;
        }
        void main() {
          vec3 a = pick(texture2D(tMap, vUv + texel * vec2(-1.0, -1.0)).rgb);
          vec3 b = pick(texture2D(tMap, vUv + texel * vec2(1.0, -1.0)).rgb);
          vec3 c = pick(texture2D(tMap, vUv + texel * vec2(-1.0, 1.0)).rgb);
          vec3 d = pick(texture2D(tMap, vUv + texel * vec2(1.0, 1.0)).rgb);
          vec4 wt = 1.0 / (1.0 + vec4(dot(a, vec3(0.33)), dot(b, vec3(0.33)), dot(c, vec3(0.33)), dot(d, vec3(0.33))));
          gl_FragColor = vec4((a * wt.x + b * wt.y + c * wt.z + d * wt.w) / (wt.x + wt.y + wt.z + wt.w), 1.0);
        }`,
      depthTest: false, depthWrite: false, blending: NoBlending,
    });
    this.downMat = new ShaderMaterial({
      uniforms: { tMap: { value: null }, texel: { value: new Vector2() } },
      vertexShader: VERT,
      fragmentShader: `
        uniform sampler2D tMap; uniform vec2 texel;
        varying vec2 vUv;
        void main() {
          vec3 s = texture2D(tMap, vUv).rgb * 4.0;
          s += texture2D(tMap, vUv + texel * vec2(-1.0, -1.0)).rgb;
          s += texture2D(tMap, vUv + texel * vec2(1.0, -1.0)).rgb;
          s += texture2D(tMap, vUv + texel * vec2(-1.0, 1.0)).rgb;
          s += texture2D(tMap, vUv + texel * vec2(1.0, 1.0)).rgb;
          gl_FragColor = vec4(s / 8.0, 1.0);
        }`,
      depthTest: false, depthWrite: false, blending: NoBlending,
    });
    this.upMat = new ShaderMaterial({
      uniforms: { tMap: { value: null }, texel: { value: new Vector2() }, weight: { value: 1 } },
      vertexShader: VERT,
      fragmentShader: `
        uniform sampler2D tMap; uniform vec2 texel; uniform float weight;
        varying vec2 vUv;
        void main() {
          vec3 s = vec3(0.0);
          s += texture2D(tMap, vUv + texel * vec2(-1.0, 0.0)).rgb * 2.0;
          s += texture2D(tMap, vUv + texel * vec2(1.0, 0.0)).rgb * 2.0;
          s += texture2D(tMap, vUv + texel * vec2(0.0, -1.0)).rgb * 2.0;
          s += texture2D(tMap, vUv + texel * vec2(0.0, 1.0)).rgb * 2.0;
          s += texture2D(tMap, vUv + texel * vec2(-1.0, -1.0)).rgb;
          s += texture2D(tMap, vUv + texel * vec2(1.0, -1.0)).rgb;
          s += texture2D(tMap, vUv + texel * vec2(-1.0, 1.0)).rgb;
          s += texture2D(tMap, vUv + texel * vec2(1.0, 1.0)).rgb;
          s += texture2D(tMap, vUv).rgb * 4.0;
          gl_FragColor = vec4(s / 16.0 * weight, 1.0);
        }`,
      depthTest: false, depthWrite: false, blending: AdditiveBlending,
    });
    this.finalMat = new ShaderMaterial({
      uniforms: {
        tScene: { value: null }, tBloom: { value: null }, bloomStrength: { value: 0 }, exposure: { value: 1 },
        vignette: { value: 0.3 }, grain: { value: 0.02 }, seed: { value: 0 }, aspect: { value: 1 },
      },
      vertexShader: VERT,
      fragmentShader: `
        #include <tonemapping_pars_fragment>
        uniform sampler2D tScene, tBloom;
        uniform float bloomStrength, exposure, vignette, grain, seed, aspect;
        varying vec2 vUv;
        float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
        void main() {
          vec3 c = texture2D(tScene, vUv).rgb;
          c += texture2D(tBloom, vUv).rgb * bloomStrength;
          vec2 q = (vUv - 0.5) * vec2(aspect, 1.0) / max(aspect, 1.0);
          float r2 = dot(q, q);
          c *= mix(1.0, 1.0 / (1.0 + r2 * 1.6) * (1.0 / (1.0 + r2 * 1.6)), vignette);
          c *= exposure;
          c = NeutralToneMapping(c);
          vec4 o = sRGBTransferOETF(vec4(clamp(c, 0.0, 1.0), 1.0));
          float l = dot(o.rgb, vec3(0.299, 0.587, 0.114));
          float n1 = ign(gl_FragCoord.xy + seed * 17.0) + ign(gl_FragCoord.xy * 1.37 + seed * 31.0) - 1.0;
          o.rgb += n1 * grain * (0.35 + 2.6 * l * (1.0 - l));
          o.rgb += (ign(gl_FragCoord.yx + seed * 7.0) - 0.5) / 255.0;
          gl_FragColor = vec4(o.rgb, 1.0);
        }`,
      depthTest: false, depthWrite: false, toneMapped: false,
    });
  }

  setSize(w: number, h: number) {
    this.scene.setSize(w, h);
    let dw = Math.max(1, w >> 1), dh = Math.max(1, h >> 1);
    for (const t of this.down) { t.setSize(dw, dh); dw = Math.max(1, dw >> 1); dh = Math.max(1, dh >> 1); }
    this.finalMat.uniforms.aspect.value = w / h;
  }

  setSamples(n: number) {
    if (this.scene.samples === n) return;
    const { width, height } = this.scene;
    this.scene.dispose();
    this.scene = new WebGLRenderTarget(width, height, { type: HalfFloatType, samples: n, depthBuffer: true, minFilter: LinearFilter, magFilter: LinearFilter });
  }

  render(scene: Scene, camera: Camera, seed: number) {
    const r = this.renderer;
    r.setRenderTarget(this.scene);
    r.render(scene, camera);
    const f = this.finalMat.uniforms;
    if (this.bloom) {
      const src = this.scene;
      this.prefilter.uniforms.tMap.value = src.texture;
      this.prefilter.uniforms.texel.value.set(1 / src.width, 1 / src.height);
      this.quad.material = this.prefilter;
      r.setRenderTarget(this.down[0]);
      this.quad.render(r);
      this.quad.material = this.downMat;
      for (let i = 1; i < this.down.length; i++) {
        const s = this.down[i - 1];
        this.downMat.uniforms.tMap.value = s.texture;
        this.downMat.uniforms.texel.value.set(0.5 / s.width, 0.5 / s.height);
        r.setRenderTarget(this.down[i]);
        this.quad.render(r);
      }
      this.quad.material = this.upMat;
      const ac = r.autoClear;
      r.autoClear = false;
      for (let i = this.down.length - 1; i > 0; i--) {
        const s = this.down[i];
        this.upMat.uniforms.tMap.value = s.texture;
        this.upMat.uniforms.texel.value.set(1 / s.width, 1 / s.height);
        this.upMat.uniforms.weight.value = 1.0;
        r.setRenderTarget(this.down[i - 1]);
        this.quad.render(r);
      }
      r.autoClear = ac;
      f.tBloom.value = this.down[0].texture;
      f.bloomStrength.value = this.bloomStrength;
    } else {
      f.tBloom.value = this.down[this.down.length - 1].texture;
      f.bloomStrength.value = 0;
    }
    f.tScene.value = this.scene.texture;
    f.exposure.value = this.exposure;
    f.vignette.value = this.vignette;
    f.grain.value = this.grain;
    f.seed.value = seed % 61;
    this.quad.material = this.finalMat;
    r.setRenderTarget(null);
    this.quad.render(r);
  }
}
