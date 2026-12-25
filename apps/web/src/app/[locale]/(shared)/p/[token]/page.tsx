import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PublishedPlay } from "@/modules/boards/components/published-play";
import { getPublicPrototype } from "@/modules/boards/server";

type Props = { params: Promise<{ locale: string; token: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const prototype = await getPublicPrototype((await params).token);
  return prototype ? { title: prototype.name } : {};
}

/** BRD-71: a published prototype, for anyone holding its address, signed out. */
export default async function PublishedPrototypePage({ params }: Props) {
  const { token } = await params;
  const prototype = await getPublicPrototype(token);
  if (!prototype) notFound();
  return <PublishedPlay prototype={prototype} token={token} />;
}
