import HomeChat from "../components/HomeChat";
import { useSearchParams } from "@solidjs/router";
import { Show } from "solid-js";

export default function Home() {
  const [search] = useSearchParams();
  return <Show when={String(search.conversation || "1")} keyed>{id => <HomeChat threadId={id} />}</Show>;
}
