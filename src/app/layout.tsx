import type { Metadata, Viewport } from "next";
import { Instrument_Sans } from "next/font/google";
import "./globals.css";
import { LangProvider } from "@/lib/i18n";
import { AppFrame } from "@/components/AppFrame";
import { PwaRegistration } from "@/components/PwaRegistration";

const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  weight: "variable",
  variable: "--font-instrument-sans",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Preaching Companion",
  applicationName: "Preaching Companion",
  description:
    "Private preaching assignments, contacts, follow-ups, and Bible studies.",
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
    title: "Preaching Companion",
    description:
      "Private preaching assignments, contacts, follow-ups, and Bible studies.",
    siteName: "Preaching Companion",
    locale: "en_US",
    type: "website",
  },
  appleWebApp: {
    capable: true,
    title: "Preaching Companion",
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#303941",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${instrumentSans.variable} h-full antialiased`}>
      <body className="min-h-full bg-[#fbfbfa] text-[#2c3440]">
        <LangProvider>
          <AppFrame>{children}</AppFrame>
          <PwaRegistration />
        </LangProvider>
      </body>
    </html>
  );
}
