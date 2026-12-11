"use client";

import { DownloadButton } from "@/components/ui/DownloadButton";

interface DashboardPdfButtonProps {
  /** The file's name, used for the PDF's file name. */
  filename: string;
}

/**
 * Saves the dashboard as a PDF through the browser's print dialog ("Save as PDF"), so the
 * charts stay sharp. While printing, the page switches to the light theme and gets a file
 * name, and both go back afterwards.
 */
export function DashboardPdfButton({ filename }: DashboardPdfButtonProps) {
  const handleClick = () => {
    const metas = Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="color-scheme"]'));
    const previousSchemes = metas.map((meta) => meta.content);
    const previousTitle = document.title;
    const stem = filename.replace(/\.[^.]+$/, "") || "dataset";

    const restore = () => {
      metas.forEach((meta, i) => meta.setAttribute("content", previousSchemes[i]));
      document.title = previousTitle;
      window.removeEventListener("afterprint", restore);
    };

    metas.forEach((meta) => meta.setAttribute("content", "light"));
    // Browsers use the page title as the suggested PDF file name.
    document.title = `${stem} – DataPilot dashboard`;
    window.addEventListener("afterprint", restore);
    // Give the charts a frame to redraw in the light theme before the print snapshot.
    requestAnimationFrame(() => requestAnimationFrame(() => window.print()));
  };

  return (
    <DownloadButton onClick={handleClick} className="print-hidden">
      Download dashboard (PDF)
    </DownloadButton>
  );
}
