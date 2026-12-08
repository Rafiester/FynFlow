import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { ReportingStoreProvider } from "@/hooks/use-reporting-store";
import "./globals.css";

const geistSans = Geist({
  subsets: ["latin"],
  variable: "--font-geist-sans",
  display: "swap",
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
  display: "swap",
});

const THEME_INIT_SCRIPT = `(function(){try{var raw=localStorage.getItem("pm-cortex-ui-prefs-v1");var theme=raw?(JSON.parse(raw).theme||"light"):"light";var isDark=theme==="dark"||(theme==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",isDark);}catch(e){}})();`;

export const metadata: Metadata = {
  applicationName: "FynFlow",
  title: {
    default: "FynFlow — Less Chaos. More Flow.",
    template: "%s | FynFlow",
  },
  description:
    "Operational Intelligence Platform — A unified workspace for project monitoring, team workload management, operational analytics, reporting, and integrations.",
  openGraph: {
    title: "FynFlow — Less Chaos. More Flow.",
    description:
      "Operational Intelligence Platform — A unified workspace for project monitoring, team workload management, operational analytics, reporting, and integrations.",
    siteName: "FynFlow",
    type: "website",
  },
  icons: {
    icon: [{ url: "/favicon.svg", type: "image/svg+xml" }],
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fafafa" },
    { media: "(prefers-color-scheme: dark)", color: "#121212" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="font-sans font-normal antialiased">
        <ReportingStoreProvider>{children}</ReportingStoreProvider>
      </body>
    </html>
  );
}
