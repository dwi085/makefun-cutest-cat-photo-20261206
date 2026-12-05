// Cutest Cat Photo Contest — entry program.
// Draws ONE original kitten illustration entirely in code (vector shapes
// rasterized by hand) and writes it as a 1024x1024 PNG to /output/entry.png.
// Pure TypeScript + Node built-ins only (zlib for deflate, hand-rolled CRC32).
// No network, no external images, fully deterministic: two runs are
// byte-identical.

import { writeFileSync, mkdirSync } from "node:fs";
import { deflateSync } from "node:zlib";

const W = 1024;
const H = 1024;

// ---------------------------------------------------------------------------
// CRC32 (IEEE 802.3) — table built once, deterministically.
// ---------------------------------------------------------------------------
const CRC_TABLE: Uint32Array = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}

// Minimal PNG encoder: truecolour RGB, filter 0 on every scanline.
function encodePng(rgb: Uint8Array, w: number, h: number): Buffer {
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 3)] = 0; // filter type 0 (None)
    raw.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (1 + w * 3) + 1);
  }
  const idat = deflateSync(raw, { level: 9 });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type 2 = RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// Tiny software canvas: RGB buffer + 2x supersampling for smooth edges.
// ---------------------------------------------------------------------------
type RGB = [number, number, number];

class Canvas {
  readonly w: number;
  readonly h: number;
  readonly ss: number; // supersample factor
  private buf: Float32Array; // supersampled accumulation buffer

  constructor(w: number, h: number, ss = 2) {
    this.w = w;
    this.h = h;
    this.ss = ss;
    this.buf = new Float32Array(w * ss * h * ss * 3);
  }

  // Blend one supersampled pixel toward a colour.
  private splat(sx: number, sy: number, c: RGB, a: number): void {
    if (sx < 0 || sy < 0 || sx >= this.w * this.ss || sy >= this.h * this.ss) return;
    const i = (sy * this.w * this.ss + sx) * 3;
    this.buf[i] += (c[0] - this.buf[i]) * a;
    this.buf[i + 1] += (c[1] - this.buf[i + 1]) * a;
    this.buf[i + 2] += (c[2] - this.buf[i + 2]) * a;
  }

  setPixel(x: number, y: number, c: RGB, a = 1): void {
    for (let dy = 0; dy < this.ss; dy++)
      for (let dx = 0; dx < this.ss; dx++)
        this.splat(Math.floor(x * this.ss) + dx, Math.floor(y * this.ss) + dy, c, a);
  }

