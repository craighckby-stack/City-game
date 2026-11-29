/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { Canvas, useFrame, ThreeElements } from '@react-three/fiber';
import { OrbitControls, PerspectiveCamera, Float } from '@react-three/drei';
import * as THREE from 'three';
import { MathUtils } from 'three';
import { Grid, BuildingType, WorldRules } from '../types';
import { GRID_SIZE, BUILDINGS, DEFAULT_WORLD_RULES } from '../constants';

declare global {
  namespace JSX {
    interface IntrinsicElements extends ThreeElements {}
  }
}

// --- Spherical World Constants & Projection Helpers ---
const PLANET_RADIUS = 5.0;
const MAX_LAT = THREE.MathUtils.degToRad(62);

const getHash = (x: number, y: number) => Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1;
const getRandomRange = (min: number, max: number) => Math.random() * (max - min) + min;

// Pre-allocated math helpers for zero-GC animation frames
const _up = new THREE.Vector3();
const _east = new THREE.Vector3();
const _south = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();
const _posA = new THREE.Vector3();
const _posB = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _yAxis = new THREE.Vector3(0, 1, 0);

const gridToLatLon = (gx: number, gy: number) => {
  const lon = (gx / GRID_SIZE) * Math.PI * 2;
  const lat = ((gy / (GRID_SIZE - 1)) - 0.5) * 2 * MAX_LAT;
  return { lat, lon };
};

const computeSurfaceTransform = (
  gx: number,
  gy: number,
  radiusOffset: number,
  outPos: THREE.Vector3,
  outQuat: THREE.Quaternion,
  headingAngle?: number
) => {
  const { lat, lon } = gridToLatLon(gx, gy);
  const cosLat = Math.cos(lat);
  const sinLat = Math.sin(lat);
  const cosLon = Math.cos(lon);
  const sinLon = Math.sin(lon);

  _up.set(cosLat * sinLon, sinLat, cosLat * cosLon).normalize();
  _east.set(cosLon, 0, -sinLon).normalize();
  _south.crossVectors(_east, _up).normalize();

  outPos.copy(_up).multiplyScalar(PLANET_RADIUS + radiusOffset);
  _mat4.makeBasis(_east, _up, _south);
  outQuat.setFromRotationMatrix(_mat4);

  if (headingAngle !== undefined) {
    const spin = new THREE.Quaternion().setFromAxisAngle(_yAxis, headingAngle);
    outQuat.multiply(spin);
  }
};

const getTilePose = (x: number, y: number, radiusOffset = 0) => {
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  computeSurfaceTransform(x, y, radiusOffset, pos, quat);
  const { lat } = gridToLatLon(x, y);
  const eastArc = ((PLANET_RADIUS * Math.PI * 2) / GRID_SIZE) * Math.cos(lat);
  const tileW = Math.min(1.5, Math.max(0.68, eastArc * 0.78));
  const tileD = 0.66;
  return { pos, quat, tileW, tileD };
};

// Shortest wrapped delta along X axis on the globe
const wrappedDeltaX = (fromX: number, toX: number) => {
  let d = toX - fromX;
  if (d > GRID_SIZE / 2) d -= GRID_SIZE;
  if (d < -GRID_SIZE / 2) d += GRID_SIZE;
  return d;
};

// Shared Geometries
const boxGeo = new THREE.BoxGeometry(1, 1, 1);
const tileUnitGeo = new THREE.BoxGeometry(1, 0.22, 1);
const cursorUnitGeo = new THREE.BoxGeometry(1, 0.03, 1);
const cylinderGeo = new THREE.CylinderGeometry(1, 1, 1, 10);
const coneGeo = new THREE.ConeGeometry(1, 1, 4);
const roundConeGeo = new THREE.ConeGeometry(1, 1, 10);
const sphereGeo = new THREE.SphereGeometry(1, 12, 12);
const octaGeo = new THREE.OctahedronGeometry(0.5, 0);
const torusGeo = new THREE.TorusGeometry(0.36, 0.06, 8, 16);

