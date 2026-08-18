"use client";

import { useState } from "react";

export function CopyInviteLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    await navigator.clipboard.writeText(url);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  return (
    <button
      type="button"
      onClick={copy}
      className="rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-[#1a1208]"
    >
      {copied ? "Copied" : "Copy invite link"}
    </button>
  );
}
