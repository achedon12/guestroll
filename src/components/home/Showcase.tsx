import Link from "next/link";
import {
  BookOpen,
  Clapperboard,
  Download,
  Earth,
  Feather,
  HardDrive,
  KeyRound,
  MousePointerClick,
  Palette,
  Target,
  Tablet,
} from "lucide-react";
import { Brand } from "@/components/Brand";
import { LanguagePicker } from "@/components/LanguagePicker";
import { ThemeToggle } from "@/components/ThemeToggle";
import { SupportButtons, SupportLinkInline } from "@/components/support/SupportLinks";
import { buttonClass, cn } from "@/components/ui";
import type { Locale } from "@/lib/config";
import type { Translate } from "@/lib/i18n/translate";
import type { SupportLink } from "@/lib/support";
import type { Theme } from "@/lib/theme/theme";
import { PhoneFrame, Shot, WindowFrame } from "./Shot";
import { shots } from "./shots";

export const DOCS_URL = "https://achedon12.github.io/guestroll/";
export const REPO_URL = "https://github.com/achedon12/guestroll";
/** The project's public demo, reset every hour. */
export const DEMO_URL = "https://demo.guestroll.leoderoin.fr";

const INSTALL = `docker run -d --name guestroll \\
  -p 3000:3000 \\
  -v guestroll-data:/data \\
  -e ADMIN_PASSWORD='choose-a-long-password' \\
  -e PUBLIC_URL='https://photos.example.com' \\
  ghcr.io/achedon12/guestroll:latest`;

// Buttons step up on hover and settle on press; nothing moves under reduced motion.
const lift = "motion-safe:transition-[transform,filter,background-color] motion-safe:hover:-translate-y-0.5 motion-safe:active:translate-y-0";
const wrap = "mx-auto w-full max-w-6xl px-5 sm:px-8";
const h2 = "text-[clamp(2rem,4.6vw,3.25rem)] leading-[1.02] font-display";

/**
 * The home page of an instance: what Guestroll is, shown with its own
 * screens. Nothing on it comes from the database: no event, name or count of
 * this instance is ever shown here, to anyone. `demoLink` adds a link to the
 * project's public demo; off on an instance that is itself a demo.
 */