// Procedural equirectangular planet albedo texture (continents, ocean shelves, polar ice)
const createPlanetTexture = () => {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(w, h);
  const data = img.data;

  for (let py = 0; py < h; py++) {
    const v = py / (h - 1);
    const lat = (v - 0.5) * Math.PI;
    const absLat = Math.abs(lat);

    for (let px = 0; px < w; px++) {
      const u = px / w;
      const lon = u * Math.PI * 2;

      // Continuous 3D-sampled noise on sphere to avoid seam at lon=0/2pi
      const sx = Math.cos(lat) * Math.cos(lon);
      const sy = Math.sin(lat);
      const sz = Math.cos(lat) * Math.sin(lon);

      const n1 = Math.sin(sx * 3.1 + sy * 2.4) * Math.cos(sz * 3.3 - sx * 1.7);
      const n2 = Math.sin(sx * 7.2 - sz * 6.5) * 0.45 + Math.cos(sy * 8.1 + sz * 5.2) * 0.35;
      const elevation = n1 * 0.65 + n2 * 0.35;

      let r = 14;
      let g = 74;
      let b = 128;

      if (absLat > 1.16 + n2 * 0.08) {
        // Polar ice caps
        r = 226;
        g = 240;
        b = 250;
      } else if (elevation > 0.14) {
        // Continental land patches beneath the city sectors
        const lush = Math.min(1, (elevation - 0.14) * 2.2);
        r = Math.round(32 + lush * 24);
        g = Math.round(122 + lush * 48);
        b = Math.round(78 + lush * 16);
      } else if (elevation > -0.04) {
        // Shallow coastal shelf
        r = 20;
        g = 118;
        b = 158;
      } else {
        // Deep ocean
        const depth = Math.min(1, (-0.04 - elevation) * 1.5);
        r = Math.round(12 - depth * 6);
        g = Math.round(68 - depth * 28);
        b = Math.round(128 - depth * 32);
      }

      const idx = (py * w + px) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
};

// --- 1. Procedural Buildings (Era + Genome Aware) ---

const WindowBlock = React.memo(({
  position,
  scale,
  neonGlow = 20,
  buildingHue = 0,
  warmTint = false,
}: {
  position: [number, number, number];
  scale: [number, number, number];
  neonGlow?: number;
  buildingHue?: number;
  warmTint?: boolean;
}) => {
  const glowColor = useMemo(() => {
    const c = new THREE.Color(warmTint ? '#fbbf24' : '#bfdbfe');
    if (buildingHue !== 0) c.offsetHSL(buildingHue / 360, 0.2, 0);
    return c;
  }, [buildingHue, warmTint]);
  const intensity = 0.2 + (neonGlow / 100) * 1.45;
  return (
    <mesh geometry={boxGeo} position={position} scale={scale}>
      <meshStandardMaterial color={glowColor} emissive={glowColor} emissiveIntensity={intensity} roughness={0.15} metalness={0.6} />
    </mesh>
  );
});

const SmokeStack = ({ position }: { position: [number, number, number] }) => {
  const ref = useRef<THREE.Group>(null);
  useFrame(() => {
    if (ref.current) {
      ref.current.children.forEach((child, i) => {
        const cloud = child as THREE.Mesh;
        cloud.position.y += 0.01 + i * 0.005;
        cloud.scale.addScalar(0.005);

        const material = cloud.material as THREE.MeshStandardMaterial;
        if (material) {
          material.opacity -= 0.005;
          if (cloud.position.y > 1.4) {
            cloud.position.y = 0;
            cloud.scale.setScalar(0.1 + Math.random() * 0.1);
            material.opacity = 0.6;
          }
        }
      });
    }
  });

  return (
    <group position={position}>
      <mesh geometry={cylinderGeo} castShadow receiveShadow position={[0, 0.45, 0]} scale={[0.16, 0.9, 0.16]}>
        <meshStandardMaterial color="#4b5563" roughness={0.8} />
      </mesh>
      <group ref={ref} position={[0, 0.95, 0]}>
        {[0, 1, 2].map((i) => (
          <mesh key={i} geometry={sphereGeo} position={[Math.random() * 0.08, i * 0.35, Math.random() * 0.08]} scale={0.16}>
            <meshStandardMaterial color="#d1d5db" transparent opacity={0.6} flatShading />
          </mesh>
        ))}
      </group>
    </group>
  );
};

interface BuildingMeshProps {
  type: BuildingType;
  baseColor: string;
  x: number;
  y: number;
  opacity?: number;
  transparent?: boolean;
  buildingHue?: number;
  biomeHue?: number;
  neonGlow?: number;
  archStyle?: number;
  buildingTwist?: number;
  eraIndex?: number;
}

const FloatingIslandBase = ({
  phase,
  accentMat,
  neonColor,
  neonIntensity,
  children,
}: {
  phase: number;
  accentMat: THREE.Material;
  neonColor: THREE.Color;
  neonIntensity: number;
  children?: React.ReactNode;
}) => {
  const ref = useRef<THREE.Group>(null);
  useFrame((state) => {
    if (ref.current) {
      ref.current.position.y = 0.38 + Math.sin(state.clock.elapsedTime * 2.2 + phase) * 0.12;
    }
  });
  return (
    <group ref={ref}>
      <mesh material={accentMat} geometry={coneGeo} position={[0, -0.14, 0]} rotation={[Math.PI, Math.PI / 4, 0]} scale={[0.52, 0.3, 0.52]} castShadow />
      <mesh geometry={torusGeo} position={[0, -0.02, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[0.86, 0.86, 0.86]}>
        <meshStandardMaterial color={neonColor} emissive={neonColor} emissiveIntensity={neonIntensity} />
      </mesh>
      {children}
    </group>
  );
};

const ProceduralBuilding = React.memo(({
  type,
  baseColor,
  x,
  y,
  opacity = 1,
  transparent = false,
  buildingHue = 0,
  biomeHue = 0,
  neonGlow = 20,
  archStyle = 0,
  buildingTwist = 0,
  eraIndex = 0,
}: BuildingMeshProps) => {
  const hash = getHash(x, y);
  const variant = Math.floor(hash * 100);
  const rotation = Math.floor(hash * 4) * (Math.PI / 2) + (buildingTwist * Math.PI) / 180;

  const color = useMemo(() => {
    const c = new THREE.Color(baseColor);
    if (eraIndex <= 1 && archStyle === 0) {
      // Warmer earthy palette in Stone & Agricultural Ages
      c.lerp(new THREE.Color('#b45309'), 0.35);
    }
    c.offsetHSL(hash * 0.1 - 0.05 + buildingHue / 360, 0, hash * 0.16 - 0.08);
    return c;
  }, [baseColor, hash, buildingHue, eraIndex, archStyle]);

  const neonColor = useMemo(() => {
    const c = new THREE.Color(eraIndex <= 1 ? '#f59e0b' : '#38bdf8');
    c.offsetHSL(buildingHue / 360, 0.15, 0);
    return c;
  }, [buildingHue, eraIndex]);
  const neonIntensity = 0.3 + (neonGlow / 100) * 1.4;

  const parkGrass = useMemo(() => {
    const c = new THREE.Color('#86efac');
    c.offsetHSL(biomeHue / 360, 0, 0);
    return `#${c.getHexString()}`;
  }, [biomeHue]);

  const mainMat = useMemo(() => new THREE.MeshStandardMaterial({ color, flatShading: true, opacity, transparent, roughness: 0.78 }), [color, opacity, transparent]);
  const accentMat = useMemo(() => new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(0.7), flatShading: true, opacity, transparent, roughness: 0.9 }), [color, opacity, transparent]);
  const roofMat = useMemo(() => new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(0.52).offsetHSL(0, 0, -0.08), flatShading: true, opacity, transparent, roughness: 0.95 }), [color, opacity, transparent]);
  const glowMat = useMemo(() => new THREE.MeshStandardMaterial({ color: neonColor, emissive: neonColor, emissiveIntensity: neonIntensity, roughness: 0.2, opacity, transparent }), [neonColor, neonIntensity, opacity, transparent]);

  useEffect(() => {
    return () => {
      mainMat.dispose();
      accentMat.dispose();
      roofMat.dispose();
      glowMat.dispose();
    };
  }, [mainMat, accentMat, roofMat, glowMat]);

  const commonProps = { castShadow: true, receiveShadow: true };

  // Stone Age & Agricultural Age buildings when archStyle === 0
  const renderEarlyEraBuilding = () => {
    switch (type) {
      case BuildingType.Residential:
        return (
          <>
            {/* Stone/mud base + thatched round hut roof + warm hearth ember */}
            <mesh {...commonProps} material={accentMat} geometry={cylinderGeo} position={[0, 0.14, 0]} scale={[0.36, 0.28, 0.36]} />
            <mesh {...commonProps} material={mainMat} geometry={roundConeGeo} position={[0, 0.44, 0]} scale={[0.44, 0.46, 0.44]} />
            <WindowBlock position={[0, 0.12, 0.33]} scale={[0.14, 0.16, 0.06]} neonGlow={Math.max(40, neonGlow)} buildingHue={buildingHue} warmTint />
            {eraIndex === 1 && (
              <mesh {...commonProps} material={roofMat} geometry={boxGeo} position={[0.28, 0.15, 0.1]} scale={[0.24, 0.3, 0.24]} />
            )}
          </>
        );
      case BuildingType.Commercial:
        return (
          <>
            {/* Barter tent / granary market canopy */}
            <mesh {...commonProps} material={accentMat} geometry={boxGeo} position={[0, 0.18, 0]} scale={[0.68, 0.36, 0.54]} />
            <mesh {...commonProps} material={mainMat} geometry={coneGeo} position={[0, 0.52, 0]} scale={[0.52, 0.38, 0.52]} rotation={[0, Math.PI / 4, 0]} />
            <WindowBlock position={[0, 0.18, 0.29]} scale={[0.38, 0.18, 0.05]} neonGlow={Math.max(30, neonGlow)} buildingHue={buildingHue} warmTint />
          </>
        );
      case BuildingType.Industrial:
        return (
          <>
            {/* Stone quarry / primitive smelter kiln */}
            <mesh {...commonProps} material={roofMat} geometry={octaGeo} position={[-0.14, 0.22, 0]} scale={[0.5, 0.44, 0.5]} />
            <mesh {...commonProps} material={mainMat} geometry={roundConeGeo} position={[0.2, 0.35, 0.12]} scale={[0.22, 0.7, 0.22]} />
            <WindowBlock position={[0.2, 0.14, 0.28]} scale={[0.14, 0.14, 0.06]} neonGlow={Math.max(60, neonGlow)} buildingHue={buildingHue} warmTint />
          </>
        );
      default:
        return null;
    }
  };

  const renderClassicBuilding = () => {
    if (eraIndex <= 1) return renderEarlyEraBuilding();

    switch (type) {
      case BuildingType.Residential:
        if (variant < 33) {
          return (
            <>
              <mesh {...commonProps} material={mainMat} geometry={boxGeo} position={[0, 0.3, 0]} scale={[0.7, 0.6, 0.6]} />
              <mesh {...commonProps} material={roofMat} geometry={coneGeo} position={[0, 0.75, 0]} scale={[0.6, 0.4, 0.6]} rotation={[0, Math.PI / 4, 0]} />
              <WindowBlock position={[0.2, 0.3, 0.31]} scale={[0.15, 0.2, 0.05]} neonGlow={neonGlow} buildingHue={buildingHue} />
              <WindowBlock position={[-0.2, 0.3, 0.31]} scale={[0.15, 0.2, 0.05]} neonGlow={neonGlow} buildingHue={buildingHue} />
              <mesh {...commonProps} material={accentMat} geometry={boxGeo} position={[0, 0.1, 0.32]} scale={[0.15, 0.2, 0.05]} />
            </>
          );
        } else if (variant < 66) {
          return (
            <>
              <mesh {...commonProps} material={mainMat} geometry={boxGeo} position={[-0.1, 0.35, 0]} scale={[0.6, 0.7, 0.8]} />
              <mesh {...commonProps} material={accentMat} geometry={boxGeo} position={[0.25, 0.25, 0.1]} scale={[0.4, 0.5, 0.6]} />
              <WindowBlock position={[-0.1, 0.5, 0.41]} scale={[0.4, 0.2, 0.05]} neonGlow={neonGlow} buildingHue={buildingHue} />
            </>
          );
        } else {
          const stories = eraIndex >= 5 ? 1.35 : 1.0;
          return (
            <>
              <mesh {...commonProps} material={mainMat} geometry={boxGeo} position={[0, stories * 0.5, 0]} scale={[0.52, stories, 0.6]} />
              <mesh {...commonProps} material={roofMat} geometry={boxGeo} position={[0, stories + 0.05, 0]} scale={[0.56, 0.1, 0.65]} />
              <WindowBlock position={[0, stories * 0.7, 0.31]} scale={[0.3, 0.2, 0.05]} neonGlow={neonGlow} buildingHue={buildingHue} />
              <WindowBlock position={[0, stories * 0.3, 0.31]} scale={[0.3, 0.2, 0.05]} neonGlow={neonGlow} buildingHue={buildingHue} />
            </>
          );
        }

      case BuildingType.Commercial:
        if (variant < 40 || eraIndex >= 5) {
          const height = (eraIndex >= 5 ? 1.7 : 1.3) + hash * 1.3;
          return (
            <>
              <mesh {...commonProps} material={mainMat} geometry={boxGeo} position={[0, height / 2, 0]} scale={[0.68, height, 0.68]} />
              {Array.from({ length: Math.floor(height * 3) }).map((_, i) => (
                <WindowBlock key={i} position={[0, 0.2 + i * 0.3, 0]} scale={[0.7, 0.14, 0.7]} neonGlow={neonGlow} buildingHue={buildingHue} />
              ))}
              <mesh {...commonProps} material={accentMat} geometry={boxGeo} position={[0, height + 0.1, 0]} scale={[0.48, 0.18, 0.48]} />
            </>
          );
        } else if (variant < 70) {
          return (
            <>
              <mesh {...commonProps} material={mainMat} geometry={boxGeo} position={[0, 0.4, 0]} scale={[0.85, 0.8, 0.78]} />
              <WindowBlock position={[0, 0.3, 0.4]} scale={[0.76, 0.4, 0.05]} neonGlow={neonGlow} buildingHue={buildingHue} />
              <mesh {...commonProps} material={roofMat} geometry={boxGeo} position={[0, 0.55, 0.48]} scale={[0.85, 0.1, 0.2]} rotation={[Math.PI / 6, 0, 0]} />
            </>
          );
        } else {
          return (
            <>
              <mesh {...commonProps} material={mainMat} geometry={boxGeo} position={[-0.18, 0.5, -0.18]} scale={[0.5, 1, 0.5]} />
              <mesh {...commonProps} material={accentMat} geometry={boxGeo} position={[0.1, 0.3, 0.1]} scale={[0.68, 0.6, 0.68]} />
              <WindowBlock position={[0.1, 0.3, 0.45]} scale={[0.55, 0.3, 0.05]} neonGlow={neonGlow} buildingHue={buildingHue} />
            </>
          );
        }

      case BuildingType.Industrial:
        if (eraIndex >= 6) {
          // Present Day clean solar fab
          return (
            <>
              <mesh {...commonProps} material={mainMat} geometry={boxGeo} position={[0, 0.32, 0]} scale={[0.82, 0.64, 0.74]} />
              <mesh {...commonProps} material={glowMat} geometry={boxGeo} position={[0, 0.68, 0]} scale={[0.72, 0.06, 0.62]} rotation={[0.2, 0, 0]} />
              <mesh {...commonProps} material={accentMat} geometry={cylinderGeo} position={[0.26, 0.45, -0.2]} scale={[0.15, 0.9, 0.15]} />
            </>
          );
        }
        if (variant < 50) {
          return (
            <>
              <mesh {...commonProps} material={mainMat} geometry={boxGeo} position={[0, 0.38, 0]} scale={[0.84, 0.76, 0.74]} />
              <mesh {...commonProps} material={roofMat} geometry={boxGeo} position={[-0.18, 0.84, 0]} scale={[0.36, 0.2, 0.74]} rotation={[0, 0, Math.PI / 4]} />
              <mesh {...commonProps} material={roofMat} geometry={boxGeo} position={[0.18, 0.84, 0]} scale={[0.36, 0.2, 0.74]} rotation={[0, 0, Math.PI / 4]} />
              <SmokeStack position={[0.26, 0.38, 0.25]} />
            </>
          );
        } else {
          return (
            <>
              <mesh {...commonProps} material={mainMat} geometry={boxGeo} position={[-0.18, 0.3, 0]} scale={[0.48, 0.6, 0.82]} />
              <mesh {...commonProps} material={accentMat} geometry={cylinderGeo} position={[0.22, 0.4, -0.18]} scale={[0.18, 0.8, 0.18]} />
              <mesh {...commonProps} material={accentMat} geometry={cylinderGeo} position={[0.22, 0.4, 0.22]} scale={[0.18, 0.8, 0.18]} />
            </>
          );
        }
      default:
        return null;
    }
  };

  const renderSciFiDomes = () => {
    switch (type) {
      case BuildingType.Residential:
        return (
          <>
            <mesh {...commonProps} material={accentMat} geometry={cylinderGeo} position={[0, 0.15, 0]} scale={[0.42, 0.3, 0.42]} />
            <mesh {...commonProps} material={mainMat} geometry={sphereGeo} position={[0, 0.3, 0]} scale={[0.38, 0.34, 0.38]} />
            <mesh material={glowMat} geometry={torusGeo} position={[0, 0.28, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[1.05, 1.05, 1.05]} />
          </>
        );
      case BuildingType.Commercial: {
        const h = 1.1 + hash * 1.4;
        return (
          <>
            <mesh {...commonProps} material={mainMat} geometry={cylinderGeo} position={[0, h / 2, 0]} scale={[0.34, h, 0.34]} />
            <mesh {...commonProps} material={glowMat} geometry={sphereGeo} position={[0, h + 0.1, 0]} scale={[0.32, 0.28, 0.32]} />
            <mesh material={glowMat} geometry={torusGeo} position={[0, h * 0.55, 0]} rotation={[Math.PI / 2, 0.2, 0]} scale={[1.15, 1.15, 1.15]} />
            <mesh {...commonProps} material={accentMat} geometry={cylinderGeo} position={[0, h + 0.48, 0]} scale={[0.04, 0.45, 0.04]} />
          </>
        );
      }
      case BuildingType.Industrial:
        return (
          <>
            <mesh {...commonProps} material={mainMat} geometry={sphereGeo} position={[-0.12, 0.25, 0]} scale={[0.36, 0.28, 0.36]} />
            <mesh {...commonProps} material={accentMat} geometry={cylinderGeo} position={[0.22, 0.45, 0.15]} scale={[0.18, 0.9, 0.18]} />
            <mesh material={glowMat} geometry={torusGeo} position={[0.22, 0.82, 0.15]} rotation={[Math.PI / 2, 0, 0]} scale={[0.6, 0.6, 0.6]} />
          </>
        );
      default:
        return null;
    }
  };

  const renderCrystalPyramids = () => {
    switch (type) {
      case BuildingType.Residential:
        return (
          <>
            <mesh {...commonProps} material={mainMat} geometry={coneGeo} position={[0, 0.45, 0]} scale={[0.56, 0.9, 0.56]} />
            <mesh {...commonProps} material={glowMat} geometry={octaGeo} position={[0, 0.98, 0]} scale={[0.24, 0.36, 0.24]} />
          </>
        );
      case BuildingType.Commercial: {
        const h = 1.4 + hash * 1.6;
        return (
          <>
            <mesh {...commonProps} material={mainMat} geometry={coneGeo} position={[0, h / 2, 0]} scale={[0.52, h, 0.52]} />
            <mesh {...commonProps} material={glowMat} geometry={octaGeo} position={[0, h + 0.28, 0]} scale={[0.32, 0.55, 0.32]} />
            <mesh {...commonProps} material={accentMat} geometry={coneGeo} position={[0.26, 0.4, 0.2]} scale={[0.22, 0.8, 0.22]} />
          </>
        );
      }
      case BuildingType.Industrial:
        return (
          <>
            <mesh {...commonProps} material={mainMat} geometry={octaGeo} position={[0, 0.42, 0]} scale={[0.85, 0.85, 0.85]} />
            <mesh {...commonProps} material={roofMat} geometry={coneGeo} position={[-0.22, 0.6, -0.2]} scale={[0.24, 1.2, 0.24]} />
            <mesh {...commonProps} material={glowMat} geometry={octaGeo} position={[0.25, 0.78, 0.2]} scale={[0.26, 0.44, 0.26]} />
          </>
        );
      default:
        return null;
    }
  };

  if (type === BuildingType.Park) {
    const treeCount = 1 + Math.floor(hash * 3);
    const positions = [[-0.2, -0.2], [0.2, 0.2], [-0.2, 0.2], [0.2, -0.2]];

    return (
      <group rotation={[0, rotation, 0]}>
        <mesh receiveShadow rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.015, 0]}>
          <planeGeometry args={[0.85, 0.85]} />
          <meshStandardMaterial color={parkGrass} />
        </mesh>

        {variant < 35 && (
          <group position={[0, 0.05, 0]}>
            <mesh material={accentMat} geometry={cylinderGeo} scale={[0.34, 0.1, 0.34]} castShadow receiveShadow />
            <mesh material={glowMat} geometry={archStyle >= 1 || eraIndex === 0 ? octaGeo : cylinderGeo} position={[0, 0.14, 0]} scale={archStyle >= 1 || eraIndex === 0 ? [0.24, 0.28, 0.24] : [0.24, 0.05, 0.24]} />
          </group>
        )}

        {Array.from({ length: treeCount }).map((_, i) => {
          const pos = positions[i % positions.length];
          const scale = 0.5 + getHash(x + i, y - i) * 0.5;
          const treeColor = new THREE.Color('#166534').offsetHSL(biomeHue / 360, 0, getHash(x, y + i) * 0.2);
          const foliageGeo = archStyle === 1 ? sphereGeo : archStyle === 2 ? octaGeo : coneGeo;
          return (
            <group key={i} position={[pos[0], 0, pos[1]]} scale={scale} rotation={[0, getHash(i, x) * Math.PI, 0]}>
              <mesh castShadow receiveShadow geometry={cylinderGeo} position={[0, 0.15, 0]} scale={[0.08, 0.3, 0.08]}>
                <meshStandardMaterial color="#78350f" />
              </mesh>
              <mesh castShadow receiveShadow geometry={foliageGeo} position={[0, 0.42, 0]} scale={archStyle === 1 ? [0.24, 0.24, 0.24] : [0.4, 0.5, 0.4]}>
                <meshStandardMaterial color={treeColor} flatShading />
              </mesh>
              <mesh castShadow receiveShadow geometry={foliageGeo} position={[0, 0.66, 0]} scale={archStyle === 1 ? [0.18, 0.18, 0.18] : [0.3, 0.4, 0.3]}>
                <meshStandardMaterial color={treeColor} flatShading />
              </mesh>
            </group>
          );
        })}
      </group>
    );
  }

  if (type === BuildingType.Road || type === BuildingType.None) return null;

  const buildingBody = archStyle === 1
    ? renderSciFiDomes()
    : archStyle === 2
      ? renderCrystalPyramids()
      : renderClassicBuilding();

  return (
    <group rotation={[0, rotation, 0]}>
      {archStyle === 3 ? (
        <FloatingIslandBase phase={x + y * 0.7} accentMat={accentMat} neonColor={neonColor} neonIntensity={neonIntensity}>
          {buildingBody}
        </FloatingIslandBase>
      ) : (
        buildingBody
      )}
    </group>
  );
});

