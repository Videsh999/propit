import type { CSSProperties } from "react";
import type { Metadata, Viewport } from "next";
import { DM_Sans, Manrope } from "next/font/google";
import { Suspense } from "react";
import { NuqsAdapter } from "nuqs/adapters/next/app";
import "./globals.css";
import "maplibre-gl/dist/maplibre-gl.css";
import { SITE_URL } from "@/lib/site-url";
import { Providers } from "@/components/providers";
import { ScrollRestoration } from "@/components/nav/scroll-restoration";
import { Navbar } from "@/components/nav/navbar";
import { Footer } from "@/components/nav/footer";
import { CommandPalette } from "@/components/search/command-palette";
import { AssistantRail } from "@/components/ai/assistant-rail";
import { isDemoDeployment, isProductionDeployment, supabaseConfig } from "@/lib/deployment";

export const dynamic = "force-dynamic";

// Self-hosted, with fallback metrics supplied by next/font to limit layout shift.
const dmSans = DM_Sans({
  subsets: ["latin"],
  variable: "--font-dm-sans",
  display: "swap",
});
const display = Manrope({
  subsets: ["latin"],
  variable: "--font-manrope",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: SITE_URL,
  title: {
    default: "PropIT — Find where your life fits",
    template: "%s · PropIT",
  },
  description:
    "A map-first way to find a home in Hyderabad. Tell PropIT the places that matter — your office, your child's school — and it finds the homes between them.",
  openGraph: {
    title: "PropIT — Find where your life fits",
    description:
      "Map-first property discovery for Hyderabad. Anchors, livable zones and an assistant that actually moves the map.",
    type: "website",
    siteName: "PropIT",
    /* The lockup, not the app icon: a link preview is a wide card, and a
       rounded-square icon letterboxes badly in one. */
    images: [{ url: "/brand/propit-logo.png", width: 1254, height: 1254, alt: "PropIT" }],
  },
  twitter: { card: "summary_large_image", images: ["/brand/propit-logo.png"] },
  robots: { index: isProductionDeployment(), follow: isProductionDeployment() },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F8F7F3" },
    { media: "(prefers-color-scheme: dark)", color: "#111815" },
  ],
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const demo = isDemoDeployment();
  const production = isProductionDeployment();
  return (
    <html style={!production ? { "--nav-h": "104px" } as CSSProperties : undefined} lang="en" className={`${dmSans.variable} ${display.variable}`} suppressHydrationWarning>
      <body>
        <NuqsAdapter>
          <Providers authConfigured={!demo && !!supabaseConfig()} production={production} demo={demo}>
            <ScrollRestoration />
            <div className="site-chrome">
              <Suspense fallback={<div className="h-[var(--nav-h)] border-b border-line" />}>
                <Navbar />
              </Suspense>
            </div>
            {children}
            <div className="site-chrome">
              <Footer />
              <CommandPalette />
              <AssistantRail />
            </div>
          </Providers>
        </NuqsAdapter>
      </body>
    </html>
  );
}
