import { Router } from "~/router";
import { Loading } from "solid-js";
import { ModelStatusProvider } from "~/components/ModelIndicator";
import { SidebarProvider } from "~/components/SidebarProvider";
import { HarnessNotificationsProvider } from "~/components/HarnessNotifications";
import Dashboard from "~/layout/dashboard";
import { ThemeProvider } from "~/components/ThemeProvider";
import { I18nProvider } from "~/lib/i18n/context";
import "./app.css";

export default function App() {
  return (
    <Router>{props => (
      <I18nProvider>
        <ThemeProvider>
          <ModelStatusProvider>
            <SidebarProvider>
              <HarnessNotificationsProvider>
                <Dashboard><Loading>{props.children}</Loading></Dashboard>
              </HarnessNotificationsProvider>
            </SidebarProvider>
          </ModelStatusProvider>
        </ThemeProvider>
      </I18nProvider>
    )}</Router>
  );
}
