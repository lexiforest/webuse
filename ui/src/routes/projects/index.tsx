import { useI18n } from "~/lib/i18n/context";
import { Show } from "solid-js";
import { A, useNavigate } from "@solidjs/router";
import { FiBarChart2, FiCloud, FiEdit3, FiPlay } from "solid-icons/fi";

import { Button } from "~/components/ui/button";
import TableView from "~/components/TableView";
import { createPaginatedList } from "~/lib/paginated-list";

type ProjectRow = {
  id: number;
  name: string;
  cron: string;
  status: string;
  updatedAt: string;
};

export default function Projects() {
  const { t, label } = useI18n();
  const navigate = useNavigate();
  const list = createPaginatedList<ProjectRow>(() => "/api/projects", "projects");
  const { items: projects, loading, error, setError } = list;

  const deleteProject = (id: number) => {
    if (!window.confirm(t("Delete this project? This cannot be undone."))) {
      return;
    }

    setError(undefined);

    void (async () => {
      try {
        const response = await fetch(`/api/projects?id=${id}`, { method: "DELETE" });
        if (!response.ok) {
          throw new Error(`Failed to delete project (${response.status})`);
        }

        await list.reload();
        window.dispatchEvent(new Event("webuse:projects-changed"));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to delete project");
      }
    })();
  };

  const runProject = (id: number) => {
    setError(undefined);

    void (async () => {
      try {
        const response = await fetch("/api/executions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: id }),
        });
        if (!response.ok) {
          const data = (await response.json().catch(() => ({}))) as { error?: string };
          throw new Error(data.error || `Failed to queue execution (${response.status})`);
        }

        navigate("/executions");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to queue execution");
      }
    })();
  };

  return (
    <>
      <div class="mb-6 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 class="text-3xl font-bold text-foreground">{t("Projects")}</h1>
          <p class="mt-1 text-sm text-muted-foreground">{t("Project source files and local crawl executions")}</p>
        </div>
        <Button as={A} href="/projects/convert" variant="secondary">{t("Convert a Scrapy project")}</Button>
      </div>

      <section class="rounded-lg border border-border bg-background p-4">
        <Show when={error()}>
          {message => (
            <div class="mb-4 rounded border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {message()}
            </div>
          )}
        </Show>
        <TableView
          items={projects()}
          pagination={list.pagination()} onPageChange={list.setPage} onPageSizeChange={list.setPageSize}
          columns={["ID", t("Name"), t("Schedule"), t("Status"), t("Updated"), t("Actions")]}
          loading={loading()}
          loadingText="Loading projects..."
          emptyText={t("No projects yet.")}
          itemLabel="projects"
          renderRow={project => (
            <tr class="transition-colors hover:bg-card/70">
              <td>#{project.id}</td>
              <td class="font-medium text-foreground">{project.name}</td>
              <td>{project.cron || t("Manual")}</td>
              <td>{label(project.status)}</td>
              <td>{project.updatedAt}</td>
              <td class="flex gap-2">
                <Button
                  variant="primary"
                  type="button"
                  onClick={() => runProject(project.id)}
                >
                  <FiPlay size={13} stroke-width={2} aria-hidden="true" /> {t("Run")} </Button>
                <Button
                  variant="secondary"
                  type="button"
                  disabled
                  title={t("Cloud deployment is coming soon")}
                >
                  <FiCloud size={13} stroke-width={2} aria-hidden="true" /> {t("Deploy")} </Button>
                <Button variant="secondary"
                  type="button"
                  onClick={() => navigate(`/executions?project_id=${project.id}`)}
                >
                  <FiBarChart2 size={13} stroke-width={2} aria-hidden="true" /> {t("Executions")} </Button>
                <Button variant="secondary"
                  type="button"
                  onClick={() => navigate(`/projects/${project.id}/files`)}
                >
                  <FiEdit3 size={13} stroke-width={2} aria-hidden="true" /> {t("Edit")} </Button>
                <Button
                  variant="destructive"
                  type="button"
                  onClick={() => deleteProject(project.id)}
                > {t("Delete")} </Button>
              </td>
            </tr>
          )}
        />
      </section>
    </>
  );
}
