import * as THREE from "three";
import type { SceneTheme } from "../theme";

export interface SceneChromeOptions {
  floorY: number;
  boundsY: number;
}

export interface SceneChrome {
  readonly hoverRing: THREE.Mesh;
  readonly gridVisible: boolean;
  setGridVisible(visible: boolean): void;
  toggleGrid(): boolean;
  applyTheme(theme: SceneTheme): void;
  dispose(): void;
}

export interface MaterialCache {
  get(color: string): THREE.MeshStandardMaterial;
  forEach(
    fn: (material: THREE.MeshStandardMaterial, color: string) => void,
  ): void;
  dispose(): void;
}

function disposeMaterial(mat: THREE.Material | THREE.Material[]): void {
  if (Array.isArray(mat)) {
    for (const m of mat) m.dispose();
  } else {
    mat.dispose();
  }
}

/**
 * Shared Three.js scene chrome lifecycle controller for desktop and WebXR engines.
 * Owns background, fog, lighting rig, grid helper, shadow-receiving floor,
 * wireframe workspace bounds, and the shared hover ring mesh.
 */
export function createSceneChrome(
  scene: THREE.Scene,
  theme: SceneTheme,
  options: SceneChromeOptions,
): SceneChrome {
  const bgColor = new THREE.Color(theme.bg);
  const fog = new THREE.Fog(theme.bg, 14, 30);
  scene.background = bgColor;
  scene.fog = fog;

  const hemi = new THREE.HemisphereLight(theme.hemiSky, theme.hemiGround, 0.9);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xffffff, 2.1);
  keyLight.position.set(4, 7, 5);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(1024, 1024);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(theme.rim, theme.rimIntensity);
  rimLight.position.set(-5, 3, -4);
  scene.add(rimLight);

  let grid = new THREE.GridHelper(14, 28, theme.gridCenter, theme.gridMain);
  scene.add(grid);

  const floorGeo = new THREE.PlaneGeometry(30, 30);
  const floorMat = new THREE.ShadowMaterial({ opacity: theme.floorOpacity });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = options.floorY;
  floor.receiveShadow = true;
  scene.add(floor);

  const boundsMat = new THREE.LineBasicMaterial({ color: theme.bounds });
  const boundsBox = new THREE.BoxGeometry(8.4, 5.4, 8);
  const boundsGeo = new THREE.EdgesGeometry(boundsBox);
  boundsBox.dispose();
  const bounds = new THREE.LineSegments(boundsGeo, boundsMat);
  bounds.position.y = options.boundsY;
  scene.add(bounds);

  const hoverRingGeo = new THREE.TorusGeometry(0.55, 0.025, 10, 40);
  const hoverRingMat = new THREE.MeshBasicMaterial({
    color: 0xb26a00,
    transparent: true,
    opacity: 0.9,
    depthTest: false,
  });
  const hoverRing = new THREE.Mesh(hoverRingGeo, hoverRingMat);
  hoverRing.visible = false;
  hoverRing.renderOrder = 998;
  scene.add(hoverRing);

  let disposed = false;

  return {
    hoverRing,
    get gridVisible(): boolean {
      return grid.visible;
    },
    setGridVisible(visible: boolean): void {
      grid.visible = visible;
    },
    toggleGrid(): boolean {
      grid.visible = !grid.visible;
      return grid.visible;
    },
    applyTheme(next: SceneTheme): void {
      if (disposed) return;
      bgColor.setHex(next.bg);
      fog.color.setHex(next.bg);
      hemi.color.setHex(next.hemiSky);
      hemi.groundColor.setHex(next.hemiGround);
      rimLight.color.setHex(next.rim);
      rimLight.intensity = next.rimIntensity;
      boundsMat.color.setHex(next.bounds);
      floorMat.opacity = next.floorOpacity;

      const gridWasVisible = grid.visible;
      scene.remove(grid);
      grid.geometry.dispose();
      disposeMaterial(grid.material);
      grid = new THREE.GridHelper(14, 28, next.gridCenter, next.gridMain);
      grid.visible = gridWasVisible;
      scene.add(grid);
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;

      scene.remove(floor);
      floorGeo.dispose();
      floorMat.dispose();

      scene.remove(bounds);
      boundsGeo.dispose();
      boundsMat.dispose();

      scene.remove(grid);
      grid.geometry.dispose();
      disposeMaterial(grid.material);

      scene.remove(hoverRing);
      hoverRingGeo.dispose();
      hoverRingMat.dispose();

      scene.remove(hemi);
      hemi.dispose();
      scene.remove(keyLight);
      keyLight.dispose();
      scene.remove(rimLight);
      rimLight.dispose();
    },
  };
}

/**
 * Shared cache of MeshStandardMaterial instances keyed by color string.
 * Optional `onCreate` hook allows desktop Studio flags to be applied on first creation.
 */
export function createMaterialCache(
  onCreate?: (material: THREE.MeshStandardMaterial) => void,
): MaterialCache {
  const cache = new Map<string, THREE.MeshStandardMaterial>();

  return {
    get(color: string): THREE.MeshStandardMaterial {
      const hit = cache.get(color);
      if (hit) return hit;
      const material = new THREE.MeshStandardMaterial({
        color: new THREE.Color(color),
        roughness: 0.32,
        metalness: 0.25,
      });
      onCreate?.(material);
      cache.set(color, material);
      return material;
    },
    forEach(
      fn: (material: THREE.MeshStandardMaterial, color: string) => void,
    ): void {
      cache.forEach((material, color) => fn(material, color));
    },
    dispose(): void {
      cache.forEach((material) => material.dispose());
      cache.clear();
    },
  };
}
