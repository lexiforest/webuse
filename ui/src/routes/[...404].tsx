import { A } from "@solidjs/router";

export default function NotFound() {
  return (
    <section class="text-center mx-auto text-muted-foreground p-4">
      <h1 class="max-6-xs text-6xl text-foreground font-thin uppercase my-16">Not Found</h1>
      <p class="mt-8">
        Visit{" "}
        <a href="https://solidjs.com" target="_blank" class="text-primary hover:underline">
          solidjs.com
        </a>{" "}
        to learn how to build Solid apps.
      </p>
      <p class="my-4">
        <A href="/" class="text-primary hover:underline">
          Home
        </A>
        {" - "}
        <A href="/about" class="text-primary hover:underline">
          About Page
        </A>
      </p>
    </section>
  );
}
