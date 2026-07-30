import { notFound, redirect } from "next/navigation";

import { isWorshipDisabled } from "@/lib/worship/flags";

export default async function LegacyWorshipJoinPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  if (isWorshipDisabled()) notFound();
  const { token } = await params;
  redirect(`/worship/join#${encodeURIComponent(token)}`);
}
