import { useMemo } from "react";
import * as THREE from "three";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { Ad } from "./ads";

// Deterministic pseudo-random numbers so every render of a frame is identical.
function rng(seed: number) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

function glowTexture(color: string) {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  grad.addColorStop(0, color);
  grad.addColorStop(0.35, color + "88");
  grad.addColorStop(1, color + "00");
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function roundedMask(radius: number) {
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  const g = c.getContext("2d")!;
  g.fillStyle = "#000";
  g.fillRect(0, 0, 512, 512);
  g.fillStyle = "#fff";
  g.beginPath();
  g.roundRect(0, 0, 512, 512, radius);
  g.fill();
  return new THREE.CanvasTexture(c);
}

/** The real product photo as a framed card with depth; `next` cross-fades in over it. */
function PhotoCard({ tex, next, mix }: { tex: THREE.Texture; next: THREE.Texture | null; mix: number }) {
  const mask = useMemo(() => roundedMask(44), []);
  const frameMask = useMemo(() => roundedMask(52), []);
  return (
    <group>
      <mesh position={[0, 0, -0.06]}>
        <boxGeometry args={[3.75, 3.75, 0.08]} />
        <meshStandardMaterial color="#ffffff" metalness={0.1} roughness={0.4} alphaMap={frameMask} transparent />
      </mesh>
      <mesh key={tex.uuid}>
        <planeGeometry args={[3.5, 3.5]} />
        <meshBasicMaterial map={tex} alphaMap={mask} transparent toneMapped={false} />
      </mesh>
      {next && mix > 0 && (
        <mesh key={next.uuid} position={[0, 0, 0.005]}>
          <planeGeometry args={[3.5, 3.5]} />
          <meshBasicMaterial map={next} alphaMap={mask} transparent opacity={mix} toneMapped={false} />
        </mesh>
      )}
    </group>
  );
}

/** Snow or star-dust drifting through the whole video. */
function Particles({ ad, t }: { ad: Ad; t: number }) {
  const count = ad.stars ? 900 : ad.snow ? 260 : 120;
  const base = useMemo(() => {
    const r = rng(11);
    return Array.from({ length: count }, () => ({ x: (r() - 0.5) * 14, y: (r() - 0.5) * 22, z: -r() * 10 + 1, v: 0.3 + r() * 0.9, w: r() * 6.28 }));
  }, [count]);
  const positions = useMemo(() => {
    const a = new Float32Array(count * 3);
    base.forEach((p, i) => {
      if (ad.stars) {
        // A slowly turning star field
        const ang = t * 0.08;
        a[i * 3] = p.x * Math.cos(ang) - p.z * Math.sin(ang) * 0.3;
        a[i * 3 + 1] = p.y * 0.6;
        a[i * 3 + 2] = p.z - 2;
      } else {
        a[i * 3] = p.x + Math.sin(t * 0.9 + p.w) * 0.3;
        a[i * 3 + 1] = ((p.y - p.v * t + 11) % 22 + 22) % 22 - 11;
        a[i * 3 + 2] = p.z;
      }
    });
    return a;
  }, [base, t, ad.stars, count]);
  return (
    <points>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} count={count} />
      </bufferGeometry>
      <pointsMaterial size={ad.stars ? 0.05 : ad.snow ? 0.09 : 0.06} color={ad.snow ? "#ffffff" : ad.colors.accent} transparent opacity={0.9} sizeAttenuation depthWrite={false} />
    </points>
  );
}

/** Glossy shapes that float in the background during the hook. */
function FloatingShapes({ ad, t, fade }: { ad: Ad; t: number; fade: number }) {
  const shapes = useMemo(() => {
    const r = rng(3);
    return Array.from({ length: 7 }, (_, i) => ({ kind: i % 3, x: (r() - 0.5) * 7, y: (r() - 0.5) * 11, z: -2 - r() * 4, s: 0.35 + r() * 0.5, sp: 0.4 + r() }));
  }, []);
  return (
    <group>
      {shapes.map((s, i) => (
        <mesh key={i} position={[s.x, s.y + Math.sin(t * s.sp + i) * 0.4, s.z]} rotation={[t * s.sp, t * s.sp * 0.7, 0]} scale={s.s * fade}>
          {s.kind === 0 ? <torusGeometry args={[1, 0.38, 32, 64]} /> : s.kind === 1 ? <icosahedronGeometry args={[1, 0]} /> : <octahedronGeometry args={[1, 0]} />}
          <meshStandardMaterial color={i % 2 ? ad.colors.accent : ad.colors.box} metalness={0.6} roughness={0.2} />
        </mesh>
      ))}
    </group>
  );
}

