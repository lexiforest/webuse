import type { APIRoute, GetStaticPaths } from "astro";
import { agentSkills } from "../../../agent-docs";

export const getStaticPaths: GetStaticPaths = () => agentSkills.map((skill) => ({
  params: { skill: skill.name },
  props: { content: skill.content },
}));

export const GET: APIRoute = ({ props }) => new Response(props.content, {
  headers: { "Content-Type": "text/markdown; charset=utf-8" },
});
