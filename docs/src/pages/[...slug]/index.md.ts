import type { APIRoute, GetStaticPaths } from "astro";
import { agentPages } from "../../agent-docs";

export const getStaticPaths: GetStaticPaths = () => agentPages.map((page) => ({
  params: { slug: page.slug || undefined },
  props: { content: page.content },
}));

export const GET: APIRoute = ({ props }) => new Response(props.content, {
  headers: { "Content-Type": "text/markdown; charset=utf-8" },
});