/** A wrapped gift box whose lid pops off at the reveal. */
function GiftBox({ ad, frame, fps }: { ad: Ad; frame: number; fps: number }) {
  const reveal = ad.beats[0] * fps;
  const enter = spring({ frame, fps, config: { damping: 14, mass: 0.8 } });
  const pop = spring({ frame: frame - reveal + 6, fps, config: { damping: 12 } });
  const sink = interpolate(frame, [reveal + 6, reveal + 26], [0, 1], clamp);
  const wobble = frame < reveal ? Math.sin(frame / 3) * interpolate(frame, [reveal - 25, reveal], [0, 0.12], clamp) : 0;
  const y = interpolate(enter, [0, 1], [-9, -1.8]) - sink * 7;
  if (sink >= 1) return null;
  const ribbon = <meshStandardMaterial color={ad.colors.ribbon} metalness={0.3} roughness={0.35} />;
  return (
    <group position={[0, y, 0]} rotation={[0.25, frame / 40 + wobble * 3, wobble]} scale={1.25}>
      <mesh castShadow>
        <boxGeometry args={[2, 1.7, 2]} />
        <meshStandardMaterial color={ad.colors.box} metalness={0.15} roughness={0.45} />
      </mesh>
      <mesh><boxGeometry args={[2.02, 1.72, 0.32]} />{ribbon}</mesh>
      <mesh><boxGeometry args={[0.32, 1.72, 2.02]} />{ribbon}</mesh>
      <group position={[pop * 1.6, 0.95 + pop * 3.2, 0]} rotation={[0, 0, -pop * 1.2]}>
        <mesh><boxGeometry args={[2.2, 0.4, 2.2]} /><meshStandardMaterial color={ad.colors.box} metalness={0.15} roughness={0.45} /></mesh>
        <mesh><boxGeometry args={[2.22, 0.42, 0.34]} />{ribbon}</mesh>
        <mesh><boxGeometry args={[0.34, 0.42, 2.22]} />{ribbon}</mesh>
        <mesh position={[0.25, 0.42, 0]} rotation={[0, 0, 0.6]}><torusGeometry args={[0.3, 0.1, 16, 32]} />{ribbon}</mesh>
        <mesh position={[-0.25, 0.42, 0]} rotation={[0, 0, -0.6]}><torusGeometry args={[0.3, 0.1, 16, 32]} />{ribbon}</mesh>
      </group>
    </group>
  );
}

// Which photo shows when: the hero, then the others during the benefits, then the hero again.
function photoAt(frame: number, fps: number, ad: Ad, count: number) {
  const [, b1, b2] = ad.beats.map((b) => b * fps);
  const extra = Math.max(0, count - 1);
  const marks: { at: number; i: number }[] = [{ at: 0, i: 0 }];
  for (let k = 0; k < extra; k++) marks.push({ at: b1 + ((b2 - b1) * k) / extra, i: k + 1 });
  if (extra) marks.push({ at: b2, i: 0 });
  let cur = 0;
  for (let k = 0; k < marks.length; k++) if (frame >= marks[k]!.at) cur = k;
  const prev = cur > 0 ? marks[cur - 1]!.i : marks[0]!.i;
  const mix = cur > 0 ? interpolate(frame, [marks[cur]!.at, marks[cur]!.at + 8], [0, 1], clamp) : 1;
  return { from: prev, to: marks[cur]!.i, mix };
}

