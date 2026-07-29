import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Preaching Companion",
    short_name: "Companion",
    description:
      "Private preaching assignments, contacts, follow-ups, and Bible studies.",
    start_url: "/partner",
    scope: "/",
    display: "standalone",
    background_color: "#fbfbfa",
    theme_color: "#303941",
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
      },
      {
        src: "/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
