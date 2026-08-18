import type { Metadata } from "next";
import { DM_Sans, Fraunces } from "next/font/google";
import AuthLinkCatcher from "./auth-link-catcher";
import "./globals.css";

const sans = DM_Sans({
  variable: "--font-sans",
  subsets: ["latin"],
});

const display = Fraunces({
  variable: "--font-display",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Tablr",
  description:
    "Autonomous restaurant website modernization — generate, revise with Sous, deploy, and sell.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`${sans.variable} ${display.variable} antialiased`}>
        <AuthLinkCatcher />
        {children}
      </body>
    </html>
  );
}
