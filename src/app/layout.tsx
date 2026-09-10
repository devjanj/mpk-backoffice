import type { Metadata } from "next";
import { DM_Sans, DM_Mono } from "next/font/google";
import "./globals.css";

// DM Sans matches the typography loaded on mizarstvo-pravikot.si
const dmSans = DM_Sans({
  variable: "--font-geist-sans",
  subsets: ["latin", "latin-ext"],
});

const dmMono = DM_Mono({
  variable: "--font-geist-mono",
  weight: ["300", "400", "500"],
  subsets: ["latin", "latin-ext"],
});

export const metadata: Metadata = {
  title: "MPK Backoffice | Carpentry Dashboard",
  description: "Internal management tool for Mizarstvo Pravi Kot",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`${dmSans.variable} ${dmMono.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}
