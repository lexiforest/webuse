import { createHttpClient, type WebuseCapabilities } from "../shared/protocol";

export const localCapabilities: WebuseCapabilities = {
  localFiles: true, modelConfiguration: true, browser: true, checkpoints: true,
};

export const localClient = createHttpClient("/api", localCapabilities, (url, init) => fetch(url, init));
