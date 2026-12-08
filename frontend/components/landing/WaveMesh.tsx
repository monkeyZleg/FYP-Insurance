"use client";
import { useEffect, useRef } from "react";
import { prefersReducedMotion } from "@/lib/motion";

// Palette: Glacier Night, Ice Blue, Alpenglow.
const NIGHT = "#0a1a3f";
const ICE = [111, 168, 255];
const GLOW = [255, 179, 138];

const COLS = 44;
const ROWS = 36;
const LOOP_MS = 12000; // every wave frequency below is a whole number of turns per loop, so it repeats seamlessly

/** Height of the surface at (x, z) for loop phase p (radians, 0..2π). Roughly -1..1. */
function height(x: number, z: number, p: number) {
  return (
    0.45 * Math.sin(x * 3.2 + p) +
    0.35 * Math.sin(z * 5.5 - 2 * p) +
    0.25 * Math.sin((x + z) * 4.1 + p) +
    0.2 * Math.sin(Math.hypot(x - 0.3, z - 0.6) * 9 - 3 * p)
  );
}

/** Looping 3D wireframe surface with travelling waves, drawn on a canvas. */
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
        const horizon = h * 0.42;

        const sky = ctx.createLinearGradient(0, 0, 0, h);
        sky.addColorStop(0, NIGHT);
        sky.addColorStop(0.42, "#1b2f63");
        sky.addColorStop(1, NIGHT);
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, w, h);
        // First light on the horizon.
        const glow = ctx.createRadialGradient(w * 0.62, horizon, 0, w * 0.62, horizon, w * 0.7);
        glow.addColorStop(0, "rgba(255,179,138,0.45)");
        glow.addColorStop(1, "rgba(255,179,138,0)");
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, w, h);

        // Project grid points: x in -1.6..1.6, depth z in 0 (near) .. 1 (far).
        const pts: [number, number, number][][] = [];
        for (let r = 0; r <= ROWS; r++) {
          const z = r / ROWS;
          const d = 0.35 + z * 2.2;
          const row: [number, number, number][] = [];
          for (let c = 0; c <= COLS; c++) {
            const x = (c / COLS) * 3.2 - 1.6;
            const y = height(x, z, p);
            row.push([w / 2 + (x * w * 0.55) / d, horizon + ((0.55 - y * 0.16) * h * 0.55) / d, y]);
          }
          pts.push(row);
        }

        ctx.lineWidth = 1;
        const seg = (a: [number, number, number], b: [number, number, number], z: number) => {
          const t = Math.min(1, Math.max(0, ((a[2] + b[2]) / 2 + 0.6) / 1.4)); // peaks turn Alpenglow
          const col = ICE.map((v, i) => Math.round(v + (GLOW[i] - v) * t * t));
          ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},${0.85 - z * 0.7})`;
          ctx.beginPath();
          ctx.moveTo(a[0], a[1]);
          ctx.lineTo(b[0], b[1]);
          ctx.stroke();
        };
        // Far to near, so near lines draw on top.
        for (let r = ROWS; r >= 0; r--) {
          const z = r / ROWS;
          for (let c = 0; c <= COLS; c++) {
            if (c < COLS) seg(pts[r][c], pts[r][c + 1], z);
            if (r < ROWS) seg(pts[r][c], pts[r + 1][c], z);
          }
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