// --- 2. Planetary Road Bridges (wrapping seamlessly around the sphere) ---

const RoadConnections = React.memo(({ grid, eraIndex = 0 }: { grid: Grid; eraIndex?: number }) => {
  const segments = useMemo(() => {
    const out: { key: string; pos: THREE.Vector3; quat: THREE.Quaternion; length: number }[] = [];
    const dummy = new THREE.Object3D();

    for (let y = 0; y < GRID_SIZE; y++) {
      for (let x = 0; x < GRID_SIZE; x++) {
        if (grid[y][x].buildingType !== BuildingType.Road) continue;

        const nextX = (x + 1) % GRID_SIZE;
        if (grid[y][nextX].buildingType === BuildingType.Road) {
          computeSurfaceTransform(x, y, 0.135, _posA, dummy.quaternion);
          computeSurfaceTransform(nextX, y, 0.135, _posB, dummy.quaternion);
          _mid.addVectors(_posA, _posB).multiplyScalar(0.5);
          _mid.normalize().multiplyScalar(PLANET_RADIUS + 0.135);
          _dir.subVectors(_posB, _posA);
          const len = _dir.length();
          const up = _mid.clone().normalize();
          const fwd = _dir.clone().normalize();
          const right = new THREE.Vector3().crossVectors(up, fwd).normalize();
          _mat4.makeBasis(right, up, fwd);
          const quat = new THREE.Quaternion().setFromRotationMatrix(_mat4);
          out.push({ key: `rx-${x}-${y}`, pos: _mid.clone(), quat, length: len });
        }

        if (y + 1 < GRID_SIZE && grid[y + 1][x].buildingType === BuildingType.Road) {
          computeSurfaceTransform(x, y, 0.135, _posA, dummy.quaternion);
          computeSurfaceTransform(x, y + 1, 0.135, _posB, dummy.quaternion);
          _mid.addVectors(_posA, _posB).multiplyScalar(0.5);
          _mid.normalize().multiplyScalar(PLANET_RADIUS + 0.135);
          _dir.subVectors(_posB, _posA);
          const len = _dir.length();
          const up = _mid.clone().normalize();
          const fwd = _dir.clone().normalize();
          const right = new THREE.Vector3().crossVectors(up, fwd).normalize();
          _mat4.makeBasis(right, up, fwd);
          const quat = new THREE.Quaternion().setFromRotationMatrix(_mat4);
          out.push({ key: `ry-${x}-${y}`, pos: _mid.clone(), quat, length: len });
        }
      }
    }
    return out;
  }, [grid]);

  const roadColor = eraIndex === 0 ? '#785b3a' : eraIndex <= 2 ? '#57534e' : '#374151';
  const lineColor = eraIndex <= 1 ? '#a8a29e' : '#fbbf24';

  return (
    <group raycast={() => null}>
      {segments.map((seg) => (
        <group key={seg.key} position={seg.pos} quaternion={seg.quat}>
          <mesh geometry={boxGeo} scale={[0.34, 0.04, seg.length]} receiveShadow>
            <meshStandardMaterial color={roadColor} roughness={0.9} />
          </mesh>
          <mesh geometry={boxGeo} position={[0, 0.025, 0]} scale={[0.06, 0.01, seg.length * 0.85]}>
            <meshStandardMaterial color={lineColor} />
          </mesh>
        </group>
      ))}
    </group>
  );
});

