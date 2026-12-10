import { DemoReset } from "@/components/DemoReset";
import { getT } from "@/lib/i18n/server";
import { DEMO_EMAIL, DEMO_GALLERY_PASSWORD, DEMO_PASSWORD } from "@/lib/demo/seed";

/** On every page of a public demo: what it is, how to get in, when it resets (in the visitor's time, see DemoReset). */
export async function DemoBanner({ nextReset }: { nextReset: number | null }) {
  const t = await getT();
  return (
    <div role="note" className="bg-ink px-4 py-2 text-center text-[13px] text-canvas">
      <strong>{t("demo.title")}</strong> {t("demo.signIn", { email: DEMO_EMAIL, password: DEMO_PASSWORD })} {t("demo.gallery", { password: DEMO_GALLERY_PASSWORD })}{" "}
      {nextReset && <DemoReset at={nextReset} />}
      {t("demo.offline")} {t("demo.public")}
    </div>
  );
}