export function Showcase({
  t,
  appName,
  locale,
  theme,
  support,
  demoLink,
}: {
  t: Translate;
  appName: string;
  locale: Locale;
  theme: Theme;
  support: SupportLink[];
  demoLink: boolean;
}) {
  const supportLabels = { support: t("home.support.footer"), opens: t("home.support.opens") };
  const steps = [
    { n: "01", title: t("home.steps.scanTitle"), body: t("home.steps.scanBody"), visual: "scan" },
    { n: "02", title: t("home.steps.shootTitle"), body: t("home.steps.shootBody"), visual: "shoot" },
    { n: "03", title: t("home.steps.keepTitle"), body: t("home.steps.keepBody"), visual: "keep" },
  ] as const;
  const more = [
    { icon: Clapperboard, title: t("home.features.videosTitle"), body: t("home.features.videosBody") },
    { icon: Feather, title: t("home.features.guestbookTitle"), body: t("home.features.guestbookBody") },
    { icon: Target, title: t("home.features.challengesTitle"), body: t("home.features.challengesBody") },
    { icon: Tablet, title: t("home.features.boothTitle"), body: t("home.features.boothBody") },
    { icon: Download, title: t("home.features.downloadsTitle"), body: t("home.features.downloadsBody") },
    { icon: Palette, title: t("home.features.designTitle"), body: t("home.features.designBody") },
    { icon: KeyRound, title: t("home.features.ssoTitle"), body: t("home.features.ssoBody") },
    { icon: HardDrive, title: t("home.features.storageTitle"), body: t("home.features.storageBody") },
    { icon: Earth, title: t("home.features.languagesTitle"), body: t("home.features.languagesBody") },
  ];
  const promises = [
    { title: t("home.privacy.guestsTitle"), body: t("home.privacy.guestsBody") },
    { title: t("home.privacy.serverTitle"), body: t("home.privacy.serverBody") },
    { title: t("home.privacy.metadataTitle"), body: t("home.privacy.metadataBody") },
  ];

  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip">
      <header className="border-b border-line bg-surface/80">
        <nav aria-label={t("home.nav.main")} className={cn(wrap, "flex h-16 items-center gap-2 sm:gap-3")}>
          {/* A long instance name is cut short on a phone rather than pushing the buttons out. */}
          <Link href="/" className="mr-auto flex min-w-0 rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink">
            <Brand name={appName} className="min-w-0 [&>span]:truncate [&>svg]:shrink-0" />
          </Link>
          <a href={DOCS_URL} className="hidden rounded-md px-2 py-1.5 text-[15px] text-ink-soft hover:text-ink md:inline-flex">
            {t("home.nav.docs")}
          </a>
          <a href={REPO_URL} className="hidden rounded-md px-2 py-1.5 text-[15px] text-ink-soft hover:text-ink md:inline-flex">
            GitHub
          </a>
          <LanguagePicker current={locale} compact className="shrink-0" />
          <span className="hidden sm:block">
            <ThemeToggle initial={theme} refresh />
          </span>
          <Link href="/admin" className={buttonClass("primary", "md", cn("shrink-0", lift))}>
            {t("home.nav.signIn")}
          </Link>
        </nav>
      </header>

      <main className="flex-1">
        {/* Hero: the promise, then the two sides of the product, the guest's phone over the hosts' dashboard. */}
        <section aria-labelledby="hero-title" className={cn(wrap, "pt-12 pb-20 sm:pt-16 lg:pt-20 lg:pb-28")}>
          <div className="grid gap-6 lg:grid-cols-12 lg:items-end lg:gap-10">
            <h1 id="hero-title" className="text-[clamp(2.6rem,7vw,5.25rem)] leading-[0.95] font-display text-balance lg:col-span-7">
              {t("home.title")}
            </h1>
            <div className="lg:col-span-5">
              <p className="max-w-xl text-lg text-pretty text-ink-soft">{t("home.hero.lead")}</p>
              <div className="mt-7 flex flex-col gap-3 min-[420px]:flex-row min-[420px]:flex-wrap">
                <Link href="/admin" className={buttonClass("primary", "lg", lift)}>
                  {t("home.hero.primary")}
                </Link>
                <a href={DOCS_URL} className={buttonClass("secondary", "lg", lift)}>
                  <BookOpen aria-hidden className="size-4" />
                  {t("home.hero.secondary")}
                </a>
                {demoLink && (
                  <a href={DEMO_URL} className={buttonClass("ghost", "lg", lift)}>
                    <MousePointerClick aria-hidden className="size-4" />
                    {t("home.nav.demo")}
                  </a>
                )}
              </div>
              <p className="mt-5 max-w-md text-sm text-pretty text-ink-muted">{t("home.hero.fact")}</p>
            </div>
          </div>

          <div className="relative mt-12 pb-10 sm:mt-14 sm:pb-16">
            {/* The phone only overlaps the window's margin, never the dashboard itself. */}
            <WindowFrame className="ml-[18%] lg:ml-[21%]">
              <Shot shot={{ light: shots.dashboardLight, dark: shots.dashboardDark }} theme={theme} alt={t("home.hero.dashboardAlt")} sizes="(min-width: 1152px) 880px, 80vw" priority />
            </WindowFrame>
            <PhoneFrame className="absolute bottom-0 left-0 w-[26%] max-w-[260px] lg:w-[22%]">
              <Shot shot={{ light: shots.guestLight, dark: shots.guestDark }} theme={theme} alt={t("home.hero.phoneAlt")} sizes="(min-width: 1152px) 260px, 26vw" priority />
            </PhoneFrame>
          </div>
        </section>

        {/* How it works */}
        <section aria-labelledby="steps-title" className="border-t border-line bg-surface py-20 sm:py-28">
          <div className={wrap}>
            <h2 id="steps-title" className={h2}>
              {t("home.steps.title")}
            </h2>
            <p className="mt-4 max-w-2xl text-lg text-pretty text-ink-soft">{t("home.steps.lead")}</p>
            <ol className="mt-12 grid gap-10 md:grid-cols-3 md:gap-6">
              {steps.map((step) => (
                <li key={step.n} className="flex flex-col">
                  <div data-clip className="relative aspect-[4/3] overflow-hidden rounded-xl bg-sunken">
                    {step.visual === "scan" && (
                      <div className="print absolute top-6 left-1/2 w-[58%] -translate-x-1/2">
                        <Shot shot={shots.poster} theme={theme} alt={t("home.steps.scanAlt")} sizes="(min-width: 768px) 200px, 56vw" />
                      </div>
                    )}
                    {step.visual === "shoot" && (
                      <PhoneFrame className="absolute top-6 left-1/2 w-[50%] -translate-x-1/2">
                        <Shot shot={{ light: shots.printsLight, dark: shots.printsDark }} theme={theme} alt={t("home.steps.shootAlt")} sizes="(min-width: 768px) 180px, 48vw" />
                      </PhoneFrame>
                    )}
                    {step.visual === "keep" && (
                      <WindowFrame className="absolute top-6 left-6 w-[160%]">
                        <Shot shot={{ light: shots.moderationLight, dark: shots.moderationDark }} theme={theme} alt={t("home.steps.keepAlt")} sizes="(min-width: 768px) 560px, 150vw" />
                      </WindowFrame>
                    )}
                  </div>
                  <div className="mt-5 flex items-baseline gap-3">
                    <span aria-hidden className="rounded-md bg-device px-2 py-0.5 text-sm font-bold tabular-nums text-stamp">
                      {step.n}
                    </span>
                    <h3 className="text-2xl font-extrabold tracking-tight">{step.title}</h3>
                  </div>
                  <p className="mt-2 text-pretty text-ink-soft">{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Features */}
        <section aria-labelledby="features-title" className="py-20 sm:py-28">
          <div className={wrap}>
            <h2 id="features-title" className={cn(h2, "max-w-3xl")}>
              {t("home.features.title")}
            </h2>

            <div className="mt-12 grid items-center gap-8 lg:grid-cols-12 lg:gap-12">
              <div className="lg:col-span-4">
                <h3 className="text-2xl font-extrabold tracking-tight">{t("home.features.wallTitle")}</h3>
                <p className="mt-3 text-pretty text-ink-soft">{t("home.features.wallBody")}</p>
              </div>
              <WindowFrame className="lg:col-span-8">
                <Shot shot={shots.wall} theme={theme} alt={t("home.features.wallAlt")} sizes="(min-width: 1152px) 730px, (min-width: 1024px) 64vw, 92vw" />
              </WindowFrame>
            </div>

            <div className="mt-16 grid items-center gap-8 lg:grid-cols-12 lg:gap-12">
              <div className="lg:order-2 lg:col-span-4">
                <h3 className="text-2xl font-extrabold tracking-tight">{t("home.features.galleryTitle")}</h3>
                <p className="mt-3 text-pretty text-ink-soft">{t("home.features.galleryBody")}</p>
              </div>
              <WindowFrame className="lg:order-1 lg:col-span-8">
                <Shot shot={{ light: shots.galleryLight, dark: shots.galleryDark }} theme={theme} alt={t("home.features.galleryAlt")} sizes="(min-width: 1152px) 730px, (min-width: 1024px) 64vw, 92vw" />
              </WindowFrame>
            </div>

            <h3 className="mt-20 text-2xl font-extrabold tracking-tight">{t("home.features.moreTitle")}</h3>
            <ul className="mt-6 grid gap-x-8 gap-y-7 border-t border-line pt-8 sm:grid-cols-2 lg:grid-cols-3">
              {more.map(({ icon: Icon, title, body }) => (
                <li key={title} className="flex gap-4">
                  <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-lg bg-accent text-accent-ink">
                    <Icon className="size-5" />
                  </span>
                  <div className="min-w-0">
                    <h4 className="font-bold">{title}</h4>
                    <p className="mt-1 text-[15px] text-pretty text-ink-muted">{body}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* The privacy promise */}
        <section aria-labelledby="privacy-title" className="border-y border-line bg-surface py-20 sm:py-28">
          <div className={cn(wrap, "grid gap-12 lg:grid-cols-12")}>
            <div className="lg:col-span-5">
              <h2 id="privacy-title" className={h2}>
                {t("home.privacy.title")}
              </h2>
              <p className="mt-5 max-w-xl text-lg text-pretty text-ink-soft">{t("home.privacy.lead")}</p>
              <a href={`${DOCS_URL}security`} className="mt-6 inline-flex font-semibold underline decoration-accent decoration-2 underline-offset-4 hover:decoration-ink">
                {t("home.privacy.more")}
              </a>
            </div>
            <ul className="grid gap-px overflow-hidden rounded-xl bg-line ring-1 ring-line lg:col-span-7">
              {promises.map((p) => (
                <li key={p.title} className="bg-surface p-6 sm:p-7">
                  <h3 className="text-xl font-extrabold tracking-tight">{p.title}</h3>
                  <p className="mt-2 text-pretty text-ink-soft">{p.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Install */}
        <section aria-labelledby="deploy-title" className="py-20 sm:py-28">
          <div className={cn(wrap, "grid items-start gap-10 lg:grid-cols-12")}>
            <div className="lg:col-span-5">
              <h2 id="deploy-title" className={h2}>
                {t("home.deploy.title")}
              </h2>
              <p className="mt-5 text-lg text-pretty text-ink-soft">{t("home.deploy.lead")}</p>
              <a href={`${DOCS_URL}getting-started`} className={buttonClass("secondary", "lg", cn("mt-8", lift))}>
                {t("home.deploy.guide")}
              </a>
            </div>
            <div className="min-w-0 lg:col-span-7">
              <pre
                tabIndex={0}
                aria-label={t("home.deploy.codeLabel")}
                className="overflow-x-auto rounded-xl bg-device p-5 font-mono text-[13px] leading-relaxed text-device-ink ring-1 ring-line-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink sm:p-6 sm:text-sm"
              >
                <code>{INSTALL}</code>
              </pre>
              <p className="mt-4 text-pretty text-ink-muted">{t("home.deploy.then")}</p>
            </div>
          </div>
        </section>

        {support.length > 0 && (
          <section id="support" aria-labelledby="support-title" className="border-t border-line bg-surface py-16 sm:py-20">
            <div className={cn(wrap, "grid items-center gap-8 lg:grid-cols-12")}>
              <div className="lg:col-span-7">
                <h2 id="support-title" className="font-display text-3xl sm:text-4xl">
                  {t("home.support.title")}
                </h2>
                <p className="mt-3 max-w-2xl text-pretty text-ink-soft">{t("home.support.body")}</p>
              </div>
              <SupportButtons links={support} labels={supportLabels} className="lg:col-span-5 lg:justify-end" />
            </div>
          </section>
        )}
      </main>

      <footer className="border-t border-line">
        <div className={cn(wrap, "flex flex-col gap-4 py-8 text-sm text-ink-muted sm:flex-row sm:flex-wrap sm:items-center")}>
          <Brand name={appName} className="text-ink" />
          {appName !== "Guestroll" && <span>{t("home.footer.runsOn")}</span>}
          <span className="sm:mr-auto">{t("home.footer.license")}</span>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <a href={DOCS_URL} className="underline-offset-4 hover:text-ink hover:underline">
              {t("home.nav.docs")}
            </a>
            <a href={REPO_URL} className="underline-offset-4 hover:text-ink hover:underline">
              {t("home.footer.source")}
            </a>
            {demoLink && (
              <a href={DEMO_URL} className="underline-offset-4 hover:text-ink hover:underline">
                {t("home.nav.demo")}
              </a>
            )}
            <SupportLinkInline links={support} labels={supportLabels} />
          </div>
          {/* On a phone the header keeps the language and the sign-in button: the theme lives here. */}
          <span className="sm:hidden">
            <ThemeToggle initial={theme} refresh />
          </span>
        </div>
      </footer>
    </div>
  );
}
