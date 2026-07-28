import type { Metadata, Viewport } from "next";
import { Instrument_Sans } from "next/font/google";
import "./globals.css";
import { LangProvider } from "@/lib/i18n";
import { AppFrame } from "@/components/AppFrame";
import { connection } from "next/server";

const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  weight: "variable",
  variable: "--font-instrument-sans",
  display: "swap",
});

export const metadata: Metadata = {
  title: "LV Preaching",
  description:
    "Las Vegas preaching locations and Prime Time (4–8 PM) sign-ups for church members.",
  openGraph: {
    title: "LV Preaching",
    description:
      "Las Vegas preaching locations and Prime Time (4–8 PM) sign-ups for church members.",
    siteName: "LV Preaching",
    locale: "en_US",
    type: "website",
  },
  appleWebApp: {
    title: "LV Preaching",
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#4f46e5",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  await connection();
  return (
    <html lang="en" className={`${instrumentSans.variable} h-full antialiased`}>
      <body className="min-h-full bg-[#fbfbfa] text-[#2c3440]">
        <LangProvider>
          <AppFrame>{children}</AppFrame>
        </LangProvider>
      </body>
    </html>
  );
}
