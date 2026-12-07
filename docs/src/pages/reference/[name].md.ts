import type { APIRoute } from "astro";

// Maintainer notes are optional and are absent from clean public checkouts.
const references = import.meta.glob<string>("../../../../HUMAN.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

export function getStaticPaths() {
  return Object.values(references).map((content) => ({
    params: { name: "HUMAN" },
    props: { content },
  }));
}

export const GET: APIRoute = ({ props }) =>
  new Response(props.content, {
    headers: { "Content-Type": "text/markdown; charset=utf-8" },
  });
