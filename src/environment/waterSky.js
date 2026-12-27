/**
 * The sky mirrored on the water: what MapLoader's water material reads to reflect the skybox.
 * One set of uniform objects shared by every water material (sea, lakes, the sea start's
 * ocean), so the game sets them in one place. The reflection is one skybox lookup per water
 * pixel — no second render of the scene — so only the sky shows in it, not the islands / trees.
 *
 * `bootstrapGameApp.js`: setWaterSkyTexture once the skybox is in, syncWaterSky before each render.
 */

import * as THREE from 'three';

/** How much of the sky shows: looking straight down at the water … along it to the horizon. */
export const WATER_SKY_DOWN = 0.08;
export const WATER_SKY_GRAZING = 0.8;

export const waterSkyUniforms = {
  uSky: { value: null },                            // the skybox (a CubeTexture)
  uSkyMix: { value: 0 },                            // 0 = no reflection (no sky up, night) … 1
  uSkyIntensity: { value: 1 },                      // = scene.backgroundIntensity
  uSkyGlow: { value: 0 },                           // the sunrise / sunset glow's strength
  uSkySunDir: { value: new THREE.Vector3(0, 1, 0) },
};

/** The sunrise / sunset glow in direction d (rgb + alpha) — the sky dome's and its mirror image's. */
export const SKY_GLOW_GLSL = /* glsl */`
vec4 skyGlowColor(vec3 d, vec3 sunDir, float strength) {
  vec3 sunFlat = normalize(vec3(sunDir.x, 0.0, sunDir.z));
  float toSun = max(dot(normalize(vec3(d.x, 0.0, d.z)), sunFlat), 0.0);
  float h = max(d.y, 0.0);
  float band = exp(-h * 5.0);                  // the horizon band
  float sunSide = pow(toSun, 3.0);
  float near = pow(max(dot(d, normalize(sunDir)), 0.0), 24.0); // round the sun itself
  vec3 red = vec3(1.0, 0.28, 0.12);
  vec3 orange = vec3(1.0, 0.58, 0.22);
  vec3 pink = vec3(0.85, 0.45, 0.65);
  vec3 col = mix(orange, red, clamp(1.0 - h * 4.0, 0.0, 1.0) * (0.4 + 0.6 * sunSide));
  col = mix(pink, col, clamp(band + sunSide, 0.0, 1.0));
  col = mix(col, vec3(1.0, 0.85, 0.5), near);
  float a = band * (0.3 + 0.7 * sunSide) + 0.18 * (1.0 - band) + near * 0.6;
  return vec4(col, clamp(a * strength, 0.0, 0.92));
}
`;

/** The skybox to mirror, once its images are in (before that the water stays plain). */
export function setWaterSkyTexture(texture) {
  waterSkyUniforms.uSky.value = texture;
}

/**
 * Follows the sky before a render: mirrored only while the skybox is the background (not the
 * night's black, high contrast or the underwater colour), fading out as it dims.
 * @param {THREE.Scene} scene
 * @param {THREE.Mesh|null} glow  the sunrise / sunset dome (uStrength, uSunDir)
 */
export function syncWaterSky(scene, glow) {
  const u = waterSkyUniforms;
  const on = u.uSky.value && scene.background === u.uSky.value;
  const intensity = scene.backgroundIntensity;
  u.uSkyIntensity.value = intensity;
  // (full by the low sun's sky — SUN_LOW_SKY 0.4 — and gone with it at night)
  u.uSkyMix.value = on ? Math.min(1, intensity / 0.4) : 0;
  const glowing = on && glow?.visible;
  u.uSkyGlow.value = glowing ? glow.material.uniforms.uStrength.value : 0;
  if (glowing) u.uSkySunDir.value.copy(glow.material.uniforms.uSunDir.value);
}
