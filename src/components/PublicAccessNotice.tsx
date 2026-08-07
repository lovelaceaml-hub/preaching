/**
 * The answer to the question the congregation actually has.
 *
 * Every public page shows a schedule but offers no way in, and until Section 10
 * flips `LV_ZION_PUBLIC_DEMO` that is correct — sign-up cannot be finished yet.
 * What was missing was saying so. A member who reads a schedule and then hunts
 * for a sign-in button that does not exist concludes the app is broken; a member
 * who is told it is not open yet concludes it is not finished, which is true.
 *
 * Deliberately not a call to action. There is nothing to click, no date
 * promised, and no address to write to: Anthony chose "opens soon, no date" so
 * the line never has to be walked back or personally answered.
 */
export function PublicAccessNotice() {
  return (
    <p className="border-b border-[#e2ddd4] bg-[#f7f4ee] px-4 py-2 text-center text-[13px] leading-5 text-[#5f6661] sm:px-6">
      Member sign-in isn&rsquo;t open yet. You&rsquo;ll hear from the church when it
      is &mdash; nothing here needs an account today.
    </p>
  );
}