// --- 3. Dynamic Planetary Traffic, Citizens, Clouds & Birds ---

const carColors = ['#ef4444', '#3b82f6', '#eab308', '#ffffff', '#1f2937', '#f97316'];

const MAX_CARS = 50;

const TrafficSystem = ({
  grid,
  densityBoost = 100,
  carScale = 100,
  citizenSpeed = 100,
  buildingHue = 0,
}: {
  grid: Grid;
  densityBoost?: number;
  carScale?: number;
  citizenSpeed?: number;
  buildingHue?: number;
}) => {
  const roadTiles = useMemo(() => {
    const roads: { x: number; y: number }[] = [];
    grid.forEach((row) =>
      row.forEach((tile) => {
        if (tile.buildingType === BuildingType.Road) roads.push({ x: tile.x, y: tile.y });
      })
    );
    return roads;
  }, [grid]);

  const carCount = Math.min(Math.max(roadTiles.length > 1 ? 1 : 0, Math.round(roadTiles.length * (densityBoost / 100))), MAX_CARS);
  const carsRef = useRef<THREE.InstancedMesh>(null);
  const carsState = useRef<Float32Array>(new Float32Array(MAX_CARS * 6));
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const scaleFactor = Math.max(0.4, Math.min(3, carScale / 100));
  const speedFactor = Math.max(0.4, Math.min(3.5, citizenSpeed / 100));

  useEffect(() => {
    if (roadTiles.length < 2) return;
    const newColors = new Float32Array(MAX_CARS * 3);

    for (let i = 0; i < MAX_CARS; i++) {
      const startNode = roadTiles[Math.floor(Math.random() * roadTiles.length)];
      carsState.current[i * 6 + 0] = startNode.x;
      carsState.current[i * 6 + 1] = startNode.y;
      carsState.current[i * 6 + 2] = startNode.x;
      carsState.current[i * 6 + 3] = startNode.y;
      carsState.current[i * 6 + 4] = 1;
      carsState.current[i * 6 + 5] = getRandomRange(0.01, 0.03);

      const color = new THREE.Color(carColors[Math.floor(Math.random() * carColors.length)]);
      if (buildingHue !== 0) color.offsetHSL(buildingHue / 360, 0.15, 0);
      newColors[i * 3] = color.r;
      newColors[i * 3 + 1] = color.g;
      newColors[i * 3 + 2] = color.b;
    }

    if (carsRef.current) {
      carsRef.current.count = carCount;
      carsRef.current.instanceColor = new THREE.InstancedBufferAttribute(newColors, 3);
      carsRef.current.frustumCulled = false;
    }
  }, [roadTiles, carCount, buildingHue]);

  useFrame(() => {
    if (!carsRef.current || roadTiles.length < 2 || carCount <= 0) return;
    carsRef.current.count = carCount;

    for (let i = 0; i < carCount; i++) {
      const idx = i * 6;
      if (idx + 5 >= carsState.current.length) break;

      let curX = carsState.current[idx];
      let curY = carsState.current[idx + 1];
      let tarX = carsState.current[idx + 2];
      let tarY = carsState.current[idx + 3];
      let progress = carsState.current[idx + 4];
      const rawSpeed = carsState.current[idx + 5] || 0.02;
      const speed = rawSpeed * speedFactor;

      if (!Number.isFinite(curX) || !Number.isFinite(curY) || !Number.isFinite(tarX) || !Number.isFinite(tarY) || !Number.isFinite(progress)) {
        const startNode = roadTiles[Math.floor(Math.random() * roadTiles.length)];
        curX = startNode.x;
        curY = startNode.y;
        tarX = startNode.x;
        tarY = startNode.y;
        progress = 1;
      }

      progress += speed;

      if (progress >= 1) {
        curX = tarX;
        curY = tarY;
        progress = 0;

        const neighbors = roadTiles.filter(
          (t) =>
            (Math.abs(wrappedDeltaX(curX, t.x)) === 1 && t.y === curY) ||
            (Math.abs(t.y - curY) === 1 && t.x === curX)
        );

        if (neighbors.length > 0) {
          const valid =
            neighbors.length > 1
              ? neighbors.filter(
                  (n) => Math.abs(wrappedDeltaX(carsState.current[idx], n.x)) > 0.1 || Math.abs(n.y - carsState.current[idx + 1]) > 0.1
                )
              : neighbors;
          const next = valid.length > 0 ? valid[Math.floor(Math.random() * valid.length)] : neighbors[0];
          tarX = next.x;
          tarY = next.y;
        } else {
          const rnd = roadTiles[Math.floor(Math.random() * roadTiles.length)];
          curX = rnd.x;
          curY = rnd.y;
          tarX = rnd.x;
          tarY = rnd.y;
        }
      }

      carsState.current[idx] = curX;
      carsState.current[idx + 1] = curY;
      carsState.current[idx + 2] = tarX;
      carsState.current[idx + 3] = tarY;
      carsState.current[idx + 4] = progress;

      const dx = wrappedDeltaX(curX, tarX);
      const dy = tarY - curY;
      const gx = (curX + dx * progress + GRID_SIZE) % GRID_SIZE;
      const gy = MathUtils.lerp(curY, tarY, progress);

      const angle = Math.atan2(dy, dx);
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      const offX = (-dy / len) * 0.08;
      const offY = (dx / len) * 0.08;

      computeSurfaceTransform(gx + offX, Math.max(0, Math.min(GRID_SIZE - 1, gy + offY)), 0.17 + 0.06 * scaleFactor, dummy.position, dummy.quaternion, -angle);
      dummy.scale.set(0.36 * scaleFactor, 0.12 * scaleFactor, 0.22 * scaleFactor);
      dummy.updateMatrix();
      carsRef.current.setMatrixAt(i, dummy.matrix);
    }
    carsRef.current.instanceMatrix.needsUpdate = true;
  });

  if (roadTiles.length < 2) return null;

  return (
    <instancedMesh ref={carsRef} args={[boxGeo, undefined, MAX_CARS]} castShadow frustumCulled={false} dispose={null}>
      <meshStandardMaterial roughness={0.5} metalness={0.3} />
    </instancedMesh>
  );
};

