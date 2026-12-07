// Written by scripts/brand/home-shots.mjs: run it again rather than editing this file.
import i0 from "./guest-light-320.avif";
import i1 from "./guest-light-320.webp";
import i2 from "./guest-light-480.avif";
import i3 from "./guest-light-480.webp";
import i4 from "./guest-light-640.avif";
import i5 from "./guest-light-640.webp";
import i6 from "./guest-light-960.avif";
import i7 from "./guest-light-960.webp";
import i8 from "./guest-dark-320.avif";
import i9 from "./guest-dark-320.webp";
import i10 from "./guest-dark-480.avif";
import i11 from "./guest-dark-480.webp";
import i12 from "./guest-dark-640.avif";
import i13 from "./guest-dark-640.webp";
import i14 from "./guest-dark-960.avif";
import i15 from "./guest-dark-960.webp";
import i16 from "./dashboard-640.avif";
import i17 from "./dashboard-640.webp";
import i18 from "./dashboard-960.avif";
import i19 from "./dashboard-960.webp";
import i20 from "./dashboard-1280.avif";
import i21 from "./dashboard-1280.webp";
import i22 from "./dashboard-1920.avif";
import i23 from "./dashboard-1920.webp";
import i24 from "./moderation-640.avif";
import i25 from "./moderation-640.webp";
import i26 from "./moderation-960.avif";
import i27 from "./moderation-960.webp";
import i28 from "./moderation-1280.avif";
import i29 from "./moderation-1280.webp";
import i30 from "./moderation-1920.avif";
import i31 from "./moderation-1920.webp";
import i32 from "./gallery-640.avif";
import i33 from "./gallery-640.webp";
import i34 from "./gallery-960.avif";
import i35 from "./gallery-960.webp";
import i36 from "./gallery-1280.avif";
import i37 from "./gallery-1280.webp";
import i38 from "./gallery-1920.avif";
import i39 from "./gallery-1920.webp";
import i40 from "./wall-640.avif";
import i41 from "./wall-640.webp";
import i42 from "./wall-960.avif";
import i43 from "./wall-960.webp";
import i44 from "./wall-1280.avif";
import i45 from "./wall-1280.webp";
import i46 from "./wall-1920.avif";
import i47 from "./wall-1920.webp";
import i48 from "./poster-360.avif";
import i49 from "./poster-360.webp";
import i50 from "./poster-540.avif";
import i51 from "./poster-540.webp";
import i52 from "./poster-720.avif";
import i53 from "./poster-720.webp";
import i54 from "./poster-1080.avif";
import i55 from "./poster-1080.webp";

// Emitted as plain assets (next.config.ts): the import is the file's URL.
const url = (file: unknown): string => (typeof file === "string" ? file : (file as { src: string }).src);

export type Shot = { width: number; height: number; avif: [string, number][]; webp: [string, number][] };

export const shots = {
  guestLight: { width: 1170, height: 2532, avif: [[url(i0), 320], [url(i2), 480], [url(i4), 640], [url(i6), 960]], webp: [[url(i1), 320], [url(i3), 480], [url(i5), 640], [url(i7), 960]] },
  guestDark: { width: 1170, height: 2532, avif: [[url(i8), 320], [url(i10), 480], [url(i12), 640], [url(i14), 960]], webp: [[url(i9), 320], [url(i11), 480], [url(i13), 640], [url(i15), 960]] },
  dashboard: { width: 2880, height: 1800, avif: [[url(i16), 640], [url(i18), 960], [url(i20), 1280], [url(i22), 1920]], webp: [[url(i17), 640], [url(i19), 960], [url(i21), 1280], [url(i23), 1920]] },
  moderation: { width: 2880, height: 1800, avif: [[url(i24), 640], [url(i26), 960], [url(i28), 1280], [url(i30), 1920]], webp: [[url(i25), 640], [url(i27), 960], [url(i29), 1280], [url(i31), 1920]] },
  gallery: { width: 2880, height: 1800, avif: [[url(i32), 640], [url(i34), 960], [url(i36), 1280], [url(i38), 1920]], webp: [[url(i33), 640], [url(i35), 960], [url(i37), 1280], [url(i39), 1920]] },
  wall: { width: 3200, height: 1800, avif: [[url(i40), 640], [url(i42), 960], [url(i44), 1280], [url(i46), 1920]], webp: [[url(i41), 640], [url(i43), 960], [url(i45), 1280], [url(i47), 1920]] },
  poster: { width: 1325, height: 1506, avif: [[url(i48), 360], [url(i50), 540], [url(i52), 720], [url(i54), 1080]], webp: [[url(i49), 360], [url(i51), 540], [url(i53), 720], [url(i55), 1080]] },
} satisfies Record<string, Shot>;
