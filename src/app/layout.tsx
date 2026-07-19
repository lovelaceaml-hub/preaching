import type { Metadata, Viewport } from "next";
import { Geist } from "next/font/google";
import "./globals.css";
import { LangProvider } from "@/lib/i18n";
import { AppFrame } from "@/components/AppFrame";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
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

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${geistSans.variable} h-full antialiased`}>
      <body className="min-h-full bg-[#fbfbfa] text-[#2c3440]">
        <LangProvider>
          <AppFrame>{children}</AppFrame>
        </LangProvider>
      </body>
    </html>
  );
}
