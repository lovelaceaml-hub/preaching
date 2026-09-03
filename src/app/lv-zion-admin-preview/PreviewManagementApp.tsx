"use client";

import { ManagementApp } from "@/components/partner/manage/ManagementApp";
import { previewClient } from "./preview-client";

export function PreviewManagementApp() {
  return (
    <div className="min-h-screen bg-[#f4f1eb] px-5 pt-6 sm:px-8 lg:px-10 lg:pt-8">
      <div className="mx-auto max-w-[1240px]">
        <a href="#main-content" className="admin-skip-link">Skip to main content</a>
        <main id="main-content" tabIndex={-1}>
          <ManagementApp client={previewClient} basePath="/lv-zion-admin-preview" preview />
        </main>
        <div
          role="status"
          className="admin-preview-disclosure"
        >
          <p className="font-bold">Preview only</p>
          <p>All names are fictional. Changes stay in this browser preview. No database or email is used.</p>
        </div>
      </div>
    </div>
  );
}
