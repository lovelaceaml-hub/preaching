import { LoaderCircle } from "lucide-react";

/**
 * The app-wide loading state. Before this file existed, a slow navigation
 * rendered NOTHING — on a phone with a weak signal the screen simply froze on
 * the old page, which is one of the ways sign-in "did nothing" on launch day.
 */
export default function RootLoading() {
  return (
    <div className="grid min-h-dvh place-items-center bg-[#fbfbfa] px-5">
      <div className="text-center" role="status" aria-live="polite">
        <LoaderCircle
          className="mx-auto size-7 animate-spin text-[#9b472f]"
          aria-hidden="true"
        />
        <p className="mt-4 text-sm font-semibold text-[#716b63]">Opening…</p>
      </div>
    </div>
  );
}
