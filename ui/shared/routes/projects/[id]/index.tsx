import { TabsContent } from "../../../components/ui/Tabs";
import { useProject } from "../../../components/ProjectProvider";

export default function AgentPage() {
  const { Agent } = useProject();
  return (
    <TabsContent value="harness" class="flex min-h-0 flex-1 flex-col">
      <div class="project-harness-full flex min-h-0 w-full flex-1 flex-col">
        <Agent />
      </div>
    </TabsContent>
  );
}