  // Filled ellipse (cx, cy, rx, ry). Optional soft edge (feather in px).
  ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB, a = 1, feather = 0): void {
    const x0 = Math.max(0, Math.floor(cx - rx - feather - 1));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + rx + feather + 1));
    const y0 = Math.max(0, Math.floor(cy - ry - feather - 1));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + ry + feather + 1));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x + 0.5 - cx) / rx;
        const dy = (y + 0.5 - cy) / ry;
        const d = dx * dx + dy * dy;
        if (d >= 1 && feather <= 0) continue;
        let alpha = a;
        if (d >= 1) {
          if (feather <= 0) continue;
          const edge = (Math.sqrt(d) - 1) * Math.min(rx, ry);
          if (edge >= feather) continue;
          alpha = a * (1 - edge / feather);
        }
        this.setPixel(x, y, c, alpha);
      }
    }
  }

  circle(cx: number, cy: number, r: number, c: RGB, a = 1, feather = 0): void {
    this.ellipse(cx, cy, r, r, c, a, feather);
  }

  // Filled convex/concave polygon via even-odd scanline fill.
  polygon(pts: [number, number][], c: RGB, a = 1): void {
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [, y] of pts) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    for (let y = Math.max(0, Math.floor(minY)); y <= Math.min(this.h - 1, Math.ceil(maxY)); y++) {
      const xs: number[] = [];
      for (let i = 0; i < pts.length; i++) {
        const [x1, y1] = pts[i];
        const [x2, y2] = pts[(i + 1) % pts.length];
        if ((y1 <= y + 0.5 && y2 > y + 0.5) || (y2 <= y + 0.5 && y1 > y + 0.5)) {
          xs.push(x1 + ((y + 0.5 - y1) / (y2 - y1)) * (x2 - x1));
        }
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        for (let x = Math.max(0, Math.ceil(xs[k])); x <= Math.min(this.w - 1, xs[k + 1]); x++) {
          this.setPixel(x, y, c, a);
        }
      }
    }
  }

  // Thick line with round caps, drawn as a chain of circles.
  line(x1: number, y1: number, x2: number, y2: number, width: number, c: RGB, a = 1): void {
    const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) * 2));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      this.circle(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, width / 2, c, a, 0.75);
    }
  }

  // Quadratic bezier stroke.
  curve(x1: number, y1: number, cx: number, cy: number, x2: number, y2: number, width: number, c: RGB, a = 1): void {
    const steps = 48;
    let px = x1;
    let py = y1;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const u = 1 - t;
      const x = u * u * x1 + 2 * u * t * cx + t * t * x2;
      const y = u * u * y1 + 2 * u * t * cy + t * t * y2;
      this.line(px, py, x, y, width, c, a);
      px = x;
      py = y;
    }
  }

  // Vertical linear gradient fill over the whole canvas.
  vGradient(stops: [number, RGB][]): void {
    for (let y = 0; y < this.h; y++) {
      const t = y / (this.h - 1);
      let i = 0;
      while (i < stops.length - 2 && t > stops[i + 1][0]) i++;
      const [t0, c0] = stops[i];
      const [t1, c1] = stops[i + 1];
      const f = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
      const c: RGB = [
        Math.round(c0[0] + (c1[0] - c0[0]) * f),
        Math.round(c0[1] + (c1[1] - c0[1]) * f),
        Math.round(c0[2] + (c1[2] - c0[2]) * f),
      ];
      for (let x = 0; x < this.w; x++) this.setPixel(x, y, c, 1);
    }
  }

  // Downsample the supersampled buffer to final RGB bytes.
  toRgb(): Uint8Array {
    const out = new Uint8Array(this.w * this.h * 3);
    const s2 = this.ss * this.ss;
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let dy = 0; dy < this.ss; dy++) {
          for (let dx = 0; dx < this.ss; dx++) {
            const i = ((y * this.ss + dy) * this.w * this.ss + (x * this.ss + dx)) * 3;
            r += this.buf[i];
            g += this.buf[i + 1];
            b += this.buf[i + 2];
          }
        }
        const o = (y * this.w + x) * 3;
        out[o] = Math.round(r / s2);
        out[o + 1] = Math.round(g / s2);
        out[o + 2] = Math.round(b / s2);
      }
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// The kitten — one big-headed, wide-eyed ginger kitten sitting in soft
// morning light, paws tucked, tail curled, a tiny yarn ball beside it.
// Palette: warm cream / peach background, ginger-orange tabby fur, pink
// ears and nose, big amber eyes with sparkle highlights.
// ---------------------------------------------------------------------------

const CREAM: RGB = [255, 244, 224];
const PEACH: RGB = [255, 226, 196];
const BLUSH: RGB = [255, 205, 178];
const FUR: RGB = [232, 158, 86];
const FUR_DARK: RGB = [205, 122, 52];
const FUR_LIGHT: RGB = [245, 190, 128];
const FUR_PALE: RGB = [252, 222, 178];
const PINK: RGB = [244, 150, 160];
const PINK_DARK: RGB = [228, 110, 125];
const EYE: RGB = [196, 128, 32];
const EYE_DARK: RGB = [110, 66, 18];
const NOSE: RGB = [226, 104, 122];
const MOUTH: RGB = [150, 84, 60];
const WHITE: RGB = [255, 255, 255];
const SHADOW: RGB = [214, 164, 128];
const YARN: RGB = [238, 120, 130];
const YARN_DARK: RGB = [198, 82, 96];

