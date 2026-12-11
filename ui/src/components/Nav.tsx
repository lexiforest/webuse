export default function Nav() {
  return (
    <nav class="border-b border-border bg-card">
      <div class="mx-auto flex h-12 w-full max-w-7xl items-center justify-between px-5">
        <a href="/" class="text-sm font-semibold text-foreground">
          webuse
        </a>
        <div class="flex items-center gap-4 text-sm text-muted-foreground">
          <a href="/" class="hover:text-foreground">
            Builder
          </a>
          <a href="/about" class="hover:text-foreground">
            Docs
          </a>
        </div>
      </div>
    </nav>
  );
}