const clothesColors = ['#ef4444', '#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#ffffff'];
const MAX_AGENTS = 400;

const PopulationSystem = ({
  population,
  grid,
  densityBoost = 100,
  citizenScale = 100,
  citizenSpeed = 100,
  citizenShape = 0,
  buildingHue = 0,
}: {
  population: number;
  grid: Grid;
  densityBoost?: number;
  citizenScale?: number;
  citizenSpeed?: number;
  citizenShape?: number;
  buildingHue?: number;
}) => {
  const agentCount = Math.min(Math.floor((population / 2) * (densityBoost / 100)), MAX_AGENTS);
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const scaleFactor = Math.max(0.4, Math.min(4, citizenScale / 100));
  const speedFactor = Math.max(0.4, Math.min(3.5, citizenSpeed / 100));
  const activeGeo = citizenShape === 1 ? sphereGeo : citizenShape === 2 ? coneGeo : boxGeo;

  const walkableTiles = useMemo(() => {
    const tiles: { x: number; y: number }[] = [];
    grid.forEach((row) =>
      row.forEach((tile) => {
        if (tile.buildingType === BuildingType.Road || tile.buildingType === BuildingType.Park || tile.buildingType === BuildingType.None) {
          tiles.push({ x: tile.x, y: tile.y });
        }
      })
    );
    return tiles;
  }, [grid]);

  const agentsState = useRef<Float32Array>(new Float32Array(MAX_AGENTS * 6));
  const dummy = useMemo(() => new THREE.Object3D(), []);

  useEffect(() => {
    if (agentCount === 0 || walkableTiles.length === 0) return;
    const newColors = new Float32Array(MAX_AGENTS * 3);

    for (let i = 0; i < MAX_AGENTS; i++) {
      const t = walkableTiles[Math.floor(Math.random() * walkableTiles.length)];
      const x = t.x + getRandomRange(-0.25, 0.25);
      const y = t.y + getRandomRange(-0.25, 0.25);

      agentsState.current[i * 6 + 0] = x;
      agentsState.current[i * 6 + 1] = y;

      const tt = walkableTiles[Math.floor(Math.random() * walkableTiles.length)];
      agentsState.current[i * 6 + 2] = tt.x + getRandomRange(-0.25, 0.25);
      agentsState.current[i * 6 + 3] = tt.y + getRandomRange(-0.25, 0.25);

      agentsState.current[i * 6 + 4] = getRandomRange(0.005, 0.015);
      agentsState.current[i * 6 + 5] = Math.random() * Math.PI * 2;

      const c = new THREE.Color(clothesColors[Math.floor(Math.random() * clothesColors.length)]);
      if (buildingHue !== 0) c.offsetHSL(buildingHue / 360, 0.15, 0);
      newColors[i * 3] = c.r;
      newColors[i * 3 + 1] = c.g;
      newColors[i * 3 + 2] = c.b;
    }

    if (meshRef.current) {
      meshRef.current.count = agentCount;
      meshRef.current.instanceColor = new THREE.InstancedBufferAttribute(newColors, 3);
      meshRef.current.frustumCulled = false;
    }
  }, [agentCount, walkableTiles, buildingHue, citizenShape]);

  useFrame((state) => {
    if (!meshRef.current || agentCount === 0 || walkableTiles.length === 0) return;
    meshRef.current.count = agentCount;
    const time = state.clock.elapsedTime;

    for (let i = 0; i < agentCount; i++) {
      const idx = i * 6;
      if (idx + 5 >= agentsState.current.length) break;

      let x = agentsState.current[idx];
      let y = agentsState.current[idx + 1];
      let tx = agentsState.current[idx + 2];
      let ty = agentsState.current[idx + 3];
      const rawSpeed = agentsState.current[idx + 4] || 0.01;
      const speed = rawSpeed * speedFactor;
      const animOffset = agentsState.current[idx + 5] || 0;

      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(tx) || !Number.isFinite(ty)) {
        const t = walkableTiles[Math.floor(Math.random() * walkableTiles.length)];
        x = t.x;
        y = t.y;
        tx = t.x;
        ty = t.y;
      }

      const dx = wrappedDeltaX(x, tx);
      const dy = ty - y;
      const dist = Math.sqrt(dx * dx + dy * dy);

      if (dist < 0.12) {
        const tt = walkableTiles[Math.floor(Math.random() * walkableTiles.length)];
        tx = tt.x + getRandomRange(-0.25, 0.25);
        ty = tt.y + getRandomRange(-0.25, 0.25);
        agentsState.current[idx + 2] = tx;
        agentsState.current[idx + 3] = ty;
      } else {
        x = (x + (dx / dist) * speed + GRID_SIZE) % GRID_SIZE;
        y = Math.max(0, Math.min(GRID_SIZE - 1, y + (dy / dist) * speed));
        agentsState.current[idx] = x;
        agentsState.current[idx + 1] = y;
      }

      const bounce = Math.abs(Math.sin(time * 10 * speedFactor + animOffset)) * 0.025 * scaleFactor;
      const height = 0.18 * scaleFactor;
      const width = (citizenShape === 0 ? 0.075 : 0.1) * scaleFactor;

      computeSurfaceTransform(x, y, 0.14 + height / 2 + bounce, dummy.position, dummy.quaternion, -Math.atan2(dy, dx));
      dummy.scale.set(width, height, width);
      dummy.updateMatrix();
      meshRef.current.setMatrixAt(i, dummy.matrix);
    }
    meshRef.current.instanceMatrix.needsUpdate = true;
  });

  if (agentCount === 0) return null;

  return (
    <instancedMesh key={`pop-${citizenShape}`} ref={meshRef} args={[activeGeo, undefined, MAX_AGENTS]} castShadow frustumCulled={false} dispose={null}>
      <meshStandardMaterial roughness={0.7} />
    </instancedMesh>
  );
};

