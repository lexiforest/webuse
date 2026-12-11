// @refresh reload
import { createHandler, StartServer } from "@solidjs/start/server";
import { themeInitScript } from "~/lib/theme";
import { requestLocale } from "~/lib/i18n/context";

export default createHandler(() => (
  <StartServer
    document={({ assets, children, scripts }) => (
      <html lang={requestLocale()}>
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <script innerHTML={themeInitScript} />
          <link rel="icon" type="image/png" sizes="64x64" href="/favicon-light.png" />
          <script src="/favicon-theme.js" defer />
          {assets}
        </head>
        <body>
          <div id="app">{children}</div>
          {scripts}
        </body>
      </html>
    )}
  />
));
