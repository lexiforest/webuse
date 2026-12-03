import { json } from "~/lib/server/http";
import { homeOverview } from "~/lib/server/home-status";
export function GET() { return json(homeOverview()); }
