import { browserHistory, createRouter } from "@solidjs/router";
import { fileRoutes } from "@solidjs/router/fs";
import { pageRoutes } from "virtual:file-routes";
import { createProjection } from "solid-js";

// Own parameter tracking at the router root, even when a lazy page reads a key first.
const history = browserHistory();
history.utils = {
  ...history.utils,
  paramsWrapper: read => createProjection(read),
  queryWrapper: read => createProjection(read),
};

export const Router = createRouter({
  history,
  routes: fileRoutes(pageRoutes),
});
