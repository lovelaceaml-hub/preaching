import type { Metadata, Viewport } from "next";
import { Instrument_Sans } from "next/font/google";
import "./globals.css";
import { LangProvider } from "@/lib/i18n";
import { AppFrame } from "@/components/AppFrame";
import { PwaRegistration } from "@/components/PwaRegistration";
import { isPublicDemoMode } from "@/lib/public-demo";

const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  weight: "variable",
  variable: "--font-instrument-sans",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "LV Zion",
    template: "%s · LV Zion",
  },
  applicationName: "LV Zion",
  description:
    "Schedules and ministry tools for LV Zion.",
  manifest: "/manifest.webmanifest",
  formatDetection: {
    telephone: false,
  },
  icons: {
    apple: [
      {
        url: "/apple-touch-icon.png",
        sizes: "180x180",
        type: "image/png",
      },
    ],
  },
  openGraph: {
    title: "LV Zion",
    description:
      "Schedules and ministry tools for LV Zion.",
    siteName: "LV Zion",
    locale: "en_US",
    type: "website",
  },
  appleWebApp: {
    capable: true,
    title: "LV Zion",
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#27343d",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const publicDemo = isPublicDemoMode();
  // Same rule the home page uses for its Preaching card, so the switcher and
  // the card can never disagree about whether the module exists.
  const preachingEnabled =
    publicDemo || process.env.PREACHING_COMPANION_ENABLED === "true";
  return (
    <html lang="en" className={`${instrumentSans.variable} h-full antialiased`}>
      <body className="min-h-full bg-[#fbfbfa] text-[#2c3440]">
        <LangProvider>
          <AppFrame publicDemo={publicDemo} preachingEnabled={preachingEnabled}>
            {children}
          </AppFrame>
          <PwaRegistration />
        </LangProvider>
      </body>
    </html>
  );
}
