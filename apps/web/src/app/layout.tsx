import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { API_BASE_URL } from "@/lib/api";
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
  title: "DataPilot — Clean up a messy spreadsheet. No prompts needed.",
  description:
    "Drop a CSV, Excel workbook or PDF, or paste a Google Sheets link. DataPilot finds the problems, previews every fix with undo, and works the same way every time. Your rows are never sent to an AI.",
  openGraph: {
    title: "DataPilot — clean up a messy spreadsheet, no prompts needed",
    description:
      "Drop a spreadsheet, see every problem, preview each fix with undo. Same steps every time, and your rows are never sent to an AI.",
    type: "website",
  },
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
        {/* The home page calls the API on load; open that connection early. */}
        <link rel="preconnect" href={API_BASE_URL} crossOrigin="anonymous" />
        <script dangerouslySetInnerHTML={{ __html: COLOR_SCHEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}
