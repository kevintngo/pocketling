import {
  LinearFilter, LinearMipmapLinearFilter, ShaderMaterial, SRGBColorSpace, Texture, UnsignedByteType,
  WebGLRenderer, WebGLRenderTarget, Vector4,
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { NOISE } from './glsl';
import type { Dims } from './shape';

export class Lcd {
  readonly material: ShaderMaterial;
  private rt: WebGLRenderTarget | null = null;
  private readonly copy: FullScreenQuad;
  private readonly copyMat: ShaderMaterial;

  constructor(dims: Dims, private readonly renderer: WebGLRenderer) {
    const half = dims.LCD_ACTIVE / 2;
    this.copyMat = new ShaderMaterial({
      uniforms: { tMap: { value: null } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'uniform sampler2D tMap; varying vec2 vUv; void main() { gl_FragColor = vec4(texture2D(tMap, vUv).rgb, 1.0); }',
      depthTest: false, depthWrite: false, toneMapped: false,
    });
    this.copy = new FullScreenQuad(this.copyMat);
    this.material = new ShaderMaterial({
      uniforms: {
        tPet: { value: null as Texture | null },
        cells: { value: 240 },
        activeRect: { value: new Vector4(dims.BX - half, dims.BY - half, dims.LCD_ACTIVE, 0) },
        backlight: { value: 1 },
        gain: { value: 1.05 },
      },
      vertexShader: `
        varying vec3 vObj; varying vec3 vViewPos; varying vec3 vViewN;
        void main() {
          vObj = position;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vViewPos = mv.xyz;
          vViewN = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform sampler2D tPet;
        uniform float cells, backlight, gain;
        uniform vec4 activeRect;
        varying vec3 vObj; varying vec3 vViewPos; varying vec3 vViewN;
        ${NOISE}
        float cover(float x, float w, float a, float b) {
          float lo = x - 0.5 * w, hi = x + 0.5 * w, s = 0.0;
          for (int k = -1; k <= 1; k++) s += max(0.0, min(hi, b + float(k)) - max(lo, a + float(k)));
          return s / w;
        }
        const float GX = 0.045;
        const float GY = 0.075;
        void main() {
          vec2 uv = (vObj.xy - activeRect.xy) / activeRect.z;
          vec2 cuv = uv * cells;
          vec2 w = max(fwidth(cuv), vec2(1e-4));
          float fw = max(w.x, w.y);
          vec2 cell = clamp(floor(cuv), 0.0, cells - 1.0);
          vec3 cellCol = textureLod(tPet, (cell + 0.5) / cells, 0.0).rgb;
          vec3 smoothCol = textureGrad(tPet, uv, dFdx(uv) * 1.7, dFdy(uv) * 1.7).rgb;
          vec2 f = cuv - floor(cuv);
          vec2 wf = max(w, vec2(0.035));
          vec3 xs = vec3(
            cover(f.x, wf.x, GX, 1.0 / 3.0 - GX),
            cover(f.x, wf.x, 1.0 / 3.0 + GX, 2.0 / 3.0 - GX),
            cover(f.x, wf.x, 2.0 / 3.0 + GX, 1.0 - GX)) / (1.0 / 3.0 - 2.0 * GX);
          xs = mix(xs, vec3(1.0), smoothstep(0.07, 0.16, w.x));
          float ys = cover(f.y, wf.y, GY, 1.0 - GY) / (1.0 - 2.0 * GY);
          ys = mix(ys, 1.0, smoothstep(0.12, 0.3, w.y));
          vec3 structured = cellCol * xs * ys;
          float fade = smoothstep(0.3, 0.5, fw);
          vec3 col = mix(structured, smoothCol, fade);

          vec2 c = uv - vec2(0.5, 0.46);
          float bl = 1.0 - 0.22 * dot(c, c) + 0.035 * exp(-uv.y * 9.0) + 0.02 * pk_noise(vec3(uv * 2.6, 3.1)) + 0.012 * pk_noise(vec3(uv * 7.0, 8.4));
          vec3 black = vec3(0.012, 0.0125, 0.016);
          col = black + col * (1.0 - black);
          vec3 V = normalize(-vViewPos);
          float cosV = clamp(dot(normalize(vViewN), V), 0.0, 1.0);
          float steep = smoothstep(0.92, 0.35, cosV);
          float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col = mix(col, vec3(lum) * vec3(1.0, 0.98, 0.93) * 0.9 + black * 2.0, steep * 0.32) * (1.0 - steep * 0.18);
          vec3 e = col * bl * gain * backlight;
          vec2 inside = smoothstep(vec2(-0.5) * w / cells, vec2(0.5) * w / cells, min(uv, 1.0 - uv));
          e *= inside.x * inside.y;
          e += black * 0.15 * backlight;
          gl_FragColor = vec4(e, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
  }

  setSource(tex: Texture, cells: number) {
    const img = tex.image as { width?: number; height?: number } | undefined;
    const size = Math.max(cells * 2, img?.width ?? cells * 2);
    this.rt?.dispose();
    this.rt = new WebGLRenderTarget(size, size, {
      type: UnsignedByteType, colorSpace: SRGBColorSpace, depthBuffer: false,
      generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter,
    });
    this.rt.texture.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    this.copyMat.uniforms.tMap.value = tex;
    this.material.uniforms.tPet.value = this.rt.texture;
    this.material.uniforms.cells.value = cells;
    this.refresh();
  }

  refresh() {
    if (!this.rt) return;
    const r = this.renderer;
    const prev = r.getRenderTarget();
    r.setRenderTarget(this.rt);
    this.copy.render(r);
    r.setRenderTarget(prev);
  }

  setBacklight(v: number) { this.material.uniforms.backlight.value = v; }
}
