import type { Metadata, Viewport } from "next";
import "./globals.css";
import { BRAND } from "./config";

export const metadata: Metadata = {
  title: `${BRAND.name} | Project finance (demo)`,
  description: "Portfolio demo: budgets, purchases, payments and profit for renovation projects. All data is invented.",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: BRAND.mark, statusBarStyle: "default" },
  formatDetection: { telephone: false },
  other: { "apple-mobile-web-app-capable": "yes" },
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
    apple: "/apple-touch-icon.png",
  },
};

// viewport-fit=cover lets the app use the full screen on phones with a notch; the styles add the safe-area padding.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#ffffff",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
