import type { MetadataRoute } from "next";
import { siteConfig } from "@/lib/site";

/**
 * Lets phones install the site from the browser ("Add to Home Screen"): the logo on the home
 * screen, opening full screen like an app. No app store. Icons are drawn from src/app/icon.svg
 * (public/icon-*.png; src/app/apple-icon.png for iPhones, square, as iOS rounds the corners).
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: siteConfig.name,
    short_name: siteConfig.shortName,
    description: siteConfig.description,
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f4f7fb",
    theme_color: siteConfig.colors.brand,
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
