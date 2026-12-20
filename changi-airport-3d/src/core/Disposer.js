/**
 * Disposer.js — GPU resource teardown.
 *
 * Phase 10/11 requirement (memory management). Three.js does not garbage
 * collect GPU memory: geometries, materials, textures and render targets all
 * hold WebGL handles that survive until `.dispose()` is called explicitly.
 * Every one of those has a `.dispose()` method, so `disposeObject3D` walks a
 * subtree and frees everything exactly once — double-disposing a shared
 * material would break other zones still using it, hence the `seen` set.
 */

function releaseTexture(tex, seen) {
  if (!tex || seen.has(tex)) return;
  seen.add(tex);
  if (typeof tex.dispose === 'function') tex.dispose();
}

function releaseMaterial(material, seen) {
  if (!material || seen.has(material)) return;
  seen.add(material);

  // Standard material texture slots (map, normalMap, envMap, ...).
  for (const key of Object.keys(material)) {
    const value = material[key];
    if (value && value.isTexture) releaseTexture(value, seen);
  }

  // ShaderMaterial uniforms can hold textures too, and they are not enumerable
  // as own texture properties.
  if (material.uniforms) {
    for (const key of Object.keys(material.uniforms)) {
      const uniform = material.uniforms[key];
      const value = uniform && uniform.value;
      if (value && value.isTexture) releaseTexture(value, seen);
      else if (value && value.isRenderTargetTexture) releaseTexture(value, seen);
    }
  }
  if (typeof material.dispose === 'function') material.dispose();
}

/**
 * Recursively dispose a subtree's geometries, materials and textures.
 * @param {import('three').Object3D} root
 */
export function disposeObject3D(root) {
  if (!root) return;
  const seen = new Set();
  root.traverse((obj) => {
    if (obj.geometry) {
      if (seen.has(obj.geometry)) {
        // shared geometry: only shed the reference, do not dispose twice
      } else {
        seen.add(obj.geometry);
        obj.geometry.dispose();
      }
    }
    if (Array.isArray(obj.material)) {
      obj.material.forEach((m) => releaseMaterial(m, seen));
    } else if (obj.material) {
      releaseMaterial(obj.material, seen);
    }
  });
  if (root.parent) root.parent.remove(root);
}

/** Remove and dispose every child of a container, keeping the container. */
export function clearGroup(group) {
  if (!group) return;
  for (let i = group.children.length - 1; i >= 0; i--) {
    disposeObject3D(group.children[i]);
  }
  group.clear();
}
