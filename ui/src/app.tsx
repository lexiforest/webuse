import { Router } from "@solidjs/router";
import { FileRoutes } from "@solidjs/start/router";
import { Suspense } from "solid-js";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { ModelStatusProvider } from "~/components/ModelIndicator";
import { SidebarProvider } from "~/components/SidebarProvider";
import { HarnessNotificationsProvider } from "~/components/HarnessNotifications";
import Dashboard from "~/layout/dashboard";
import { ThemeProvider } from "~/components/ThemeProvider";
import { I18nProvider } from "~/lib/i18n/context";
import "./app.css";

export default function App() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 4000 } } });
  return (
    <Router
      root={props => (
        <I18nProvider><ThemeProvider><QueryClientProvider client={queryClient}><ModelStatusProvider><SidebarProvider><HarnessNotificationsProvider><Dashboard><Suspense>{props.children}</Suspense></Dashboard></HarnessNotificationsProvider></SidebarProvider></ModelStatusProvider></QueryClientProvider></ThemeProvider></I18nProvider>
      )}
    >
      <FileRoutes />
    </Router>
  );
}