/** The product photo on a turning pedestal. */
function Hero({ ad, frame, fps, photos }: { ad: Ad; frame: number; fps: number; photos: THREE.Texture[] }) {
  const glow = useMemo(() => glowTexture(ad.colors.accent), [ad.colors.accent]);
  const [b0, b1, b2] = ad.beats.map((b) => b * fps);
  const rise = spring({ frame: frame - b0 - 4, fps, config: { damping: 11, mass: 0.9 } });
  if (frame < b0) return null;
  // Lift the product up out of the way while the benefits and the price are on screen.
  const lift = interpolate(frame, [b1 - 6, b1 + 12], [0, 1], clamp);
  const priceLift = interpolate(frame, [b2 - 6, b2 + 12], [0, 1], clamp);
  const y = interpolate(rise, [0, 1], [-4, 0.9]) + lift * 1.45 + priceLift * 0.05;
  const s = interpolate(rise, [0, 1], [0.2, 1]) * (1 - lift * 0.4 - priceLift * 0.15);
  const spin = Math.sin(frame / 22) * 0.45;
  const bob = Math.sin(frame / 12) * 0.12;
  return (
    <group position={[0, y + bob, 0]} scale={s}>
      <sprite position={[0, 0.1, -0.6]} scale={[6, 6, 1]}>
        <spriteMaterial map={glow} transparent depthWrite={false} opacity={0.85} />
      </sprite>
      <group rotation={[0, spin, 0]}>
        {(() => {
          const { from, to, mix } = photoAt(frame, fps, ad, photos.length);
          return <PhotoCard tex={photos[from]!} next={from === to ? null : photos[to]!} mix={mix} />;
        })()}
      </group>
      <group position={[0, -2.1, 0]} rotation={[0, frame / 30, 0]}>
        <mesh>
          <cylinderGeometry args={[1.9, 2.1, 0.35, 64]} />
          <meshStandardMaterial color="#ffffff" metalness={0.4} roughness={0.25} />
        </mesh>
        <mesh position={[0, 0.19, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[1.9, 0.06, 16, 96]} />
          <meshBasicMaterial color={ad.colors.accent} toneMapped={false} />
        </mesh>
      </group>
      {Array.from({ length: 10 }, (_, i) => {
        const a = (i / 10) * Math.PI * 2 + frame / 25;
        return (
          <mesh key={i} position={[Math.cos(a) * 2.6, Math.sin(frame / 15 + i) * 0.5, Math.sin(a) * 2.6]} scale={0.09}>
            <octahedronGeometry args={[1, 0]} />
            <meshBasicMaterial color={ad.colors.accent} toneMapped={false} />
          </mesh>
        );
      })}
    </group>
  );
}

/** Confetti burst when the price lands. */
function Confetti({ ad, frame, fps }: { ad: Ad; frame: number; fps: number }) {
  const start = ad.beats[2] * fps;
  const pieces = useMemo(() => {
    const r = rng(29);
    return Array.from({ length: 90 }, () => ({ vx: (r() - 0.5) * 9, vy: 4 + r() * 6, vz: (r() - 0.5) * 4, rot: r() * 10, c: r() }));
  }, []);
  const t = (frame - start) / fps;
  if (t < 0) return null;
  const colors = [ad.colors.accent, ad.colors.box, "#ffffff", ad.colors.ribbon];
  return (
    <group position={[0, -1, 0]}>
      {pieces.map((p, i) => (
        <mesh key={i} position={[p.vx * t, p.vy * t - 4.9 * t * t, p.vz * t]} rotation={[p.rot * t, p.rot * t * 0.7, 0]} scale={[0.14, 0.24, 0.02]}>
          <boxGeometry />
          <meshStandardMaterial color={colors[Math.floor(p.c * colors.length)]} side={THREE.DoubleSide} />
        </mesh>
      ))}
    </group>
  );
}

export function Scene3D({ ad, photos }: { ad: Ad; photos: THREE.Texture[] }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const shapesFade = interpolate(frame, [0, 12, ad.beats[0] * fps, ad.beats[0] * fps + 15], [0, 1, 1, 0], clamp);
  // Slow orbit and push-in of the camera.
  const camAngle = Math.sin(t / 4) * 0.35;
  const camZ = interpolate(frame, [0, ad.duration * fps], [10.5, 9], clamp);
  return (
    <>
      <ambientLight intensity={0.7} />
      <directionalLight position={[4, 8, 6]} intensity={2.2} />
      <pointLight position={[-5, -2, 4]} intensity={40} color={ad.colors.accent} />
      <group rotation={[0, camAngle, 0]} position={[0, 0, 10.5 - camZ]}>
        <Particles ad={ad} t={t} />
        <FloatingShapes ad={ad} t={t} fade={shapesFade} />
        <GiftBox ad={ad} frame={frame} fps={fps} />
        <Hero ad={ad} frame={frame} fps={fps} photos={photos} />
        <Confetti ad={ad} frame={frame} fps={fps} />
      </group>
    </>
  );
}
