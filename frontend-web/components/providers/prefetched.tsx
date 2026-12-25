import type { ReactNode } from "react";
import { dehydrate, HydrationBoundary, QueryClient, type QueryKey } from "@tanstack/react-query";

// Runs a page's public queries on the server so the first HTML already holds
// the list; crawlers and link previews never see the loading skeleton. A query
// that fails is left out, and the browser then loads it as it always did.
export async function Prefetched({
  queries,
  children,
}: {
  queries: { queryKey: QueryKey; queryFn: () => Promise<unknown> }[];
  children: ReactNode;
}) {
  const client = new QueryClient();
  await Promise.all(queries.map((query) => client.prefetchQuery(query)));
  return <HydrationBoundary state={dehydrate(client)}>{children}</HydrationBoundary>;
}
