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
  title: "DataPilot — Turn messy spreadsheets into clean data and clear answers",
  description:
    "Upload a CSV or a PDF with tables. DataPilot finds quality issues, lets you fix them with a preview and undo, and charts what the numbers say. No account needed.",
  openGraph: {
    title: "DataPilot — clean data and clear answers from a messy spreadsheet",
    description:
      "Upload a CSV or PDF, fix quality issues with a preview and undo, and explore what your data says.",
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
