import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { JsonLd } from "@/components/shared/json-ld";
import { Prefetched } from "@/components/providers/prefetched";
import { BlogPublicDetail } from "@/features/blogs/blog-public-detail";
import { isApiError } from "@/lib/api";
import { blogService } from "@/services/blogService";

// null = no such post (a real 404). undefined = the API hiccuped: the page
// falls back to site defaults and the browser tries again itself.
const getPost = cache((slug: string) =>
  blogService.getPublished(slug).catch((error: unknown) => (isApiError(error, 404) ? null : undefined)),
);

export async function generateMetadata(props: PageProps<"/blogs/[slug]">): Promise<Metadata> {
  const post = await getPost((await props.params).slug);
  if (!post) return { title: "Blog | GalleryZone" };
  const description = post.excerpt.slice(0, 155);
  return {
    title: `${post.title} | GalleryZone`,
    description,
    ...(post.coverImageUrl && {
      openGraph: {
        siteName: "GalleryZone",
        type: "article",
        url: "./",
        images: [{ url: post.coverImageUrl, alt: post.title }],
      },
    }),
  };
}

export default async function BlogDetailPage(props: PageProps<"/blogs/[slug]">) {
  const { slug } = await props.params;
  const post = await getPost(slug);
  if (post === null) notFound();
  return (
    <>
      {post && (
        <JsonLd
          data={{
            "@context": "https://schema.org",
            "@type": "BlogPosting",
            headline: post.title,
            description: post.excerpt,
            image: post.coverImageUrl ?? undefined,
            datePublished: post.publishedAt ?? undefined,
            author: { "@type": "Person", name: post.authorName },
            publisher: { "@type": "Organization", name: "GalleryZone" },
          }}
        />
      )}
      <SiteHeader />
      <main className="flex flex-1 flex-col">
        <Prefetched queries={[{ queryKey: ["blogs-public", slug], queryFn: () => getPost(slug) }]}>
          <BlogPublicDetail slug={slug} />
        </Prefetched>
      </main>
      <SiteFooter />
    </>
  );
}
