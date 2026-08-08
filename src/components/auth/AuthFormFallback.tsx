import { LoaderCircle } from "lucide-react";

/**
 * What streams while a sign-in/sign-up form's client chunk loads. Real markup
 * with the page's name on it — never a blank shell — so even a stalled chunk
 * leaves the visitor a page that says what it is.
 */
export function AuthFormFallback({ title }: { title: string }) {
  return (
    <div className="mx-auto max-w-lg px-5 py-10 sm:py-16">
      <section className="rounded-[28px] border border-[#ddd6ce] bg-[#fbfbfa] p-7 sm:p-9">
        <h1 className="text-3xl font-semibold tracking-[-0.02em]">{title}</h1>
        <p
          className="mt-4 flex items-center gap-2 text-sm text-[#716b63]"
          role="status"
          aria-live="polite"
        >
          <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
          Opening…
        </p>
      </section>
    </div>
  );
}
