import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { SCENE_THEMES } from "../theme";
import { createMaterialCache, createSceneChrome } from "./sceneChrome";

function findChild<T extends THREE.Object3D>(
  scene: THREE.Scene,
  predicate: (obj: THREE.Object3D) => obj is T,
): T | undefined {
  return scene.children.find(predicate);
}

describe("createSceneChrome", () => {
  it("builds desktop scene chrome with exact lighting, shadows, hoverRing, and Y-offsets", () => {
    const scene = new THREE.Scene();
    const theme = SCENE_THEMES.light;
    const chrome = createSceneChrome(scene, theme, {
      floorY: -2.6,
      boundsY: 0,
    });

    expect((scene.background as THREE.Color).getHex()).toBe(theme.bg);
    expect(scene.fog).toBeInstanceOf(THREE.Fog);
    const fog = scene.fog as THREE.Fog;
    expect(fog.color.getHex()).toBe(theme.bg);
    expect(fog.near).toBe(14);
    expect(fog.far).toBe(30);

    const hemi = findChild(
      scene,
      (o): o is THREE.HemisphereLight => o instanceof THREE.HemisphereLight,
    );
    expect(hemi).toBeDefined();
    expect(hemi!.color.getHex()).toBe(theme.hemiSky);
    expect(hemi!.groundColor.getHex()).toBe(theme.hemiGround);
    expect(hemi!.intensity).toBeCloseTo(0.9);

    const dirLights = scene.children.filter(
      (o): o is THREE.DirectionalLight => o instanceof THREE.DirectionalLight,
    );
    expect(dirLights).toHaveLength(2);
    const keyLight = dirLights.find((l) => l.castShadow);
    const rimLight = dirLights.find((l) => !l.castShadow);
    expect(keyLight).toBeDefined();
    expect(keyLight!.color.getHex()).toBe(0xffffff);
    expect(keyLight!.intensity).toBeCloseTo(2.1);
    expect(keyLight!.position.toArray()).toEqual([4, 7, 5]);
    expect(keyLight!.shadow.mapSize.x).toBe(1024);
    expect(keyLight!.shadow.mapSize.y).toBe(1024);

    expect(rimLight).toBeDefined();
    expect(rimLight!.color.getHex()).toBe(theme.rim);
    expect(rimLight!.intensity).toBeCloseTo(theme.rimIntensity);
    expect(rimLight!.position.toArray()).toEqual([-5, 3, -4]);

    const floor = findChild(
      scene,
      (o): o is THREE.Mesh =>
        o instanceof THREE.Mesh && o.material instanceof THREE.ShadowMaterial,
    );
    expect(floor).toBeDefined();
    expect(floor!.position.y).toBeCloseTo(-2.6);
    expect(floor!.rotation.x).toBeCloseTo(-Math.PI / 2);
    expect(floor!.receiveShadow).toBe(true);
    expect((floor!.material as THREE.ShadowMaterial).opacity).toBeCloseTo(
      theme.floorOpacity,
    );

    const bounds = findChild(
      scene,
      (o): o is THREE.LineSegments =>
        o instanceof THREE.LineSegments && !(o instanceof THREE.GridHelper),
    );
    expect(bounds).toBeDefined();
    expect(bounds!.position.y).toBe(0);
    expect(bounds!.geometry).toBeInstanceOf(THREE.EdgesGeometry);
    expect((bounds!.material as THREE.LineBasicMaterial).color.getHex()).toBe(
      theme.bounds,
    );

    expect(chrome.hoverRing.parent).toBe(scene);
    expect(chrome.hoverRing.visible).toBe(false);
    expect(chrome.hoverRing.renderOrder).toBe(998);
    expect(chrome.hoverRing.geometry).toBeInstanceOf(THREE.TorusGeometry);
    const hoverMat = chrome.hoverRing.material as THREE.MeshBasicMaterial;
    expect(hoverMat.color.getHex()).toBe(0xb26a00);
    expect(hoverMat.transparent).toBe(true);
    expect(hoverMat.opacity).toBeCloseTo(0.9);
    expect(hoverMat.depthTest).toBe(false);

    expect(chrome.gridVisible).toBe(true);
  });

  it("applies VR floorY and boundsY offsets", () => {
    const scene = new THREE.Scene();
    createSceneChrome(scene, SCENE_THEMES.light, {
      floorY: -1.4,
      boundsY: 0.4,
    });

    const floor = findChild(
      scene,
      (o): o is THREE.Mesh =>
        o instanceof THREE.Mesh && o.material instanceof THREE.ShadowMaterial,
    );
    const bounds = findChild(
      scene,
      (o): o is THREE.LineSegments =>
        o instanceof THREE.LineSegments && !(o instanceof THREE.GridHelper),
    );
    expect(floor!.position.y).toBeCloseTo(-1.4);
    expect(bounds!.position.y).toBeCloseTo(0.4);
  });

  it("re-skins colors and replaces GridHelper on applyTheme while preserving grid visibility", () => {
    const scene = new THREE.Scene();
    const chrome = createSceneChrome(scene, SCENE_THEMES.light, {
      floorY: -2.6,
      boundsY: 0,
    });

    const firstGrid = findChild(
      scene,
      (o): o is THREE.GridHelper => o instanceof THREE.GridHelper,
    )!;
    const firstGridGeoDispose = vi.spyOn(firstGrid.geometry, "dispose");
    const firstGridMatDispose = vi.spyOn(
      firstGrid.material as THREE.Material,
      "dispose",
    );

    expect(chrome.toggleGrid()).toBe(false);
    expect(chrome.gridVisible).toBe(false);

    const dark = SCENE_THEMES.dark;
    chrome.applyTheme(dark);

    expect((scene.background as THREE.Color).getHex()).toBe(dark.bg);
    expect((scene.fog as THREE.Fog).color.getHex()).toBe(dark.bg);

    const hemi = findChild(
      scene,
      (o): o is THREE.HemisphereLight => o instanceof THREE.HemisphereLight,
    )!;
    expect(hemi.color.getHex()).toBe(dark.hemiSky);
    expect(hemi.groundColor.getHex()).toBe(dark.hemiGround);

    const rimLight = scene.children.find(
      (o): o is THREE.DirectionalLight =>
        o instanceof THREE.DirectionalLight && !o.castShadow,
    )!;
    expect(rimLight.color.getHex()).toBe(dark.rim);
    expect(rimLight.intensity).toBeCloseTo(dark.rimIntensity);

    const floor = findChild(
      scene,
      (o): o is THREE.Mesh =>
        o instanceof THREE.Mesh && o.material instanceof THREE.ShadowMaterial,
    )!;
    expect((floor.material as THREE.ShadowMaterial).opacity).toBeCloseTo(
      dark.floorOpacity,
    );

    const bounds = findChild(
      scene,
      (o): o is THREE.LineSegments =>
        o instanceof THREE.LineSegments && !(o instanceof THREE.GridHelper),
    )!;
    expect((bounds.material as THREE.LineBasicMaterial).color.getHex()).toBe(
      dark.bounds,
    );

    const secondGrid = findChild(
      scene,
      (o): o is THREE.GridHelper => o instanceof THREE.GridHelper,
    )!;
    expect(secondGrid).not.toBe(firstGrid);
    expect(firstGrid.parent).toBeNull();
    expect(firstGridGeoDispose).toHaveBeenCalledTimes(1);
    expect(firstGridMatDispose).toHaveBeenCalledTimes(1);
    expect(secondGrid.visible).toBe(false);
    expect(chrome.gridVisible).toBe(false);

    chrome.setGridVisible(true);
    expect(secondGrid.visible).toBe(true);
    chrome.applyTheme(SCENE_THEMES.light);
    expect(chrome.gridVisible).toBe(true);
  });

  it("disposes all owned geometries, materials, and lights without touching unrelated scene meshes", () => {
    const scene = new THREE.Scene();
    const chrome = createSceneChrome(scene, SCENE_THEMES.light, {
      floorY: -2.6,
      boundsY: 0,
    });

    // Simulate desktop clipHelper PlaneGeometry living directly on scene
    const clipHelperGeo = new THREE.PlaneGeometry(9, 9);
    const clipHelperMat = new THREE.MeshBasicMaterial({ color: 0x0ea5e9 });
    const clipHelper = new THREE.Mesh(clipHelperGeo, clipHelperMat);
    scene.add(clipHelper);
    const clipGeoDispose = vi.spyOn(clipHelperGeo, "dispose");
    const clipMatDispose = vi.spyOn(clipHelperMat, "dispose");

    const floor = findChild(
      scene,
      (o): o is THREE.Mesh =>
        o instanceof THREE.Mesh && o.material instanceof THREE.ShadowMaterial,
    )!;
    const bounds = findChild(
      scene,
      (o): o is THREE.LineSegments =>
        o instanceof THREE.LineSegments && !(o instanceof THREE.GridHelper),
    )!;
    const grid = findChild(
      scene,
      (o): o is THREE.GridHelper => o instanceof THREE.GridHelper,
    )!;
    const lights = scene.children.filter(
      (o): o is THREE.Light => o instanceof THREE.Light,
    );
    expect(lights).toHaveLength(3);

    const spies = [
      vi.spyOn(floor.geometry, "dispose"),
      vi.spyOn(floor.material as THREE.Material, "dispose"),
      vi.spyOn(bounds.geometry, "dispose"),
      vi.spyOn(bounds.material as THREE.Material, "dispose"),
      vi.spyOn(grid.geometry, "dispose"),
      vi.spyOn(grid.material as THREE.Material, "dispose"),
      vi.spyOn(chrome.hoverRing.geometry, "dispose"),
      vi.spyOn(chrome.hoverRing.material as THREE.Material, "dispose"),
      ...lights.map((l) => vi.spyOn(l, "dispose")),
    ];

    chrome.dispose();
    // Second dispose is a safe no-op
    chrome.dispose();

    for (const spy of spies) {
      expect(spy).toHaveBeenCalledTimes(1);
    }
    expect(scene.children).toEqual([clipHelper]);
    expect(clipGeoDispose).not.toHaveBeenCalled();
    expect(clipMatDispose).not.toHaveBeenCalled();
  });
});

