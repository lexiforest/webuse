import { themeInitScript } from "./theme-init";

export default function Document() {
  return (
    <html>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Webuse</title>
        <script innerHTML={themeInitScript} />
        <link rel="icon" type="image/png" sizes="64x64" href="/favicon-light.png" />
        <script src="/favicon-theme.js" defer />
      </head>
      <body><div id="app" /></body>
    </html>
  );
}
