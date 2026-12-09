import { Copy, Focus, Moon, ShieldAlert, Smartphone, Sun, type LucideIcon } from "lucide-react";
import type { Translate } from "@/lib/i18n/translate";
import type { ReviewReason } from "@/lib/moderation/settings";
import type { PhotoDto } from "@/lib/photos";

/** One icon per reason "To review", on the tiles and in the review. */
export const REASON_ICONS: Record<ReviewReason, LucideIcon> = {
  nudity: ShieldAlert,
  pocket: Smartphone,
  blurry: Focus,
  dark: Moon,
  bright: Sun,
  duplicate: Copy,
};

/** "probably blurry, 82% sure": a flag in words, with how sure the check is. */
export function flagText(t: Translate, flag: NonNullable<PhotoDto["review"]>["flags"][number]): string {
  return t("admin.moderation.auto.sure", { reason: t(`admin.moderation.auto.reason.${flag.reason}`), n: Math.round(flag.confidence * 100) });
}
