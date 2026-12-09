/**
 * Starling silhouettes for the birds near the lens.
 *
 * Far birds stay light points (render.ts): at that distance a starling is a
 * speck. Birds in front of the body, and the few that fly close past the
 * camera, become small dark silhouettes against the sky, and the light point
 * for the same bird fades out as its silhouette fades in.
 *
 * Each silhouette is eight triangles (body, short tail, two swept pointed
 * wings), instanced once per bird, oriented in the vertex shader:
 *   forward  along the bird's velocity
 *   span     perpendicular to forward and to the line of sight
 *   lift     the third axis, roughly toward the camera
 * Wingbeat, also in the vertex shader: the wing rotates about the body by
 * the flap angle, so the span shortens and the tips swing out of the
 * silhouette's plane. Birds alternate bursts of flapping with glides.
 *
 * Depth fog: the nearest birds are darkest; birds near the body's front
 * edge are hazed toward the sky so they sit behind the close ones.
 */
import {
  Color,
  DoubleSide,
  Float32BufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  NormalBlending,
} from "three/webgpu";
import {
  abs,
  color,
  cos,
  cross,
  float,
  instanceIndex,
  mix,
  normalize,
  positionGeometry,
  sin,
  smoothstep,
  varying,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { PALETTE } from "../core/palette";
import { seeds } from "./behaviour";
import type { Simulation } from "./simulation";
import type { FlockUniforms } from "./uniforms";

type FloatNode = Node<"float">;
type Vec3Node = Node<"vec3">;

/** Wingspan in world units at the formation plane (about 8 px on a laptop). */
const SPAN = 0.055;
/** Birds closer than the body's front edge become silhouettes over this depth range (rig z). */
const NEAR_FROM = 1.5;
const NEAR_FULL = 2.6;
/** The camera in rig coordinates. */
const CAMERA_Z = 10;
const TAU = Math.PI * 2;

/** 0 = a light point, 1 = a silhouette, from the bird's depth in the rig. */
export function nearness(z: FloatNode): FloatNode {
  return smoothstep(float(NEAR_FROM), float(NEAR_FULL), z) as FloatNode;
}

/**
 * The silhouette template, x forward and y along the span (span = 1).
 * A starling in flight: short pointed body, square tail, triangular wings
 * swept back from the shoulder.
 */
function templatePositions(): Float32Array {
  const triangles: Array<[number, number]> = [
    // body
    [0.2, 0], [0.04, 0.05], [-0.15, 0],
    [0.2, 0], [-0.15, 0], [0.04, -0.05],
    // tail
    [-0.12, 0.03], [-0.25, 0.045], [-0.25, -0.045],
    [-0.12, 0.03], [-0.25, -0.045], [-0.12, -0.03],
    // right wing: leading edge bulge, then the swept trailing edge
    [0.07, 0.04], [0.02, 0.28], [-0.1, 0.5],
    [0.07, 0.04], [-0.1, 0.5], [-0.07, 0.04],
    // left wing
    [0.07, -0.04], [-0.1, -0.5], [0.02, -0.28],
    [0.07, -0.04], [-0.07, -0.04], [-0.1, -0.5],
  ];
  const out = new Float32Array(triangles.length * 3);
  triangles.forEach(([x, y], i) => {
    out[i * 3] = x;
    out[i * 3 + 1] = y;
    out[i * 3 + 2] = 0;
  });
  return out;
}

export function createBirdMesh(
  uniforms: FlockUniforms,
  simulation: Simulation,
  count: number,
): { mesh: Mesh; material: MeshBasicNodeMaterial; geometry: InstancedBufferGeometry } {
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(templatePositions(), 3));
  geometry.instanceCount = count;

  const material = new MeshBasicNodeMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: DoubleSide,
    blending: NormalBlending,
  });

  const position = simulation.positionNode.xyz as Vec3Node;
  const velocity = simulation.velocityNode.xyz as Vec3Node;
  const s = seeds(instanceIndex.toFloat());
  const near = nearness(position.z as FloatNode);

  // Orientation from the flight direction and the line of sight.
  const forward = normalize(velocity.add(vec3(1e-4, 1.3e-4, 0)));
  const toCamera = normalize(vec3(0, 0, CAMERA_Z).sub(position));
  const spanAxis = normalize(cross(forward, toCamera).add(vec3(0, 1e-4, 0)));
  const lift = cross(spanAxis, forward);

  // Wingbeat: bursts of flapping between glides, each bird on its own clock.
  const t = uniforms.time;
  const rate = mix(float(13), float(20), s.b);
  const burst = smoothstep(float(-0.35), float(0.45), sin(t.mul(0.55).add(s.d.mul(TAU * 3))));
  const flap = sin(t.mul(rate).add(s.c.mul(TAU))).mul(mix(float(0.18), float(0.95), burst));

  // Close birds read larger; birds that are not near collapse to nothing.
  const size = float(SPAN)
    .mul(mix(float(0.8), float(1.25), s.a))
    .mul(mix(float(1), float(1.6), smoothstep(float(2), float(4), position.z)))
    .mul(near);
  const local = positionGeometry;
  const along = forward.mul(local.x);
  const across = spanAxis.mul(local.y.mul(cos(flap)));
  const up = lift.mul(abs(local.y).mul(sin(flap)));
  material.positionNode = position.add(along.add(across).add(up).mul(size));

  // Depth fog: darkest close to the lens, hazed toward the sky at the body's edge.
  const haze = float(1).sub(smoothstep(float(NEAR_FROM), float(3), position.z));
  const ink = mix(color(new Color(0x05070f)), color(new Color(PALETTE.duskBlue)), varying(haze.mul(0.55), "vBirdHaze"));
  material.colorNode = ink;
  material.opacityNode = varying(near, "vBirdNear").mul(0.92).mul(uniforms.presence);

  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  mesh.name = "starlings";
  return { mesh, material, geometry };
}
