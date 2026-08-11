"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

let hasReloadedForControllerChange = false;

export function PwaRegistration() {
  const pathname = usePathname();
  useEffect(() => {
    if (
      process.env.NODE_ENV !== "production" ||
      pathname.includes("preview") ||
      pathname.includes("directions") ||
      pathname === "/worship-test" ||
      !("serviceWorker" in navigator)
    ) {
      return;
    }

    const handleControllerChange = () => {
      if (hasReloadedForControllerChange) return;
      hasReloadedForControllerChange = true;
      window.location.reload();
    };

    navigator.serviceWorker.addEventListener(
      "controllerchange",
      handleControllerChange,
    );

    void navigator.serviceWorker.register("/sw.js", {
      scope: "/",
      updateViaCache: "none",
    }).catch(() => {
      // The app remains fully usable online if registration is unavailable.
    });

    return () => {
      navigator.serviceWorker.removeEventListener(
        "controllerchange",
        handleControllerChange,
      );
    };
  }, [pathname]);

  return null;
}