describe("createMaterialCache", () => {
  it("caches MeshStandardMaterial instances with default PBR params and calls onCreate once per key", () => {
    const onCreate = vi.fn((m: THREE.MeshStandardMaterial) => {
      m.wireframe = true;
    });
    const cache = createMaterialCache(onCreate);

    const blue1 = cache.get("#2563eb");
    const blue2 = cache.get("#2563eb");
    const red = cache.get("#dc2626");

    expect(blue1).toBe(blue2);
    expect(blue1).not.toBe(red);
    expect(blue1).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(blue1.roughness).toBeCloseTo(0.32);
    expect(blue1.metalness).toBeCloseTo(0.25);
    expect(blue1.wireframe).toBe(true);
    expect(onCreate).toHaveBeenCalledTimes(2);
    expect(onCreate).toHaveBeenNthCalledWith(1, blue1);
    expect(onCreate).toHaveBeenNthCalledWith(2, red);
  });

  it("iterates via forEach and disposes + clears all cached materials on dispose", () => {
    const cache = createMaterialCache();
    const m1 = cache.get("#111111");
    const m2 = cache.get("#222222");

    const seen: string[] = [];
    cache.forEach((mat, color) => {
      seen.push(color);
      mat.wireframe = true;
    });
    expect(seen).toEqual(["#111111", "#222222"]);
    expect(m1.wireframe).toBe(true);
    expect(m2.wireframe).toBe(true);

    const d1 = vi.spyOn(m1, "dispose");
    const d2 = vi.spyOn(m2, "dispose");
    cache.dispose();

    expect(d1).toHaveBeenCalledTimes(1);
    expect(d2).toHaveBeenCalledTimes(1);

    // Cache was cleared, so a new lookup allocates a fresh material
    const m1Fresh = cache.get("#111111");
    expect(m1Fresh).not.toBe(m1);
  });
});
