import { Router } from "./router";
import { WebuseWorkspace } from "../shared/index";
import { localClient } from "./local";
import UsageTelemetry from "./components/UsageTelemetry";
import "./app.css";

export default function App() {
  return (
    <Router>{props => (
      <WebuseWorkspace options={{ client: localClient, basePath: "/", storageKey: "webuse", settings: true }}>
        <UsageTelemetry />
        {props.children}
      </WebuseWorkspace>
    )}</Router>
  );
}