function drawKitten(cv: Canvas): void {
  // --- soft background: warm cream sky fading to peach, gentle sun glow ---
  cv.vGradient([
    [0, [255, 248, 232]],
    [0.55, [255, 236, 208]],
    [1, [255, 218, 186]],
  ]);
  cv.circle(800, 190, 150, [255, 240, 190], 0.55, 60); // sun glow
  cv.circle(800, 190, 90, [255, 244, 205], 0.7, 40);
  // a few soft drifting petals / dust motes for warmth
  cv.circle(150, 210, 10, [255, 210, 200], 0.5, 4);
  cv.circle(880, 420, 8, [255, 210, 200], 0.45, 4);
  cv.circle(120, 620, 7, [255, 214, 205], 0.4, 4);
  cv.circle(920, 700, 9, [255, 210, 198], 0.4, 4);

  // --- floor: soft ground shadow under the kitten ---
  cv.ellipse(512, 872, 330, 52, SHADOW, 0.45, 26);
  cv.ellipse(512, 868, 280, 40, [190, 140, 105], 0.35, 22);

  // --- tail: curled around the right side ---
  cv.curve(700, 830, 830, 860, 800, 700, 46, FUR_DARK, 1);
  cv.curve(700, 830, 830, 860, 800, 700, 34, FUR, 1);
  cv.curve(742, 852, 812, 838, 796, 742, 34, FUR, 1);
  cv.circle(796, 716, 24, FUR_LIGHT, 1, 6); // fluffy tail tip
  cv.circle(796, 716, 15, FUR_PALE, 1, 4);

  // --- body: plump sitting torso ---
  cv.ellipse(512, 700, 205, 195, FUR, 1, 3);
  cv.ellipse(512, 720, 150, 150, FUR_LIGHT, 1, 3); // lighter belly
  cv.ellipse(512, 740, 105, 105, FUR_PALE, 0.9, 3); // pale chest patch
  // tabby stripes on the body
  cv.ellipse(400, 600, 26, 10, FUR_DARK, 0.55, 3);
  cv.ellipse(624, 600, 26, 10, FUR_DARK, 0.55, 3);
  cv.ellipse(392, 660, 24, 9, FUR_DARK, 0.5, 3);
  cv.ellipse(632, 660, 24, 9, FUR_DARK, 0.5, 3);

  // --- hind paws peeking at the base ---
  cv.ellipse(360, 852, 62, 34, FUR, 1, 3);
  cv.ellipse(664, 852, 62, 34, FUR, 1, 3);
  cv.ellipse(360, 852, 44, 22, FUR_LIGHT, 1, 3);
  cv.ellipse(664, 852, 44, 22, FUR_LIGHT, 1, 3);

  // --- front paws tucked together in front ---
  cv.ellipse(462, 838, 52, 42, FUR, 1, 3);
  cv.ellipse(562, 838, 52, 42, FUR, 1, 3);
  cv.ellipse(462, 842, 36, 26, FUR_LIGHT, 1, 3);
  cv.ellipse(562, 842, 36, 26, FUR_LIGHT, 1, 3);
  // tiny toe beans
  cv.circle(448, 862, 7, PINK, 0.9, 2);
  cv.circle(466, 864, 7, PINK, 0.9, 2);
  cv.circle(558, 864, 7, PINK, 0.9, 2);
  cv.circle(576, 862, 7, PINK, 0.9, 2);

  // --- ears (behind the head) ---
  cv.polygon([[330, 330], [392, 190], [452, 322]], FUR, 1);
  cv.polygon([[694, 330], [632, 190], [572, 322]], FUR, 1);
  cv.polygon([[356, 312], [392, 216], [428, 306]], PINK, 1);
  cv.polygon([[668, 312], [632, 216], [596, 306]], PINK, 1);
  // (ear tips left clean — no tuft sticks, they read as antennae)

  // --- head: big round kitten head ---
  cv.circle(512, 470, 232, FUR, 1, 3);
  // cheek fluff
  cv.circle(322, 540, 46, FUR_LIGHT, 1, 8);
  cv.circle(702, 540, 46, FUR_LIGHT, 1, 8);
  // forehead tabby stripes
  cv.ellipse(462, 268, 12, 34, FUR_DARK, 0.55, 4);
  cv.ellipse(512, 258, 12, 38, FUR_DARK, 0.55, 4);
  cv.ellipse(562, 268, 12, 34, FUR_DARK, 0.55, 4);
  // pale muzzle area
  cv.ellipse(512, 560, 118, 82, FUR_PALE, 1, 4);

  // --- eyes: huge, round, amber, sparkling ---
  for (const ex of [412, 612]) {
    cv.circle(ex, 462, 62, WHITE, 1, 3);
    cv.circle(ex, 462, 46, EYE, 1, 2);
    cv.circle(ex, 462, 26, EYE_DARK, 1, 2); // pupil
    cv.circle(ex - 16, 446, 14, WHITE, 1, 3); // big sparkle
    cv.circle(ex + 18, 478, 7, WHITE, 0.9, 2); // small sparkle
    // upper lash line
    cv.curve(ex - 52, 420, ex, 398, ex + 52, 420, 7, FUR_DARK, 0.9);
  }

  // --- nose + mouth ---
  cv.polygon([[488, 540], [536, 540], [512, 566]], NOSE, 1);
  cv.curve(512, 566, 512, 584, 486, 592, 6, MOUTH, 0.9);
  cv.curve(512, 566, 512, 584, 538, 592, 6, MOUTH, 0.9);
  // tongue peeking out, tiny and pink
  cv.ellipse(512, 612, 20, 14, PINK_DARK, 1, 3);

  // --- whiskers ---
  const whisker: RGB = [120, 80, 55];
  cv.line(392, 552, 268, 528, 4, whisker, 0.75);
  cv.line(392, 566, 272, 566, 4, whisker, 0.75);
  cv.line(392, 580, 276, 604, 4, whisker, 0.75);
  cv.line(632, 552, 756, 528, 4, whisker, 0.75);
  cv.line(632, 566, 752, 566, 4, whisker, 0.75);
  cv.line(632, 580, 748, 604, 4, whisker, 0.75);

  // --- blush cheeks ---
  cv.ellipse(348, 552, 34, 20, PINK, 0.5, 8);
  cv.ellipse(676, 552, 34, 20, PINK, 0.5, 8);

  // --- yarn ball beside the kitten ---
  cv.circle(838, 852, 52, YARN, 1, 3);
  cv.curve(792, 830, 830, 806, 872, 836, 6, YARN_DARK, 0.9);
  cv.curve(790, 856, 832, 830, 878, 862, 6, YARN_DARK, 0.9);
  cv.curve(800, 880, 838, 856, 884, 884, 6, YARN_DARK, 0.9);
  // loose yarn strand curling toward the kitten
  cv.curve(800, 880, 740, 910, 690, 872, 6, YARN_DARK, 0.85);
  cv.circle(838, 852, 20, [248, 150, 158], 0.8, 4);
}

// ---------------------------------------------------------------------------
// Entry point.
// ---------------------------------------------------------------------------
function main(): void {
  const cv = new Canvas(W, H, 2);
  drawKitten(cv);
  const png = encodePng(cv.toRgb(), W, H);
  // Write into /output (create the directory if missing; never delete it).
  mkdirSync("/output", { recursive: true });
  writeFileSync("/output/entry.png", png);
  console.log(`wrote /output/entry.png (${png.length} bytes, ${W}x${H})`);
}

main();