// Orbiting Planetary Clouds & Birds
const OrbitingCloud = ({
  orbitRadius,
  lat,
  phase,
  scale,
  speed,
}: {
  orbitRadius: number;
  lat: number;
  phase: number;
  scale: number;
  speed: number;
}) => {
  const group = useRef<THREE.Group>(null);
  const bubbles = useMemo(
    () =>
      Array.from({ length: 6 }).map(() => ({
        pos: [getRandomRange(-0.55, 0.55), getRandomRange(-0.12, 0.12), getRandomRange(-0.4, 0.4)] as [number, number, number],
        scale: getRandomRange(0.28, 0.55),
      })),
    []
  );

  useFrame((state) => {
    if (!group.current) return;
    const lon = state.clock.elapsedTime * speed + phase;
    const cl = Math.cos(lat);
    group.current.position.set(
      orbitRadius * cl * Math.sin(lon),
      orbitRadius * Math.sin(lat),
      orbitRadius * cl * Math.cos(lon)
    );
    group.current.lookAt(0, 0, 0);
  });

  return (
    <group ref={group} scale={scale}>
      {bubbles.map((b, i) => (
        <mesh key={i} geometry={sphereGeo} position={b.pos} scale={b.scale}>
          <meshStandardMaterial color="#f8fafc" flatShading opacity={0.88} transparent />
        </mesh>
      ))}
    </group>
  );
};

const OrbitingBird = ({
  orbitRadius,
  inclination,
  speed,
  offset,
  scale,
}: {
  orbitRadius: number;
  inclination: number;
  speed: number;
  offset: number;
  scale: number;
}) => {
  const ref = useRef<THREE.Group>(null);
  useFrame((state) => {
    if (!ref.current) return;
    const t = state.clock.elapsedTime * speed + offset;
    const x = Math.cos(t) * orbitRadius;
    const z = Math.sin(t) * orbitRadius * Math.cos(inclination);
    const y = Math.sin(t) * orbitRadius * Math.sin(inclination);
    ref.current.position.set(x, y, z);
    ref.current.lookAt(0, 0, 0);
    ref.current.scale.set(scale, scale * (1 + Math.sin(state.clock.elapsedTime * 14 + offset) * 0.25), scale);
  });

  return (
    <group ref={ref}>
      <mesh geometry={boxGeo} scale={[0.18, 0.04, 0.04]} position={[0.09, 0, 0]} rotation={[0, Math.PI / 4, 0]}>
        <meshBasicMaterial color="#e2e8f0" />
      </mesh>
      <mesh geometry={boxGeo} scale={[0.18, 0.04, 0.04]} position={[-0.09, 0, 0]} rotation={[0, -Math.PI / 4, 0]}>
        <meshBasicMaterial color="#e2e8f0" />
      </mesh>
    </group>
  );
};

const Starfield = React.memo(() => {
  const starGeo = useMemo(() => {
    const count = 650;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const r = 42 + Math.random() * 28;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
      positions[i * 3 + 2] = r * Math.cos(phi);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    return g;
  }, []);

  return (
    <points geometry={starGeo} raycast={() => null}>
      <pointsMaterial color="#e2e8f0" size={0.18} sizeAttenuation transparent opacity={0.8} />
    </points>
  );
});

