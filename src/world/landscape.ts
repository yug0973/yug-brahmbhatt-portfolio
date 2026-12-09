/**
 * The land under the sky: three low-poly ridge silhouettes and a ground
 * plane. No city, no buildings, only hills and a treeline.
 *
 *   far    long soft ridges, mostly fog, peeking above the horizon band
 *   mid    rolling hills with a sparse, small treeline
 *   near   the darkest layer, low in the frame, with a ragged conifer line
 *
 * The ridges run along x (the direction the camera travels), so a sideways
 * dolly gives three speeds of parallax. Colour is a dark silhouette fogged
 * twice: by distance, toward exactly the sky colour behind the hill (the
 * shared skyColor at the horizon), and by height, so mist pools at the foot
 * of every ridge and separates it from the one behind.
 */
import { BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, MeshBasicNodeMaterial } from "three/webgpu";
import { cameraPosition, color, exp, float, length, max, mix, positionWorld, smoothstep, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import { skyColor, type SkyUniforms } from "./sky";

type Vec3Node = Node<"vec3">;

interface LayerSpec {
  readonly name: string;
  /** World z of the ridge line. */
  readonly z: number;
  /** Mean ridge height and the amplitude of its noise. */
  readonly height: number;
  readonly amplitude: number;
  /** Horizontal distance between ridge vertices (the facet size). */
  readonly facet: number;
  /** Dominant hill wavelength, world units. */
  readonly wavelength: number;
  /** Trees per 100 units of ridge, and their height range. */
  readonly trees: number;
  readonly treeHeight: readonly [number, number];
  /** Silhouette colour before fog. */
  readonly ink: number;
  readonly seed: number;
}

/** Ridges span this x range: the camera path runs about 0..330. */
const X_MIN = -420;
const X_MAX = 760;
/** Hills are skirts down to here; the camera never looks this low. */
const BASE_Y = -40;
/** Distance fog scale (world units) and the height fog's thickness. */
const FOG_DISTANCE = 520;
const MIST_HEIGHT = 4.5;

const LAYERS: readonly LayerSpec[] = [
  {
    name: "far",
    z: -330,
    height: 17,
    amplitude: 7,
    facet: 6,
    wavelength: 150,
    trees: 0,
    treeHeight: [0, 0],
    ink: 0x121838,
    seed: 11,
  },
  {
    name: "mid",
    z: -165,
    height: 9.5,
    amplitude: 4.2,
    facet: 3.5,
    wavelength: 85,
    trees: 22,
    treeHeight: [1.2, 2.4],
    ink: 0x0a0e22,
    seed: 23,
  },
  {
    name: "near",
    z: -78,
    height: 5.2,
    amplitude: 2.4,
    facet: 2,
    wavelength: 46,
    trees: 64,
    treeHeight: [1.3, 3.6],
    ink: 0x05070f,
    seed: 37,
  },
];

/** Small deterministic PRNG, so the land is the same on every visit. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A ridge profile: three octaves of phase-shifted sines plus faceted jitter. */
function ridgeFunction(spec: LayerSpec): (x: number) => number {
  const random = mulberry32(spec.seed);
  const octaves = [1, 2.3, 5.1].map((ratio, index) => ({
    frequency: (Math.PI * 2 * ratio) / spec.wavelength,
    phase: random() * Math.PI * 2,
    weight: [1, 0.45, 0.18][index] ?? 0,
  }));
  return (x: number) => {
    let h = 0;
    for (const octave of octaves) h += Math.sin(x * octave.frequency + octave.phase) * octave.weight;
    return spec.height + (h / 1.63) * spec.amplitude;
  };
}

function buildLayerGeometry(spec: LayerSpec): BufferGeometry {
  const ridge = ridgeFunction(spec);
  const random = mulberry32(spec.seed * 7 + 1);
  const positions: number[] = [];

  // The hill body: a strip of quads from the ridge down to the skirt.
  const columns = Math.ceil((X_MAX - X_MIN) / spec.facet);
  let previous: [number, number] | null = null;
  for (let i = 0; i <= columns; i++) {
    const x = X_MIN + i * spec.facet;
    // Vertex jitter breaks the regular spacing into low-poly facets.
    const y = ridge(x) + (random() - 0.5) * spec.amplitude * 0.12;
    if (previous) {
      const [px, py] = previous;
      positions.push(px, py, spec.z, px, BASE_Y, spec.z, x, y, spec.z);
      positions.push(x, y, spec.z, px, BASE_Y, spec.z, x, BASE_Y, spec.z);
    }
    previous = [x, y];
  }

  // Treeline: stacked conifer triangles rooted just below the ridge.
  const treeCount = Math.round(((X_MAX - X_MIN) / 100) * spec.trees);
  for (let i = 0; i < treeCount; i++) {
    const x = X_MIN + random() * (X_MAX - X_MIN);
    // Trees cluster: skip some to leave clearings.
    if (Math.sin(x * 0.045 + spec.seed) < -0.35) continue;
    const [minH, maxH] = spec.treeHeight;
    const h = minH + random() * (maxH - minH);
    const base = ridge(x) - 0.25;
    const w = h * (0.2 + random() * 0.08);
    const z = spec.z + 0.5;
    // Lower and upper tiers.
    positions.push(x - w, base, z, x + w, base, z, x, base + h * 0.7, z);
    positions.push(x - w * 0.72, base + h * 0.38, z, x + w * 0.72, base + h * 0.38, z, x, base + h, z);
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  return geometry;
}

function buildGround(): BufferGeometry {
  // A wide floor under everything, so no view ever finds the sky below the hills.
  const y = 0.5;
  const positions = [X_MIN, y, 60, X_MAX, y, 60, X_MIN, y, -420, X_MIN, y, -420, X_MAX, y, 60, X_MAX, y, -420];
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  return geometry;
}

/** Silhouette → fog, by distance toward the sky at the horizon and by height into mist. */
function landMaterial(ink: number, sky: SkyUniforms): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial({ fog: false });
  const toPoint = positionWorld.sub(cameraPosition);
  const distance = length(toPoint);
  const horizontal = length(toPoint.xz);
  // The sky just above the horizon in this hill's direction.
  const fogColor = skyColor(vec3(toPoint.x, horizontal.mul(0.07), toPoint.z) as Vec3Node, sky);
  const distanceFog = float(1).sub(exp(distance.div(-FOG_DISTANCE)));
  const mist = exp(max(positionWorld.y, float(0)).div(-MIST_HEIGHT)).mul(0.5);
  // No mist on the nearest ridge: the foreground must stay the darkest layer.
  const mistNear = mist.mul(smoothstep(float(95), float(230), distance));
  const amount = float(1).sub(float(1).sub(distanceFog).mul(float(1).sub(mistNear)));
  material.colorNode = mix(color(new Color(ink)), fogColor, amount.min(0.85));
  return material;
}

export function createLandscape(sky: SkyUniforms): Group {
  const group = new Group();
  group.name = "landscape";
  for (const spec of LAYERS) {
    const mesh = new Mesh(buildLayerGeometry(spec), landMaterial(spec.ink, sky));
    mesh.name = `ridge-${spec.name}`;
    mesh.frustumCulled = false;
    mesh.renderOrder = -5;
    group.add(mesh);
  }
  const ground = new Mesh(buildGround(), landMaterial(0x070a19, sky));
  ground.name = "ground";
  ground.frustumCulled = false;
  ground.renderOrder = -6;
  group.add(ground);
  return group;
}
