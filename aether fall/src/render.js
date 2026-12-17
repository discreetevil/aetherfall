import * as THREE from 'three';

/** Shared renderer setup for the high- and low-quality boot paths. */
export function initRender(renderer) {
  if (!renderer) throw new TypeError('initRender requires a WebGLRenderer');
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMappingExposure = Math.max(0.1, renderer.toneMappingExposure || 1);
  return renderer;
}

export function initLowTier(renderer) {
  if (!renderer) throw new TypeError('initLowTier requires a WebGLRenderer');
  renderer.shadowMap.enabled = false;
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMappingExposure = Math.min(1, renderer.toneMappingExposure || 1);
  return renderer;
}
