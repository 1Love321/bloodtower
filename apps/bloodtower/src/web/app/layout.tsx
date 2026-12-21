import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "../styles/game-tokens.css";
import "@dark-tower/stage-player/styles/stage-player.css";
import "../components/board/board.css";
import "../components/board/scenes.css";
import { PageCapture } from "../components/errors/PageCapture.tsx";
import { StoryAudioShell } from "../components/title/StoryAudioShell.tsx";
import { boardFonts } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: "Blood Tower",
  description: "Blood Tower — open the Story board on the Mac or join as a hunter on iPad.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={boardFonts.variables} suppressHydrationWarning>
      <body>
        <PageCapture>
          <StoryAudioShell>{children}</StoryAudioShell>
        </PageCapture>
      </body>
    </html>
  );
}
