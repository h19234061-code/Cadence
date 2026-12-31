import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import { AccessGate } from "@/components/AccessGate";
import { AuthProvider } from "@/components/AuthProvider";
import DeviceGate from "@/components/DeviceGate";
import { AppShell } from "@/components/AppShell";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Cadence",
  description: "Plan your study schedule and practice with an AI tutor.",
  applicationName: "Cadence",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  // Makes "Add to Home Screen" on iPhone open full-screen with the right name.
  appleWebApp: {
    capable: true,
    title: "Cadence",
    statusBarStyle: "black-translucent",
  },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Lets the page draw under the notch / home indicator so the safe-area
  // padding in AppShell and the tutor chat actually applies on iPhone.
  viewportFit: "cover",
  themeColor: "#09090B",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} dark h-full bg-[#09090B] antialiased`}
    >
      <body className="min-h-full overscroll-y-none bg-[#09090B] text-zinc-100 [-webkit-tap-highlight-color:transparent]">
        <AuthProvider>
          <DeviceGate>
          <AccessGate>
            <AppShell>{children}</AppShell>
          </AccessGate>
          </DeviceGate>
        </AuthProvider>
      </body>
    </html>
  );
}
