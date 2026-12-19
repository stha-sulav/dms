import type { Metadata } from "next";
import {
  Instrument_Sans,
  Plus_Jakarta_Sans,
  Red_Hat_Mono,
} from "next/font/google";
import { ThemeProvider } from "@/shared/components/theme-provider";
import "./globals.css";

const bodyFont = Instrument_Sans({
  variable: "--font-instrument",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

const headingFont = Plus_Jakarta_Sans({
  variable: "--font-jakarta",
  subsets: ["latin"],
  weight: ["600", "700"],
});

const monoFont = Red_Hat_Mono({
  variable: "--font-redhat-mono",
  subsets: ["latin"],
  weight: ["500", "600"],
});

export const metadata: Metadata = {
  title: "Diabetes Management System",
  description:
    "Track glucose, meals, exercise and medication, and stay connected with your care team.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${bodyFont.variable} ${headingFont.variable} ${monoFont.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
