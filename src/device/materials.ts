import {
  Color, CustomBlending, Vector2, Vector4, MeshPhysicalMaterial, MeshStandardMaterial, OneFactor, OneMinusSrcAlphaFactor,
  type WebGLProgramParametersWithUniforms, type IUniform,
} from 'three';
import { NOISE, WEAR, KEYS } from './glsl';
import type { ButtonDims } from './shape';

type Kind = 'gloss' | 'grain' | 'rubber' | 'zinc' | 'lens' | 'mask';

export const shared: Record<string, IUniform> = {
  uLensRect: { value: new Vector4(0, 0.8, 1.744, 0.394) },
  uLensBox: { value: new Vector4(0, 1.5, 82, 1.4) },
};

interface PatchOpts {
  kind: Kind;
  site: string;
}

const VERT_PARS = `
attribute vec4 bake;
varying vec4 vBake;
varying vec3 vObj;
varying vec3 vObjN;
`;
const VERT_MAIN = `
vBake = bake;
vObj = position;
vObjN = objectNormal;
`;

const SITE_WEAR: Record<string, string> = {
  front: `
    oil += pk_print(p2, vec2(2.45, -0.55), 1.15, vec2(0.62, 0.78), 3.0, fw) * 0.9;
    oil += pk_print(p2, vec2(-2.1, -2.95), -0.5, vec2(0.55, 0.68), 7.0, fw) * 0.55;
    oil += pk_print(p2, vec2(20.35, -0.2), 0.1, vec2(0.6, 0.75), 11.0, fw) * 0.8;
    oil += pk_smear(p2, vec2(-1.2, 2.9), normalize(vec2(1.0, -0.25)), vec2(1.3, 0.35), 5.0, fw) * 0.6;
    oil += pk_smear(p2, vec2(1.6, -3.0), normalize(vec2(1.0, 0.3)), vec2(0.9, 0.25), 9.0, fw) * 0.5;
    scr = pk_scratches(p2, 0.55, 0.42, fw, 1.0);
    scr = max(scr, pk_scratches(p2 * vec2(1.0, 0.7) + 3.0, 0.9, 0.25, fw, 2.0));
    dust = pk_dust(p2, 0.33, 0.13, fw, 4.0);
  `,
  bezel: `
    oil += pk_print(p2, vec2(-1.55, 2.6), 0.6, vec2(0.5, 0.62), 13.0, fw) * 0.6;
    scr = pk_scratches(p2, 0.5, 0.35, fw, 5.0);
    dust = pk_dust(p2, 0.3, 0.12, fw, 6.0);
  `,
  lens: `
    oil += pk_print(p2, vec2(1.05, -0.35), 2.3, vec2(0.55, 0.7), 17.0, fw) * 0.75;
    oil += pk_smear(p2, vec2(-0.6, 1.9), normalize(vec2(1.0, 0.45)), vec2(1.1, 0.3), 19.0, fw) * 0.7;
    scr = pk_scratches(p2, 0.6, 0.3, fw, 7.0) * 0.8;
    dust = pk_dust(p2, 0.28, 0.16, fw, 8.0);
  `,
  back: `
    oil += pk_print(p2, vec2(-1.2, 0.9), 0.4, vec2(0.65, 0.8), 23.0, fw) * 0.9;
    oil += pk_print(p2, vec2(1.4, -2.6), -0.9, vec2(0.6, 0.72), 29.0, fw) * 0.6;
    scr = pk_scratches(p2, 0.7, 0.3, fw, 9.0) * 0.6;
    dust = pk_dust(p2, 0.3, 0.16, fw, 10.0);
  `,
  button: `
    dust = pk_dust(p2, 0.16, 0.07, fw, 12.0);
  `,
  none: '',
};

const HAZE: Record<string, number> = { front: 0.025 };

