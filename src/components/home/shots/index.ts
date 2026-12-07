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
import i16 from "./prints-light-320.avif";
import i17 from "./prints-light-320.webp";
import i18 from "./prints-light-480.avif";
import i19 from "./prints-light-480.webp";
import i20 from "./prints-light-640.avif";
import i21 from "./prints-light-640.webp";
import i22 from "./prints-light-960.avif";
import i23 from "./prints-light-960.webp";
import i24 from "./prints-dark-320.avif";
import i25 from "./prints-dark-320.webp";
import i26 from "./prints-dark-480.avif";
import i27 from "./prints-dark-480.webp";
import i28 from "./prints-dark-640.avif";
import i29 from "./prints-dark-640.webp";
import i30 from "./prints-dark-960.avif";
import i31 from "./prints-dark-960.webp";
import i32 from "./dashboard-light-640.avif";
import i33 from "./dashboard-light-640.webp";
import i34 from "./dashboard-light-960.avif";
import i35 from "./dashboard-light-960.webp";
import i36 from "./dashboard-light-1280.avif";
import i37 from "./dashboard-light-1280.webp";
import i38 from "./dashboard-light-1920.avif";
import i39 from "./dashboard-light-1920.webp";
import i40 from "./dashboard-dark-640.avif";
import i41 from "./dashboard-dark-640.webp";
import i42 from "./dashboard-dark-960.avif";
import i43 from "./dashboard-dark-960.webp";
import i44 from "./dashboard-dark-1280.avif";
import i45 from "./dashboard-dark-1280.webp";
import i46 from "./dashboard-dark-1920.avif";
import i47 from "./dashboard-dark-1920.webp";
import i48 from "./moderation-light-640.avif";
import i49 from "./moderation-light-640.webp";
import i50 from "./moderation-light-960.avif";
import i51 from "./moderation-light-960.webp";
import i52 from "./moderation-light-1280.avif";
import i53 from "./moderation-light-1280.webp";
import i54 from "./moderation-light-1920.avif";
import i55 from "./moderation-light-1920.webp";
import i56 from "./moderation-dark-640.avif";
import i57 from "./moderation-dark-640.webp";
import i58 from "./moderation-dark-960.avif";
import i59 from "./moderation-dark-960.webp";
import i60 from "./moderation-dark-1280.avif";
import i61 from "./moderation-dark-1280.webp";
import i62 from "./moderation-dark-1920.avif";
import i63 from "./moderation-dark-1920.webp";
import i64 from "./gallery-light-640.avif";
import i65 from "./gallery-light-640.webp";
import i66 from "./gallery-light-960.avif";
import i67 from "./gallery-light-960.webp";
import i68 from "./gallery-light-1280.avif";
import i69 from "./gallery-light-1280.webp";
import i70 from "./gallery-light-1920.avif";
import i71 from "./gallery-light-1920.webp";
import i72 from "./gallery-dark-640.avif";
import i73 from "./gallery-dark-640.webp";
import i74 from "./gallery-dark-960.avif";
import i75 from "./gallery-dark-960.webp";
import i76 from "./gallery-dark-1280.avif";
import i77 from "./gallery-dark-1280.webp";
import i78 from "./gallery-dark-1920.avif";
import i79 from "./gallery-dark-1920.webp";
import i80 from "./wall-640.avif";
import i81 from "./wall-640.webp";
import i82 from "./wall-960.avif";
import i83 from "./wall-960.webp";
import i84 from "./wall-1280.avif";
import i85 from "./wall-1280.webp";
import i86 from "./wall-1920.avif";
import i87 from "./wall-1920.webp";
import i88 from "./poster-360.avif";
import i89 from "./poster-360.webp";
import i90 from "./poster-540.avif";
import i91 from "./poster-540.webp";
import i92 from "./poster-720.avif";
import i93 from "./poster-720.webp";
import i94 from "./poster-1080.avif";
import i95 from "./poster-1080.webp";

// Emitted as plain assets (next.config.ts): the import is the file's URL.
const url = (file: unknown): string => (typeof file === "string" ? file : (file as { src: string }).src);

export type Shot = { width: number; height: number; avif: [string, number][]; webp: [string, number][] };

export const shots = {
  guestLight: { width: 1170, height: 2532, avif: [[url(i0), 320], [url(i2), 480], [url(i4), 640], [url(i6), 960]], webp: [[url(i1), 320], [url(i3), 480], [url(i5), 640], [url(i7), 960]] },
  guestDark: { width: 1170, height: 2532, avif: [[url(i8), 320], [url(i10), 480], [url(i12), 640], [url(i14), 960]], webp: [[url(i9), 320], [url(i11), 480], [url(i13), 640], [url(i15), 960]] },
  printsLight: { width: 1170, height: 2532, avif: [[url(i16), 320], [url(i18), 480], [url(i20), 640], [url(i22), 960]], webp: [[url(i17), 320], [url(i19), 480], [url(i21), 640], [url(i23), 960]] },
  printsDark: { width: 1170, height: 2532, avif: [[url(i24), 320], [url(i26), 480], [url(i28), 640], [url(i30), 960]], webp: [[url(i25), 320], [url(i27), 480], [url(i29), 640], [url(i31), 960]] },
  dashboardLight: { width: 2880, height: 1800, avif: [[url(i32), 640], [url(i34), 960], [url(i36), 1280], [url(i38), 1920]], webp: [[url(i33), 640], [url(i35), 960], [url(i37), 1280], [url(i39), 1920]] },
  dashboardDark: { width: 2880, height: 1800, avif: [[url(i40), 640], [url(i42), 960], [url(i44), 1280], [url(i46), 1920]], webp: [[url(i41), 640], [url(i43), 960], [url(i45), 1280], [url(i47), 1920]] },
  moderationLight: { width: 2880, height: 1800, avif: [[url(i48), 640], [url(i50), 960], [url(i52), 1280], [url(i54), 1920]], webp: [[url(i49), 640], [url(i51), 960], [url(i53), 1280], [url(i55), 1920]] },
  moderationDark: { width: 2880, height: 1800, avif: [[url(i56), 640], [url(i58), 960], [url(i60), 1280], [url(i62), 1920]], webp: [[url(i57), 640], [url(i59), 960], [url(i61), 1280], [url(i63), 1920]] },
  galleryLight: { width: 2880, height: 1800, avif: [[url(i64), 640], [url(i66), 960], [url(i68), 1280], [url(i70), 1920]], webp: [[url(i65), 640], [url(i67), 960], [url(i69), 1280], [url(i71), 1920]] },
  galleryDark: { width: 2880, height: 1800, avif: [[url(i72), 640], [url(i74), 960], [url(i76), 1280], [url(i78), 1920]], webp: [[url(i73), 640], [url(i75), 960], [url(i77), 1280], [url(i79), 1920]] },
  wall: { width: 3200, height: 1800, avif: [[url(i80), 640], [url(i82), 960], [url(i84), 1280], [url(i86), 1920]], webp: [[url(i81), 640], [url(i83), 960], [url(i85), 1280], [url(i87), 1920]] },
  poster: { width: 1325, height: 1506, avif: [[url(i88), 360], [url(i90), 540], [url(i92), 720], [url(i94), 1080]], webp: [[url(i89), 360], [url(i91), 540], [url(i93), 720], [url(i95), 1080]] },
} satisfies Record<string, Shot>;
