import ProjectRun from "../../../components/ProjectRun";
import { TabsContent } from "../../../components/ui/Tabs";
import { useProject } from "../../../components/ProjectProvider";

export default function Run() {
  const { projectId, isDirty, saving, projectBusy } = useProject();
  return (
    <TabsContent value="run" class="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6">
      <ProjectRun projectId={projectId} unsaved={isDirty()} busy={saving() || projectBusy()} />
    </TabsContent>
  );
}
