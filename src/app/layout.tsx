import type { Metadata, Viewport } from "next";
import { Poppins } from "next/font/google";
import { ReportingStoreProvider } from "@/hooks/use-reporting-store";
import "./globals.css";

const poppins = Poppins({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600"],
  variable: "--font-poppins",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "PM Cortex — Project Portfolio & Resource Reporting",
    template: "%s | PM Cortex",
  },
  description:
    "Internal IT project portfolio reporting, hybrid Master Timeline, and cross-project resource workload dashboard.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fafafa" },
    { media: "(prefers-color-scheme: dark)", color: "#09090b" },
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
      className={poppins.variable}
      suppressHydrationWarning
    >
      <body className="font-sans font-normal antialiased">
        <ReportingStoreProvider>{children}</ReportingStoreProvider>
      </body>
    </html>
  );
}
