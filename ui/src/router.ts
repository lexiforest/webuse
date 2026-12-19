import { browserHistory, createRouter } from "@solidjs/router";
import { webuseRoutes } from "../shared/routes";
import { localCapabilities } from "./local";
import { createProjection, lazy } from "solid-js";

// Own parameter tracking at the router root, even when a lazy page reads a key first.
const history = browserHistory();
history.utils = {
  ...history.utils,
  paramsWrapper: read => createProjection(read),
  queryWrapper: read => createProjection(read),
};

export const Router = createRouter({
  history,
  routes: webuseRoutes("/", localCapabilities, lazy(() => import("./settings"))),
});
