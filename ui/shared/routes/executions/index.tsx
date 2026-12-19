import { useSearchParams } from "@solidjs/router";
import ExecutionList from "../../components/ExecutionList";

export default function Executions() {
  const [params] = useSearchParams();
  return <ExecutionList projectId={String(params.project_id ?? "")} />;
}
