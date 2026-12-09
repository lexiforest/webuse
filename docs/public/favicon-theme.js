(() => {
  const icon = document.querySelector('link[rel~="icon"]');
  if (!icon) return;
  const light = icon.href;
  const dark = new URL("favicon-dark.png", light).href;
  const theme = window.matchMedia("(prefers-color-scheme: dark)");
  const update = () => { icon.href = theme.matches ? dark : light; };
  update();
  theme.addEventListener("change", update);
})();
