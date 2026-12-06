import { createMiddleware } from "@solidjs/start/middleware";
import { requireJsonApiBody } from "./lib/server/api-content-type";

export default createMiddleware({
  onRequest: (event) => requireJsonApiBody(event.nativeEvent)
});
