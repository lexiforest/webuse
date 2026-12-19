import ProjectVisual from "../../../components/ProjectVisual";
import { TabsContent } from "../../../components/ui/Tabs";
import { useProject } from "../../../components/ProjectProvider";

export default function Visual() {
  const { files } = useProject();
  return (
    <TabsContent value="visual" class="flex min-h-0 flex-1 flex-col">
      <ProjectVisual files={files()} />
    </TabsContent>
  );
}
