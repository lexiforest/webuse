import { useI18n } from "../../../lib/i18n/context";
import { TextField, TextFieldInput, TextFieldLabel } from "../../../components/ui/text-field";
import { Button } from "../../../components/ui/button";
import { TabsContent } from "../../../components/ui/Tabs";
import { useProject } from "../../../components/ProjectProvider";

export default function Settings() {
  const { t } = useI18n();
  const { name, setName, saving, projectBusy, submitProject } = useProject();
  return (
    <TabsContent value="settings" class="overflow-y-auto px-4 py-6 sm:px-6">
      <form onSubmit={submitProject} class="grid w-full max-w-lg justify-items-start gap-4">
        <TextField class="w-full" value={name()} required onChange={value => setName(value)}>
          <TextFieldLabel>{t("Project name")}</TextFieldLabel>
          <TextFieldInput />
        </TextField>
        <Button variant="primary" type="submit" disabled={saving() || projectBusy()}>
          {saving() ? t("Saving...") : t("Save project")}
        </Button>
      </form>
    </TabsContent>
  );
}
