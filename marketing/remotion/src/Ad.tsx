import { useEffect, useState } from "react";
import * as THREE from "three";
import { AbsoluteFill, cancelRender, continueRender, delayRender, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { ThreeCanvas } from "@remotion/three";
import type { Ad } from "./ads";
import { Scene3D } from "./Scene3D";

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
const font = "'Inter Display', Inter, sans-serif";

function Hook({ ad }: { ad: Ad }) {
  const parts = ad.hook.split(/\*(.+?)\*/g);
  return (
    <span>
      {parts.map((p, i) => (i % 2 ? <span key={i} style={{ color: ad.colors.accent }}>{p}</span> : <span key={i}>{p}</span>))}
    </span>
  );
}

/** Fades and slides a block in at `from` and out at `to` (seconds). */
function Beat({ from, to, children, last }: { from: number; to: number; children: React.ReactNode; last?: boolean }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const a = from * fps, b = to * fps;
  const enter = spring({ frame: frame - a, fps, config: { damping: 16 } });
  const exit = last ? 0 : interpolate(frame, [b - 9, b], [0, 1], clamp);
  if (frame < a - 1 || frame > b + 1) return null;
  return (
    <AbsoluteFill style={{ opacity: Math.min(enter, 1 - exit), transform: `translateY(${(1 - enter) * 70 - exit * 50}px)` }}>{children}</AbsoluteFill>
  );
}

// Loads the product photo before the 3D scene mounts, holding the render until it's ready.
function usePhoto(src: string | undefined) {
  const [handle] = useState(() => (src ? delayRender(`photo ${src}`) : null));
  const [tex, setTex] = useState<THREE.Texture | null>(null);
  useEffect(() => {
    if (!src || handle === null) return;
    new THREE.TextureLoader().load(
      staticFile(src),
      (t) => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; setTex(t); },
      undefined,
      (e) => cancelRender(e),
    );
  }, [src, handle]);
  useEffect(() => { if (tex && handle !== null) continueRender(handle); }, [tex, handle]);
  return tex;
}

export function AdVideo({ ad }: { ad: Ad }) {
  const photo = usePhoto(ad.photo);
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  const [b0, b1, b2] = ad.beats;
  const chipIn = (i: number) => spring({ frame: frame - (b1 + 0.2 + i * 0.55) * fps, fps, config: { damping: 15 } });
  const pulse = 1 + 0.045 * Math.max(0, Math.sin((frame - b2 * fps) / 5));
  return (
    <AbsoluteFill style={{ fontFamily: font, color: "white" }}>
      <AbsoluteFill style={{ background: `radial-gradient(120% 70% at 30% 10%, ${ad.colors.top}, transparent 70%), radial-gradient(90% 60% at 80% 100%, ${ad.colors.box}aa, transparent 70%), ${ad.colors.bottom}` }} />
      {(!ad.photo || photo) && (
        <ThreeCanvas width={width} height={height} camera={{ fov: 50, position: [0, 0, 10.5] }} gl={{ antialias: true, alpha: true }}>
          <Scene3D ad={ad} photo={photo} />
        </ThreeCanvas>
      )}

      {/* progress bar */}
      <div style={{ position: "absolute", left: 90, right: 90, top: 90, height: 10, borderRadius: 10, background: "rgba(255,255,255,.25)" }}>
        <div style={{ height: "100%", borderRadius: 10, background: "white", width: `${(100 * frame) / durationInFrames}%` }} />
      </div>

      <Beat from={0} to={b0}>
        <div style={{ position: "absolute", top: 300, left: 90, right: 90, textAlign: "center" }}>
          <div style={{ font: `700 44px ${font}`, letterSpacing: "0.12em", textTransform: "uppercase", opacity: 0.88, marginBottom: 34 }}>{ad.kicker}</div>
          <div style={{ fontWeight: 900, fontSize: 116, lineHeight: 1.02, letterSpacing: "-0.02em", textShadow: "0 10px 40px rgba(0,0,0,.4)" }}><Hook ad={ad} /></div>
        </div>
      </Beat>

      <Beat from={b0 + 0.3} to={b1}>
        <div style={{ position: "absolute", bottom: 230, left: 80, right: 80, textAlign: "center", fontWeight: 800, fontSize: 80, lineHeight: 1.06, textShadow: "0 8px 30px rgba(0,0,0,.45)" }}>{ad.name}</div>
      </Beat>

      <Beat from={b1} to={b2}>
        <div style={{ position: "absolute", top: 1010, left: 80, right: 80, display: "flex", flexDirection: "column", gap: 30 }}>
          {ad.benefits.map(([icon, text], i) => {
            const p = chipIn(i);
            return (
              <div key={i} style={{ opacity: p, transform: `translateX(${(1 - p) * -140}px)`, display: "flex", alignItems: "center", gap: 28, background: "rgba(255,255,255,.16)", border: "2px solid rgba(255,255,255,.3)", borderRadius: 40, padding: "34px 44px", backdropFilter: "blur(10px)", font: `700 56px/1.15 ${font}` }}>
                <span style={{ fontFamily: "'Noto Color Emoji'", fontSize: 70 }}>{icon}</span><span>{text}</span>
              </div>
            );
          })}
        </div>
      </Beat>

      <Beat from={b2} to={ad.duration} last>
        <div style={{ position: "absolute", top: 1060, left: 60, right: 60, textAlign: "center" }}>
          <div style={{ font: `700 44px ${font}`, letterSpacing: "0.12em", textTransform: "uppercase", opacity: 0.88 }}>{ad.offerKicker}</div>
          <div style={{ fontWeight: 900, fontSize: 200, letterSpacing: "-0.03em", color: ad.colors.accent, lineHeight: 1.05, textShadow: "0 12px 40px rgba(0,0,0,.4)" }}>{ad.price}</div>
          <div style={{ font: `600 52px ${font}`, opacity: 0.95 }}>{ad.offer}</div>
          <div style={{ display: "inline-block", marginTop: 50, background: "white", color: "#111", borderRadius: 999, padding: "38px 78px", font: `800 60px ${font}`, transform: `scale(${pulse})`, boxShadow: "0 20px 50px rgba(0,0,0,.35)" }}>{ad.cta}</div>
        </div>
      </Beat>

      <div style={{ position: "absolute", bottom: 110, left: 0, right: 0, textAlign: "center", font: `700 40px ${font}`, letterSpacing: "0.2em", textTransform: "uppercase", opacity: 0.75 }}>Link in bio</div>
    </AbsoluteFill>
  );
}