const PlanetGlobe = React.memo(({
  biomeHue = 0,
  isNight = false,
  atmosphereColor,
}: {
  biomeHue?: number;
  isNight?: boolean;
  atmosphereColor: string;
}) => {
  const planetTex = useMemo(() => createPlanetTexture(), []);

  useEffect(() => {
    return () => {
      planetTex?.dispose();
    };
  }, [planetTex]);

  const tintColor = useMemo(() => {
    const c = new THREE.Color('#ffffff');
    if (biomeHue !== 0) {
      c.setHSL(((biomeHue / 360) % 1 + 1) % 1, 0.35, isNight ? 0.65 : 0.9);
    } else if (isNight) {
      c.set('#94a3b8');
    }
    return c;
  }, [biomeHue, isNight]);

  return (
    <group raycast={() => null}>
      <mesh receiveShadow>
        <sphereGeometry args={[PLANET_RADIUS - 0.02, 48, 32]} />
        <meshStandardMaterial
          map={planetTex || undefined}
          color={tintColor}
          roughness={0.62}
          metalness={0.12}
        />
      </mesh>
      {/* Subtle atmospheric halo around the world */}
      <mesh>
        <sphereGeometry args={[PLANET_RADIUS * 1.075, 32, 24]} />
        <meshBasicMaterial color={atmosphereColor} side={THREE.BackSide} transparent opacity={0.28} depthWrite={false} />
      </mesh>
    </group>
  );
});

const EnvironmentEffects = ({
  biomeHue = 0,
  isNight = false,
  cloudScale = 100,
  birdScale = 100,
  atmosphereColor,
}: {
  biomeHue?: number;
  isNight?: boolean;
  cloudScale?: number;
  birdScale?: number;
  atmosphereColor: string;
}) => {
  const cScale = Math.max(0.35, Math.min(3, cloudScale / 100));
  const bScale = Math.max(0.4, Math.min(3.5, birdScale / 100));

  return (
    <group raycast={() => null}>
      <Starfield />
      <PlanetGlobe biomeHue={biomeHue} isNight={isNight} atmosphereColor={atmosphereColor} />

      {/* Orbiting Clouds */}
      <OrbitingCloud orbitRadius={PLANET_RADIUS + 1.55} lat={0.35} phase={0.2} scale={1.1 * cScale} speed={0.07} />
      <OrbitingCloud orbitRadius={PLANET_RADIUS + 1.75} lat={-0.42} phase={2.1} scale={0.95 * cScale} speed={0.055} />
      <OrbitingCloud orbitRadius={PLANET_RADIUS + 1.65} lat={0.12} phase={4.3} scale={1.25 * cScale} speed={0.065} />
      <OrbitingCloud orbitRadius={PLANET_RADIUS + 1.85} lat={-0.18} phase={5.4} scale={0.85 * cScale} speed={0.08} />

      {/* Orbiting Birds */}
      <OrbitingBird orbitRadius={PLANET_RADIUS + 1.05} inclination={0.45} speed={0.26} offset={0} scale={bScale} />
      <OrbitingBird orbitRadius={PLANET_RADIUS + 1.12} inclination={0.45} speed={0.26} offset={0.25} scale={bScale} />
      <OrbitingBird orbitRadius={PLANET_RADIUS + 1.08} inclination={-0.55} speed={0.22} offset={2.1} scale={bScale} />
    </group>
  );
};

// --- 4. World Sector Tile & Hover Cursor ---

interface GroundTileProps {
  type: BuildingType;
  x: number;
  y: number;
  biomeHue?: number;
  terrainRelief?: number;
  eraIndex?: number;
  onHover: (x: number, y: number) => void;
  onLeave: () => void;
  onClick: (x: number, y: number) => void;
}

const GroundTile = React.memo(({
  type,
  x,
  y,
  biomeHue = 0,
  terrainRelief = 100,
  eraIndex = 0,
  onHover,
  onLeave,
  onClick,
}: GroundTileProps) => {
  const noise = getHash(x, y);

  let baseHex = '#10b981';
  let surfaceOffset = 0.02;

  if (type === BuildingType.None) {
    baseHex = noise > 0.7 ? '#059669' : noise > 0.3 ? '#10b981' : '#34d399';
    surfaceOffset = 0.01 + noise * 0.14 * (terrainRelief / 100);
  } else if (type === BuildingType.Road) {
    baseHex = eraIndex === 0 ? '#785b3a' : eraIndex <= 2 ? '#57534e' : '#374151';
    surfaceOffset = 0.05;
  } else {
    baseHex = eraIndex <= 1 ? '#d6c7b2' : '#d1d5db';
    surfaceOffset = 0.06;
  }

  const { pos, quat, tileW, tileD } = useMemo(() => getTilePose(x, y, surfaceOffset), [x, y, surfaceOffset]);

  const color = useMemo(() => {
    if (biomeHue === 0) return baseHex;
    const c = new THREE.Color(baseHex);
    if (type === BuildingType.None) {
      c.offsetHSL(biomeHue / 360, 0, 0);
    } else {
      const tint = new THREE.Color('#34d399').offsetHSL(biomeHue / 360, 0.25, 0);
      c.lerp(tint, 0.16);
    }
    return `#${c.getHexString()}`;
  }, [baseHex, biomeHue, type]);

  return (
    <mesh
      geometry={tileUnitGeo}
      dispose={null}
      position={pos}
      quaternion={quat}
      scale={[tileW, 1, tileD]}
      receiveShadow
      onPointerEnter={(e) => {
        e.stopPropagation();
        onHover(x, y);
      }}
      onPointerOut={(e) => {
        e.stopPropagation();
        onLeave();
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (e.delta <= 6) onClick(x, y);
      }}
    >
      <meshStandardMaterial color={color} flatShading roughness={0.95} />
    </mesh>
  );
});

const Cursor = ({ x, y, color }: { x: number; y: number; color: string }) => {
  const { pos, quat, tileW, tileD } = useMemo(() => getTilePose(x, y, 0.16), [x, y]);
  return (
    <mesh geometry={cursorUnitGeo} dispose={null} position={pos} quaternion={quat} scale={[tileW * 1.04, 1, tileD * 1.04]} raycast={() => null}>
      <meshBasicMaterial color={color} transparent opacity={0.45} depthWrite={false} />
    </mesh>
  );
};

// --- 5. Main Planetary Map Component ---

interface IsoMapProps {
  grid: Grid;
  onTileClick: (x: number, y: number) => void;
  hoveredTool: BuildingType;
  population: number;
  worldRules?: WorldRules;
  eraIndex?: number;
}

const getAtmosphereForHour = (sunHour: number) => {
  const clamped = Math.min(21, Math.max(5, sunHour));
  const t = (clamped - 5) / 16;
  const sunX = Math.cos((t - 0.5) * Math.PI) * 24;
  const sunY = Math.max(5, Math.sin(t * Math.PI) * 24);
  const isNight = clamped >= 19 || clamped <= 6;
  const isGolden = !isNight && (clamped >= 16 || clamped <= 7.5);

  if (isNight) {
    return {
      spaceColor: '#020617',
      haloColor: '#6366f1',
      ambientColor: '#818cf8',
      groundFillColor: '#1e1b4b',
      ambientIntensity: 0.78,
      sunColor: '#c7d2fe',
      sunIntensity: 1.25,
      sunPos: [sunX, sunY, 12] as [number, number, number],
      isNight: true,
    };
  }
  if (isGolden) {
    return {
      spaceColor: '#1e112a',
      haloColor: '#f97316',
      ambientColor: '#fed7aa',
      groundFillColor: '#312e81',
      ambientIntensity: 0.85,
      sunColor: '#fdba74',
      sunIntensity: 2.3,
      sunPos: [sunX, sunY, 14] as [number, number, number],
      isNight: false,
    };
  }
  return {
    spaceColor: '#041326',
    haloColor: '#38bdf8',
    ambientColor: '#dbeafe',
    groundFillColor: '#1e3a5f',
    ambientIntensity: 0.9,
    sunColor: '#fffbeb',
    sunIntensity: 2.2,
    sunPos: [sunX, sunY, 14] as [number, number, number],
    isNight: false,
  };
};

