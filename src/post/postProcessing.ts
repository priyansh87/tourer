import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { WeatherPreset } from '../types';

export interface PostProcessingSystem {
  setWeather(weather: WeatherPreset): void;
  setSize(width: number, height: number, pixelRatio: number): void;
  render(): void;
  dispose(): void;
}

interface GradeSettings {
  exposure: number;
  saturation: number;
  foliageWarmth: number;
  vignetteStrength: number;
  bloomStrength: number;
}

const WEATHER_GRADES: Record<WeatherPreset, GradeSettings> = {
  monsoon: {
    exposure: 0.96,
    saturation: 0.86,
    foliageWarmth: 0.52,
    vignetteStrength: 0.28,
    bloomStrength: 0.38,
  },
  morning: {
    exposure: 1.04,
    saturation: 0.96,
    foliageWarmth: 0.26,
    vignetteStrength: 0.16,
    bloomStrength: 0.30,
  },
  golden: {
    exposure: 1.02,
    saturation: 0.98,
    foliageWarmth: 0.42,
    vignetteStrength: 0.22,
    bloomStrength: 0.36,
  },
  snow: {
    exposure: 0.94,
    saturation: 0.82,
    foliageWarmth: 0.28,
    vignetteStrength: 0.24,
    bloomStrength: 0.34,
  },
  night: {
    exposure: 1.12,
    saturation: 0.94,
    foliageWarmth: 0.14,
    vignetteStrength: 0.34,
    bloomStrength: 0.52,
  },
};

// High-pass filter isolating glowing crimson tail-light pixels (plus bright warm night lights at night)
const TAIL_LIGHT_HIGH_PASS_FRAGMENT = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform vec3 defaultColor;
  uniform float defaultOpacity;
  uniform float luminosityThreshold;
  uniform float smoothWidth;
  uniform float uNightBloom;
  varying vec2 vUv;

  void main() {
    vec4 texel = texture2D(tDiffuse, vUv);
    float redExcess = texel.r - max(texel.g, texel.b) * 2.1;
    float redAlpha = smoothstep(luminosityThreshold, luminosityThreshold + smoothWidth, redExcess);
    float luma = dot(texel.rgb, vec3(0.2126, 0.7152, 0.0722));
    float nightAlpha = smoothstep(0.92, 1.85, luma) * uNightBloom;
    float alpha = max(redAlpha, nightAlpha);
    vec4 outputColor = vec4(defaultColor.rgb, defaultOpacity);
    gl_FragColor = mix(outputColor, texel, alpha);
  }
`;

// Linear-space grading: slight desaturation, subtle olive/moss foliage warmth, soft vignette
const MOOD_GRADING_SHADER = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uSaturation: { value: 0.86 },
    uFoliageWarmth: { value: 0.52 },
    uVignetteStrength: { value: 0.28 },
    uVignetteSoftness: { value: 0.68 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uSaturation;
    uniform float uFoliageWarmth;
    uniform float uVignetteStrength;
    uniform float uVignetteSoftness;
    varying vec2 vUv;

    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 col = texel.rgb;

      // Detect green-dominant pixels (trees, moss, forest slopes) without tinting road or sky
      float greenDominance = max(0.0, col.g - max(col.r, col.b * 0.96));
      float foliageMask = smoothstep(0.008, 0.09, greenDominance) * uFoliageWarmth;
      col.r += foliageMask * 0.055;
      col.g += foliageMask * 0.014;
      col.b -= foliageMask * 0.028;
      col = max(col, vec3(0.0));

      // Subtle cinematic desaturation
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);

      // Subtle organic corner vignette
      vec2 centered = vUv - vec2(0.5);
      float dist = length(centered) * 1.4142;
      float vig = smoothstep(0.45, 0.45 + uVignetteSoftness, dist);
      col *= 1.0 - vig * uVignetteStrength;

      gl_FragColor = vec4(col, texel.a);
    }
  `,
};

export function createPostProcessing(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera
): PostProcessingSystem {
  const width = Math.max(1, window.innerWidth);
  const height = Math.max(1, window.innerHeight);

  const renderTarget = new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    samples: 4,
  });

  const composer = new EffectComposer(renderer, renderTarget);

  // 1. Scene render (linear HDR)
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  // 2. Subtle bloom filtered strictly to glowing red tail lights / red start lamps
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(width, height),
    WEATHER_GRADES.monsoon.bloomStrength,
    0.42,
    0.78
  );
  bloomPass.materialHighPassFilter.uniforms['smoothWidth'].value = 0.42;
  bloomPass.materialHighPassFilter.uniforms['uNightBloom'] = { value: 0.0 };
  bloomPass.materialHighPassFilter.fragmentShader = TAIL_LIGHT_HIGH_PASS_FRAGMENT;
  bloomPass.materialHighPassFilter.needsUpdate = true;
  composer.addPass(bloomPass);

  // 3. Linear-space mood grading (foliage warmth, slight desaturation, soft vignette)
  const gradingPass = new ShaderPass(MOOD_GRADING_SHADER);
  composer.addPass(gradingPass);

  // 4. Final OutputPass — applies ACES Filmic tone mapping + sRGB transfer ONCE
  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  const setWeather = (weather: WeatherPreset) => {
    const g = WEATHER_GRADES[weather];
    renderer.toneMappingExposure = g.exposure;
    bloomPass.strength = g.bloomStrength;
    bloomPass.materialHighPassFilter.uniforms['uNightBloom'].value = weather === 'night' ? 1.0 : 0.0;
    gradingPass.uniforms['uSaturation'].value = g.saturation;
    gradingPass.uniforms['uFoliageWarmth'].value = g.foliageWarmth;
    gradingPass.uniforms['uVignetteStrength'].value = g.vignetteStrength;
  };

  setWeather('monsoon');

  const setSize = (w: number, h: number, pixelRatio: number) => {
    const safeW = Math.max(1, w);
    const safeH = Math.max(1, h);
    composer.setPixelRatio(pixelRatio);
    composer.setSize(safeW, safeH);
    bloomPass.resolution.set(
      Math.max(1, Math.round(safeW * pixelRatio)),
      Math.max(1, Math.round(safeH * pixelRatio))
    );
  };

  const render = () => {
    composer.render();
  };

  const dispose = () => {
    bloomPass.dispose();
    gradingPass.dispose();
    outputPass.dispose();
    renderTarget.dispose();
    composer.dispose();
  };

  return { setWeather, setSize, render, dispose };
}
