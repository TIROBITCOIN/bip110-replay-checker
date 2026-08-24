import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "BIP-110 Replay Checker",
  description:
    "Check whether a Bitcoin mainnet transaction ID is observed on the BIP-110/RDTS chain."
};

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
