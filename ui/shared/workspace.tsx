import { Loading, type ParentProps } from "solid-js";
import { WebuseContext, createWorkspace, type WebuseOptions } from "./context";
import { ModelStatusProvider } from "./components/ModelIndicator";
import { SidebarProvider } from "./components/SidebarProvider";
import { HarnessNotificationsProvider } from "./components/HarnessNotifications";
import Dashboard from "./layout/dashboard";
import { ThemeProvider, useTheme } from "./components/ThemeProvider";
import { I18nProvider, useI18n } from "./lib/i18n/context";

function Scope(props: ParentProps) {
  const { mode } = useTheme();
  const { locale } = useI18n();
  return <div class="webuse-ui" data-theme={mode()} lang={locale()}>{props.children}</div>;
}

export function WebuseProvider(props: ParentProps<{ options: WebuseOptions }>) {
  const workspace = createWorkspace(props.options);
  return (
    <WebuseContext value={workspace}>
      <I18nProvider>
        <ThemeProvider>
          <Scope>
            <ModelStatusProvider>
              <SidebarProvider>
                <HarnessNotificationsProvider>{props.children}</HarnessNotificationsProvider>
              </SidebarProvider>
            </ModelStatusProvider>
          </Scope>
        </ThemeProvider>
      </I18nProvider>
    </WebuseContext>
  );
}

export function WebuseWorkspace(props: ParentProps<{ options: WebuseOptions }>) {
  return (
    <WebuseProvider options={props.options}>
      <Dashboard><Loading>{props.children}</Loading></Dashboard>
    </WebuseProvider>
  );
}
