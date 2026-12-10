import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque } from "next/font/google";
import { headers } from "next/headers";
import { Analytics } from "@/components/Analytics";
import { ANALYTICS_HEADER, analyticsForRequest } from "@/lib/analytics/server";
import { I18nProvider } from "@/components/I18nProvider";
import { config } from "@/lib/config";
import { messages } from "@/lib/i18n/messages";
import { getLocale } from "@/lib/i18n/server";
import { getTheme } from "@/lib/theme/server";
import { DemoBanner } from "@/components/DemoBanner";
import { nextDemoReset } from "@/lib/demo/schedule";

import { baseUrl } from "@/lib/urls";
import "./globals.css";

// Locale and app name come from runtime env vars: nothing may be frozen at build time.
export const dynamic = "force-dynamic";

// One family for everything: its optical-size axis tightens display sizes and
// opens up small ones, so body text stays readable without a second face.
const bricolage = Bricolage_Grotesque({ subsets: ["latin"], variable: "--font-bricolage", axes: ["opsz", "wdth"] });

export async function generateMetadata(): Promise<Metadata> {
  return {
    // Absolute URLs for og:image: crawlers fetch them from outside.
    metadataBase: new URL(await baseUrl()),
    title: { default: config.appName, template: `%s · ${config.appName}` },
    description: "Self-hosted QR-code photo sharing for events.",
    applicationName: config.appName,
    appleWebApp: { capable: true, title: config.appName, statusBarStyle: "black-translucent" },
    twitter: { card: "summary_large_image" },
    // Guest albums are private by nature: keep every page out of search engines.
    robots: { index: false, follow: false },
  };
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f2f3f0" },
    { media: "(prefers-color-scheme: dark)", color: "#121314" },
  ],
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [locale, theme, requestHeaders] = await Promise.all([getLocale(), getTheme(), headers()]);
  // Off unless an owner set it up, and only where the proxy allowed it for this
  // page (never on the booth or the wall, for instance) and this visitor (no
  // Do Not Track or GPC).
  const analytics = requestHeaders.get(ANALYTICS_HEADER) === "on" ? analyticsForRequest(requestHeaders) : null;
  return (
    <html lang={locale} className={bricolage.variable} data-theme={theme === "system" ? undefined : theme}>
      <body className="min-h-dvh">
        <I18nProvider locale={locale} messages={messages[locale]}>
          {config.demo.enabled && <DemoBanner nextReset={nextDemoReset()} />}
          {children}
        </I18nProvider>
        {analytics && <Analytics settings={analytics} />}
      </body>
    </html>
  );
}