const IsoMap: React.FC<IsoMapProps> = ({
  grid,
  onTileClick,
  hoveredTool,
  population,
  worldRules = DEFAULT_WORLD_RULES,
  eraIndex = 0,
}) => {
  const [hoveredTile, setHoveredTile] = useState<{ x: number; y: number } | null>(null);
  const [contextLost, setContextLost] = useState(false);

  const handleHover = useCallback((x: number, y: number) => {
    setHoveredTile({ x, y });
  }, []);

  const handleLeave = useCallback(() => {
    setHoveredTile(null);
  }, []);

  const showPreview = hoveredTile && grid[hoveredTile.y]?.[hoveredTile.x]?.buildingType === BuildingType.None && hoveredTool !== BuildingType.None;
  const previewColor = showPreview ? (BUILDINGS[hoveredTool]?.color || 'white') : 'white';
  const isBulldoze = hoveredTool === BuildingType.None;

  const previewPose = useMemo(
    () => (hoveredTile ? getTilePose(hoveredTile.x, hoveredTile.y, 0.18) : null),
    [hoveredTile]
  );

  const atmosphere = useMemo(() => getAtmosphereForHour(worldRules.sunHour), [worldRules.sunHour]);
  const buildingYScale = Math.max(0.6, Math.min(1.8, worldRules.buildingScale / 100));

  if (contextLost) {
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950 text-white p-6 text-center z-0">
        <p className="text-sm font-bold text-amber-300 mb-2">3D Graphics Context Paused</p>
        <p className="text-xs text-slate-300 mb-4 max-w-sm">Your device reset the WebGL renderer to free memory. Click below to restore the 3D planet.</p>
        <button
          onClick={() => setContextLost(false)}
          className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-bold uppercase tracking-wider"
        >
          Restore 3D Planet
        </button>
      </div>
    );
  }

  return (
    <div className="absolute inset-0 touch-none transition-colors duration-1000" style={{ backgroundColor: atmosphere.spaceColor }}>
      <Canvas
        shadows
        dpr={[1, 1.5]}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        onCreated={({ gl }) => {
          const dom = gl.domElement;
          dom.addEventListener('webglcontextlost', (ev) => {
            ev.preventDefault();
            setContextLost(true);
          });
          dom.addEventListener('webglcontextrestored', () => {
            setContextLost(false);
          });
        }}
      >
        <color attach="background" args={[atmosphere.spaceColor]} />
        <fog attach="fog" args={[atmosphere.spaceColor, 34, 88]} />
        <PerspectiveCamera makeDefault position={[0, 4.5, 13.5]} fov={45} near={0.1} far={200} />

        <OrbitControls
          enablePan={false}
          enableRotate={true}
          enableZoom={true}
          enableDamping={true}
          dampingFactor={0.07}
          minDistance={7.8}
          maxDistance={24}
          minPolarAngle={0.12}
          maxPolarAngle={Math.PI - 0.12}
          target={[0, 0, 0]}
        />

        <hemisphereLight args={[atmosphere.ambientColor, atmosphere.groundFillColor, atmosphere.ambientIntensity]} />
        <directionalLight
          castShadow
          position={atmosphere.sunPos}
          intensity={atmosphere.sunIntensity}
          color={atmosphere.sunColor}
          shadow-mapSize={[1024, 1024]}
          shadow-bias={-0.0005}
          shadow-normalBias={0.02}
          shadow-camera-left={-9}
          shadow-camera-right={9}
          shadow-camera-top={9}
          shadow-camera-bottom={-9}
        />
        <directionalLight position={[-12, -8, -10]} intensity={0.45} color={atmosphere.haloColor} />

        <EnvironmentEffects
          biomeHue={worldRules.biomeHue}
          isNight={atmosphere.isNight}
          cloudScale={worldRules.cloudScale}
          birdScale={worldRules.birdScale}
          atmosphereColor={atmosphere.haloColor}
        />

        <group>
          {grid.map((row, y) =>
            row.map((tile, x) => {
              const hasBuilding = tile.buildingType !== BuildingType.None && tile.buildingType !== BuildingType.Road;
              const pose = hasBuilding ? getTilePose(x, y, 0.17) : null;

              return (
                <React.Fragment key={`${x}-${y}`}>
                  <GroundTile
                    type={tile.buildingType}
                    x={x}
                    y={y}
                    biomeHue={worldRules.biomeHue}
                    terrainRelief={worldRules.terrainRelief}
                    eraIndex={eraIndex}
                    onHover={handleHover}
                    onLeave={handleLeave}
                    onClick={onTileClick}
                  />

                  {hasBuilding && pose && (
                    <group
                      position={pose.pos}
                      quaternion={pose.quat}
                      scale={[0.72, 0.72 * buildingYScale, 0.72]}
                      raycast={() => null}
                    >
                      <ProceduralBuilding
                        type={tile.buildingType}
                        baseColor={BUILDINGS[tile.buildingType]?.color || '#f87171'}
                        x={x}
                        y={y}
                        buildingHue={worldRules.buildingHue}
                        biomeHue={worldRules.biomeHue}
                        neonGlow={worldRules.neonGlow}
                        archStyle={worldRules.archStyle}
                        buildingTwist={worldRules.buildingTwist}
                        eraIndex={eraIndex}
                      />
                    </group>
                  )}
                </React.Fragment>
              );
            })
          )}

          <RoadConnections grid={grid} eraIndex={eraIndex} />

          <group raycast={() => null}>
            <TrafficSystem
              grid={grid}
              densityBoost={worldRules.densityBoost}
              carScale={worldRules.carScale}
              citizenSpeed={worldRules.citizenSpeed}
              buildingHue={worldRules.buildingHue}
            />
            <PopulationSystem
              population={population}
              grid={grid}
              densityBoost={worldRules.densityBoost}
              citizenScale={worldRules.citizenScale}
              citizenSpeed={worldRules.citizenSpeed}
              citizenShape={worldRules.citizenShape}
              buildingHue={worldRules.buildingHue}
            />

            {showPreview && hoveredTile && previewPose && (
              <group position={previewPose.pos} quaternion={previewPose.quat} scale={[0.72, 0.72 * buildingYScale, 0.72]}>
                <Float speed={3} rotationIntensity={0} floatIntensity={0.08} floatingRange={[0, 0.08]}>
                  <ProceduralBuilding
                    type={hoveredTool}
                    baseColor={previewColor}
                    x={hoveredTile.x}
                    y={hoveredTile.y}
                    transparent
                    opacity={0.7}
                    buildingHue={worldRules.buildingHue}
                    biomeHue={worldRules.biomeHue}
                    neonGlow={worldRules.neonGlow}
                    archStyle={worldRules.archStyle}
                    buildingTwist={worldRules.buildingTwist}
                    eraIndex={eraIndex}
                  />
                </Float>
              </group>
            )}

            {hoveredTile && (
              <Cursor
                x={hoveredTile.x}
                y={hoveredTile.y}
                color={isBulldoze ? '#ef4444' : showPreview ? '#ffffff' : '#000000'}
              />
            )}
          </group>
        </group>
      </Canvas>
    </div>
  );
};

export default IsoMap;