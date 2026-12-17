/**
 * Renderer configuration shared by the high- and low-quality boot paths.
 * Keep this module intentionally small: scene effects are owned by their systems.
 */
export function initRender(renderer) {
  if (!renderer) throw new TypeError('initRender requires a WebGLRenderer');
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = 2; // THREE.PCFSoftShadowMap
  renderer.outputColorSpace = 'srgb';
  renderer.toneMappingExposure = Math.max(0.1, renderer.toneMappingExposure || 1);
  return renderer;
}

export function initLowTier(renderer) {
  if (!renderer) throw new TypeError('initLowTier requires a WebGLRenderer');
  renderer.shadowMap.enabled = false;
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = 'srgb';
  renderer.toneMappingExposure = Math.min(1, renderer.toneMappingExposure || 1);
  return renderer;
}
