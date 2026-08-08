import Link from "next/link";

export default function RootNotFound() {
  return (
    <div className="grid min-h-dvh place-items-center bg-[#fbfbfa] px-5">
      <section className="w-full max-w-md text-center">
        <h1 className="text-2xl font-semibold text-[#292621]">Page not found</h1>
        <p className="mt-3 text-sm leading-6 text-[#716b63]">
          The page you tried to open is not available.
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex min-h-12 items-center justify-center rounded-xl bg-[#9b472f] px-5 text-sm font-semibold text-white"
        >
          Go to LV Zion home
        </Link>
      </section>
    </div>
  );
}
