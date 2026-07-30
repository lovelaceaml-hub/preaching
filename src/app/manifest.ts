import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "LV Zion",
    short_name: "LV Zion",
    description:
      "Private schedules and ministry tools for LV Zion members.",
    start_url: "/worship",
    scope: "/",
    display: "standalone",
    background_color: "#fbfbfa",
    theme_color: "#27343d",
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
