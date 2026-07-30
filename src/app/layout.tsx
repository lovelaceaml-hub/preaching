import type { Metadata, Viewport } from "next";
import "./globals.css";
import { LangProvider } from "@/lib/i18n";
import { AppFrame } from "@/components/AppFrame";
import { PwaRegistration } from "@/components/PwaRegistration";

export const metadata: Metadata = {
  title: {
    default: "LV Zion",
    template: "%s · LV Zion",
  },
  description:
    "Private schedules and ministry tools for LV Zion members.",
  openGraph: {
    title: "LV Zion",
    description:
      "Private schedules and ministry tools for LV Zion members.",
    siteName: "LV Zion",
    locale: "en_US",
    type: "website",
  },
  appleWebApp: {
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
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full bg-[#fbfbfa] text-[#2c3440]">
        <LangProvider>
          <AppFrame>{children}</AppFrame>
          <PwaRegistration />
        </LangProvider>
      </body>
    </html>
  );
}