function patch(mat: MeshPhysicalMaterial | MeshStandardMaterial, o: PatchOpts) {
  const kind = o.kind;
  mat.customProgramCacheKey = () => `pk-${kind}-${o.site}`;
  mat.onBeforeCompile = (sh: WebGLProgramParametersWithUniforms) => {
    if (kind === 'lens') { sh.uniforms.uLensRect = shared.uLensRect; sh.uniforms.uLensBox = shared.uLensBox; }
    if (kind === 'rubber') {
      sh.uniforms.uSink = mat.userData.sink;
      sh.uniforms.uKey = mat.userData.key;
      sh.uniforms.uInk = mat.userData.ink;
    }
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + VERT_PARS)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_MAIN);

    const pars = `
      varying vec4 vBake;
      varying vec3 vObj;
      varying vec3 vObjN;
      uniform mat3 normalMatrix;
      ${kind === 'lens' ? 'uniform mat4 modelMatrix; uniform vec4 uLensRect, uLensBox;' : ''}
      ${kind === 'rubber' ? 'uniform vec2 uSink; uniform vec4 uKey; uniform vec3 uInk;' : ''}
      ${NOISE}
      ${WEAR}
      ${kind === 'rubber' ? KEYS : ''}
    `;
    const prelude = `
      vec3 pkN = normalize(vObjN);
      float fw = max(length(dFdx(vObj)), length(dFdy(vObj))) + 1e-6;
      vec2 p2 = abs(pkN.z) > 0.55 ? vObj.xy : (abs(pkN.x) > abs(pkN.y) ? vec2(vObj.z * sign(pkN.x) + (pkN.x > 0.0 ? 20.0 : 40.0), vObj.y) : vec2(vObj.x, vObj.z + (pkN.y > 0.0 ? 60.0 : 80.0)));
      if (pkN.z < -0.55) p2.x = -p2.x;
      float oil = 0.0, scr = 0.0, dust = 0.0;
      ${SITE_WEAR[o.site] ?? ''}
      oil = clamp(oil, 0.0, 1.0);
      float lap = (vBake.g - 0.5) * 60.0;
      float worn = smoothstep(7.0, 22.0, lap) * smoothstep(-0.2, 0.6, pk_noise(vObj * 4.0 + 1.3));
      vec3 pkBump = pkN;
      float pkRough = 0.0;
    `;
    let color = '';
    let rough = '';
    let normalCode = '';
    let coatCode = '';
    let after = '';
    if (kind === 'gloss') {
      color = `
        ${o.site === 'front' ? `{
          float nv = saturate(dot(normalize(normalMatrix * pkN), normalize(vViewPosition)));
          float turn = clamp((1.0 - nv) * 2.4, 0.0, 1.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, pow(diffuseColor.rgb, vec3(1.3)) * 0.92, turn * 0.6);
        }` : ''}
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.18 + 0.025, worn * 0.55);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.52, 0.5, 0.47), dust * 0.9);
        diffuseColor.rgb += scr * 0.012;
      `;
      coatCode = `
        #ifdef USE_CLEARCOAT
        {
          vec4 a = pk_noised(vObj * 7.0);
          vec4 b = pk_noised(vObj * 19.0 + 4.0);
          float fa = 1.0 - smoothstep(0.12, 0.4, fw * 7.0);
          float fb = 1.0 - smoothstep(0.12, 0.4, fw * 19.0);
          vec3 g = a.yzw * 0.0019 * fa + b.yzw * 0.0011 * fb;
          g -= pkN * dot(g, pkN);
          clearcoatNormal = normalize(normalMatrix * normalize(pkN - g));
        }
        #endif
      `;
      after = `
        #ifdef USE_CLEARCOAT
        material.clearcoatRoughness = clamp(material.clearcoatRoughness + oil * 0.2 + scr * 0.35 + worn * 0.06 + dust * 0.5, 0.0, 1.0);
        material.clearcoat *= 1.0 - dust * 0.9;
        #endif
        material.roughness = clamp(material.roughness + dust * 0.5, 0.0, 1.0);
      `;
    } else if (kind === 'grain') {
      normalCode = `
        {
          vec4 a = pk_noised(vObj * 60.0);
          vec4 b = pk_noised(vObj * 150.0 + 3.0);
          vec3 g = a.yzw * (0.11 / 60.0) * 60.0 * gFa * 0.55 + b.yzw * 0.32 * gFb * 0.55;
          g -= pkN * dot(g, pkN);
          g *= 1.0 - oil * 0.7;
          pkBump = normalize(pkN - g * 0.68);
          normal = normalize(normalMatrix * pkBump);
        }
      `;
      color = `
        float gFa = 1.0 - smoothstep(0.15, 0.45, fw * 60.0);
        float gFb = 1.0 - smoothstep(0.15, 0.45, fw * 150.0);
        pkRough = (1.0 - gFa) * 0.05 + (1.0 - gFb) * 0.04;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.9, oil * 0.5);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5, 0.49, 0.47), dust * 0.9);
      `;
      rough = `
        roughnessFactor = clamp(roughnessFactor + pkRough - oil * 0.2 - worn * 0.16 + dust * 0.3 + scr * 0.15, 0.05, 1.0);
      `;
    } else if (kind === 'rubber') {
      color = `
        vec2 kq = (vObj.xy - uKey.xy) / uKey.z;
        float kRho = length(kq);
        vec2 inkG = vec2(0.0);
        float inkD = kRho < 0.74 ? pk_icon(kq, uKey.w, 0.0275 / uKey.z, inkG) * uKey.z : 1.0;
        float ink = 1.0 - smoothstep(-0.6 * fw, 0.6 * fw, inkD);
        float polish = (1.0 - smoothstep(0.18, 0.55, length(kq - vec2(0.02, -0.04)) + 0.08 * pk_noise(vec3(kq * 4.0, uKey.w + 3.0))));
        float lintShade;
        float lint = pk_lint(kq, uKey.w, uKey.z, fw, lintShade);
        float kFa = 1.0 - smoothstep(0.15, 0.45, fw * 90.0);
        float kFs = 1.0 - smoothstep(0.15, 0.4, fw * 24.0);
        pkRough = ((1.0 - kFa) * 0.04 + (1.0 - kFs) * 0.05) * (1.0 - ink);
        diffuseColor.rgb = mix(diffuseColor.rgb, uInk * mix(0.8, 1.0, smoothstep(0.0, 0.012, -inkD)), ink);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.6, 0.58, 0.55), dust * 0.85);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(lintShade), lint * 0.6);
      `;
      normalCode = `
        {
          vec4 a = pk_noised(vObj * 90.0);
          vec3 sc = vObj * 24.0, ci = floor(sc);
          vec3 hc = pk_hash33(ci + 17.0);
          vec3 dv = sc - (ci + 0.3 + 0.4 * hc);
          float rr = 0.2 + 0.1 * hc.x;
          float q = max(0.0, 1.0 - dot(dv, dv) / (rr * rr));
          vec3 g = a.yzw * 0.03 * kFa - dv * (4.0 * q / (rr * rr)) * 0.045 * kFs;
          g *= (1.0 - ink) * (1.0 - 0.6 * polish);
          float E = max(0.007, 1.2 * fw);
          float tw = clamp((inkD + E) / (2.0 * E), 0.0, 1.0);
          g.xy += inkG * min(0.02 * 6.0 * tw * (1.0 - tw) / (2.0 * E), 1.3);
          float E2 = max(0.006, 1.2 * fw);
          float tr = clamp(((kRho - 0.8) * uKey.z + E2) / (2.0 * E2), 0.0, 1.0);
          g.xy -= kq / max(kRho, 1e-4) * (0.005 * 6.0 * tr * (1.0 - tr) / (2.0 * E2));
          g -= pkN * dot(g, pkN);
          normal = normalize(normalMatrix * normalize(pkN - g));
        }
      `;
      rough = `
        roughnessFactor = clamp(roughnessFactor + pkRough - polish * 0.14 + dust * 0.3 + lint * 0.3, 0.05, 1.0);
        roughnessFactor = mix(roughnessFactor, 0.34, ink);
      `;
      after = `
        #ifdef USE_SHEEN
          material.sheenColor *= 1.0 - 0.85 * ink;
        #endif
      `;
    } else if (kind === 'zinc') {
      normalCode = `
        {
          vec4 a = pk_noised(vObj * vec3(220.0, 220.0, 40.0));
          float fa = 1.0 - smoothstep(0.15, 0.45, fw * 220.0);
          vec3 g = a.yzw * vec3(220.0, 220.0, 40.0) / 220.0 * 0.05 * fa;
          g -= pkN * dot(g, pkN);
          normal = normalize(normalMatrix * normalize(pkN - g));
        }
      `;
      rough = 'roughnessFactor = clamp(roughnessFactor + 0.08 * pk_noise(vObj * 30.0), 0.05, 1.0);';
    } else if (kind === 'lens') {
      after = `
        material.roughness = clamp(material.roughness + oil * 0.16 + scr * 0.3 + dust * 0.6, 0.0, 1.0);
      `;
    }

    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + pars)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + prelude + color)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + rough)
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n' + normalCode)
      .replace('#include <clearcoat_normal_fragment_begin>', '#include <clearcoat_normal_fragment_begin>\n' + coatCode)
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n' + after)
      .replace('#include <aomap_fragment>', `
        {
          float occD = 0.15 + 0.85 * pow(max(vBake.r * vBake.b, 1e-4), 0.7);
          float dotNV = saturate(dot(geometryNormal, geometryViewDir));
          reflectedLight.indirectDiffuse *= occD;
          reflectedLight.indirectSpecular *= computeSpecularOcclusion(dotNV, occD, material.roughness);
          #ifdef USE_CLEARCOAT
            clearcoatSpecularIndirect *= computeSpecularOcclusion(dotNV, mix(1.0, occD, 0.9), material.clearcoatRoughness);
          #endif
          #ifdef USE_SHEEN
            sheenSpecularIndirect *= occD;
          #endif
          ${kind === 'rubber' ? `{
            float below = clamp((uSink.y - (vObj.z - uSink.x)) / 0.14, 0.0, 1.0) - clamp((uSink.y - vObj.z) / 0.14, 0.0, 1.0);
            float sink = (1.0 - 0.7 * max(below, 0.0)) * (1.0 - 1.5 * uSink.x);
            reflectedLight.indirectDiffuse *= sink;
            reflectedLight.indirectSpecular *= sink;
            #ifdef USE_SHEEN
              sheenSpecularIndirect *= sink;
            #endif
          }` : ''}
          ${HAZE[o.site] ? `
          #if defined(USE_CLEARCOAT) && defined(USE_ENVMAP)
            clearcoatSpecularIndirect += getIBLRadiance(geometryViewDir, geometryClearcoatNormal, 0.55) * ${HAZE[o.site].toFixed(3)} * occD;
          #endif` : ''}
        }
      `);
    if (kind === 'lens') {
      sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `
        float lensF = 0.04 + 0.96 * pow(1.0 - saturate(dot(geometryNormal, geometryViewDir)), 5.0);
        vec3 lensAdd = vec3(0.0);
        float lensA = 0.0;
        {
          vec3 P = (modelMatrix * vec4(vObj, 1.0)).xyz;
          vec3 Nw = normalize(mat3(modelMatrix) * vec3(0.0, 0.0, 1.0));
          vec3 R = reflect(normalize(P - cameraPosition), Nw);
          float t = (uLensBox.z - P.z) / max(R.z, 1e-3);
          vec2 H = P.xy + R.xy * t - uLensBox.xy;
          float u = dot(H, vec2(-0.7071, 0.7071));
          float box = smoothstep(0.2, 5.6, u) * step(0.0, R.z);
          float boxL = box * uLensBox.w * (0.75 + 2.2 * oil);
          lensAdd += vec3(0.98, 0.99, 1.0) * boxL * lensF;
          float refl = dot(outgoingLight, vec3(0.3, 0.59, 0.11));
          lensAdd += dust * (0.08 * boxL + 1.5 * refl + 0.003);
          lensA += dust * 0.08;
          vec2 q0 = vObj.xy - uLensRect.xy;
          vec2 q = abs(q0) - (uLensRect.z - uLensRect.w);
          float dE = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - uLensRect.w;
          vec2 g2 = (q.x > 0.0 && q.y > 0.0) ? normalize(q) : (q.x > q.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
          g2 *= sign(q0);
          const float BEV = 0.016;
          float band = smoothstep(-BEV - fw, -BEV + fw, dE) * (1.0 - smoothstep(-fw, 0.0, dE));
          vec3 nb = normalize(normalMatrix * normalize(vec3(g2 * 0.6, 0.8)));
          #ifdef USE_ENVMAP
            vec3 bev = 0.08 * getIBLIrradiance(nb) + 0.12 * getIBLRadiance(geometryViewDir, nb, 0.12);
          #else
            vec3 bev = vec3(0.04);
          #endif
          lensAdd += band * (bev + 0.003);
          lensA += band * 0.55;
        }
        gl_FragColor = vec4(outgoingLight + lensAdd, clamp(lensF + lensA, 0.0, 1.0));
      `);
    }
  };
  return mat;
}

const srgb = (hex: string) => new Color(hex);

export function makeMaterials(keys: ButtonDims[]) {
  const shellFront = patch(new MeshPhysicalMaterial({
    name: 'shell_front', color: srgb('#10B3A3'), roughness: 0.42, metalness: 0,
    clearcoat: 1, clearcoatRoughness: 0.03, specularIntensity: 0.18, ior: 1.5,
  }), { kind: 'gloss', site: 'front' });

  const shellBack = patch(new MeshPhysicalMaterial({
    name: 'shell_back', color: srgb('#0B8C84'), roughness: 0.6, metalness: 0, specularIntensity: 0.9,
  }), { kind: 'grain', site: 'back' });

  const bezel = patch(new MeshPhysicalMaterial({
    name: 'bezel', color: srgb('#F3E7CB'), roughness: 0.4, metalness: 0,
    clearcoat: 1, clearcoatRoughness: 0.14, specularIntensity: 0.2,
  }), { kind: 'gloss', site: 'bezel' });

  const rubber = (id: ButtonDims['id'], hex: string, sheen: string, ink: string) => {
    const b = keys.find((k) => k.id === id)!;
    const m = new MeshPhysicalMaterial({
      name: 'btn_' + id, color: srgb(hex), roughness: 0.4, metalness: 0, specularIntensity: 0.45,
      sheen: 0.25, sheenRoughness: 0.45, sheenColor: srgb(sheen),
    });
    m.userData.sink = { value: new Vector2(0, 0) };
    m.userData.key = { value: new Vector4(b.x, b.y, b.r, 'abc'.indexOf(id)) };
    m.userData.ink = { value: srgb(ink) };
    return patch(m, { kind: 'rubber', site: 'button' });
  };
  const btnA = rubber('a', '#FF6A55', '#ffb3a6', '#2B2430');
  const btnB = rubber('b', '#E2B034', '#f5d488', '#2B2430');
  const btnC = rubber('c', '#7A5AD0', '#b9a3f0', '#F3E7CB');

  const zinc = patch(new MeshPhysicalMaterial({
    name: 'zinc', color: srgb('#c9ccd0'), metalness: 1, roughness: 0.3,
  }), { kind: 'zinc', site: 'none' });

  const mask = patch(new MeshPhysicalMaterial({
    name: 'mask', color: srgb('#050505'), roughness: 0.55, metalness: 0, specularIntensity: 0.5,
  }), { kind: 'mask', site: 'none' });

  const lens = patch(new MeshPhysicalMaterial({
    name: 'lens', color: 0x000000, roughness: 0.02, metalness: 0, ior: 1.5, specularIntensity: 1,
    transparent: true, depthWrite: false,
    blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
    blendSrcAlpha: OneFactor, blendDstAlpha: OneMinusSrcAlphaFactor,
  }), { kind: 'lens', site: 'lens' });

  const chain = new MeshStandardMaterial({ name: 'chain', color: srgb('#d4d6d9'), metalness: 1, roughness: 0.16 });

  return { shellFront, shellBack, bezel, btnA, btnB, btnC, zinc, mask, lens, chain };
}
