import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "DataPilot — Automated CSV Cleaning & Exploratory Data Analysis",
  description:
    "Upload, validate, and inspect CSV datasets with a clean Apple-inspired workflow powered by Next.js and FastAPI.",
};

const COLOR_SCHEME_INIT_SCRIPT = `try{var s=localStorage.getItem("color-scheme")||"light";document.querySelectorAll('meta[name="color-scheme"]').forEach(function(m){m.content=s})}catch{}`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <head>
        <meta name="color-scheme" content="light" />
        <script dangerouslySetInnerHTML={{ __html: COLOR_SCHEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}
