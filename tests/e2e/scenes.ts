import sharp from "sharp";

/**
 * Photo-like test images for the automatic checks: large shapes (what the
 * duplicate hash sees) and fine stripes (what blur erases). `seed` moves the
 * shapes, so two seeds far apart are two different shots.
 */
export async function scene(seed: number): Promise<Buffer> {
  const stripes = Array.from({ length: 80 }, (_, i) => `<rect x="${i * 8}" y="0" width="3" height="480" fill="#222" opacity="0.5"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480">
    <rect width="640" height="480" fill="#d8c3a5"/>
    <circle cx="${160 + seed * 40}" cy="${200 + seed * 12}" r="${140 - seed * 6}" fill="#8e5d3b"/>
    <rect x="${380 - seed * 30}" y="220" width="220" height="220" fill="#2f4858"/>
    ${stripes}
  </svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer();
}

/** The same shot, out of focus. */
export async function blurredScene(seed: number): Promise<Buffer> {
  return sharp(await scene(seed)).blur(6).jpeg().toBuffer();
}

/** The same shot again, recompressed: a burst. */
export async function sceneCopy(seed: number): Promise<Buffer> {
  return sharp(await scene(seed)).jpeg({ quality: 70 }).toBuffer();
}
