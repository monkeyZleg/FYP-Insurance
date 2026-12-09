"use client";
import { useEffect, useRef } from "react";
import { prefersReducedMotion } from "@/lib/motion";

// Palette: Glacier Night, Ice Blue, Alpenglow.
const NIGHT = "#0a1a3f";
const ICE = [111, 168, 255];
const GLOW = [255, 179, 138];

const COLS = 30;
const ROWS = 26;
const CELL = 9; // px between halftone dots
const LEVELS = 5; // height steps: the dot "density ramp", like an ascii shader's glyph ramp
const LOOP_MS = 12000; // every wave frequency is a whole number of turns per loop, so it repeats seamlessly

// Camera: depth d runs NEAR..NEAR+SPAN; the far edge sits just under the top, so the surface fills the frame.
const NEAR = 0.5;
const SPAN = 2;
const HORIZON = -0.15; // fraction of height
const CAM = 0.55;
const SPREAD = 0.75;
const AMP = 0.08;

/** Height of the surface at (x, z) for loop phase p (radians). Roughly -1..1. */
function height(x: number, z: number, p: number) {
  return (
    0.45 * Math.sin(x * 3.2 + p) +
    0.35 * Math.sin(z * 5.5 - 2 * p) +
    0.25 * Math.sin((x + z) * 4.1 + p) +
    0.2 * Math.sin(Math.hypot(x - 0.3, z - 0.6) * 9 - 3 * p)
  );
}

const level = (y: number) => Math.min(LEVELS - 1, Math.max(0, Math.floor(((y + 1) / 2) * LEVELS)));
const tint = (l: number, a: number) => {
  const t = (l / (LEVELS - 1)) ** 2; // peaks turn Alpenglow
  const c = ICE.map((v, i) => Math.round(v + (GLOW[i] - v) * t));
  return `rgba(${c[0]},${c[1]},${c[2]},${a})`;
};
// Fixed per-vertex jitter so the mesh reads as a hand-strung net, not a lattice.
const rand = (i: number) => {
  const s = Math.sin(i * 12.9898) * 43758.5453;
  return s - Math.floor(s);
};

/**
 * Looping wave surface in three layers: a halftone of round dots that swell on
 * the crests (an ascii-style shader with dots for glyphs), then a jittered
 * wireframe net, then round dots on its knots.
 */
export default function WaveMesh({ className = "" }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    const still = prefersReducedMotion();
    let raf = 0;
    let w = 0;
    let h = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = (now: number) => {
      if (w && h) {
        const p = ((now % LOOP_MS) / LOOP_MS) * Math.PI * 2;
        const top = h * HORIZON;

        ctx.fillStyle = NIGHT;
        ctx.fillRect(0, 0, w, h);
        const glow = ctx.createRadialGradient(w * 0.6, h * 0.1, 0, w * 0.6, h * 0.1, w * 0.9);
        glow.addColorStop(0, "rgba(255,179,138,0.28)");
        glow.addColorStop(1, "rgba(255,179,138,0)");
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, w, h);

        // 1. Halftone: un-project each screen cell onto the flat plane and sample the wave there.
        const dots = Array.from({ length: LEVELS }, () => new Path2D());
        for (let sy = CELL / 2; sy < h; sy += CELL) {
          const d = (CAM * h) / (sy - top);
          const z = (d - NEAR) / SPAN;
          for (let sx = CELL / 2; sx < w; sx += CELL) {
            const x = ((sx - w / 2) * d) / (w * SPREAD);
            const l = level(height(x, z, p));
            const r = 0.8 + l * 0.5;
            dots[l].moveTo(sx + r, sy);
            dots[l].arc(sx, sy, r, 0, Math.PI * 2);
          }
        }
        dots.forEach((path, l) => {
          ctx.fillStyle = tint(l, 0.22 + l * 0.08);
          ctx.fill(path);
        });

        // 2 + 3. Jittered net and its knots, bucketed by height and depth to keep draw calls few.
        const pts: [number, number, number, number][][] = [];
        for (let r = 0; r <= ROWS; r++) {
          const row: [number, number, number, number][] = [];
          for (let c = 0; c <= COLS; c++) {
            const i = r * (COLS + 1) + c;
            const z = Math.min(1, Math.max(0, (r + (rand(i) - 0.5) * 0.7) / ROWS));
            const x = ((c + (rand(i + 7777) - 0.5) * 0.7) / COLS) * 3.2 - 1.6;
            const y = height(x, z, p);
            const d = NEAR + z * SPAN;
            row.push([w / 2 + (x * w * SPREAD) / d, top + ((CAM - y * AMP) * h) / d, y, z]);
          }
          pts.push(row);
        }
        const DEPTHS = 3;
        const key = (y: number, z: number) => level(y) * DEPTHS + Math.min(DEPTHS - 1, Math.floor(z * DEPTHS));
        const lines = Array.from({ length: LEVELS * DEPTHS }, () => new Path2D());
        const knots = Array.from({ length: LEVELS * DEPTHS }, () => new Path2D());
        const link = (a: number[], b: number[]) => {
          const path = lines[key((a[2] + b[2]) / 2, (a[3] + b[3]) / 2)];
          path.moveTo(a[0], a[1]);
          path.lineTo(b[0], b[1]);
        };
        for (let r = 0; r <= ROWS; r++) {
          for (let c = 0; c <= COLS; c++) {
            const a = pts[r][c];
            if (c < COLS) link(a, pts[r][c + 1]);
            if (r < ROWS) link(a, pts[r + 1][c]);
            // One diagonal per cell, direction picked at random: the triangulated "plexus" look.
            if (r < ROWS && c < COLS) {
              if (rand(r * 31 + c) > 0.5) link(a, pts[r + 1][c + 1]);
              else link(pts[r][c + 1], pts[r + 1][c]);
            }
            const rad = 1 + (1 - a[3]) * 2.2;
            const path = knots[key(a[2], a[3])];
            path.moveTo(a[0] + rad, a[1]);
            path.arc(a[0], a[1], rad, 0, Math.PI * 2);
          }
        }
        ctx.lineWidth = 0.8;
        for (let k = 0; k < LEVELS * DEPTHS; k++) {
          const l = Math.floor(k / DEPTHS);
          const fade = 1 - (k % DEPTHS) / DEPTHS; // far rows fainter
          ctx.strokeStyle = tint(l, 0.55 * fade);
          ctx.stroke(lines[k]);
          ctx.fillStyle = tint(l, 0.95 * fade);
          ctx.fill(knots[k]);
        }
      }
      if (!still) raf = requestAnimationFrame(draw);
    };

    const ro = new ResizeObserver(() => {
      resize();
      if (still) draw(0);
    });
    ro.observe(canvas);
    resize();
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  return <canvas ref={ref} aria-hidden className={className} />;
}
