import ChartsSection from "./ChartsSection";
import type { ChartsData } from "@/lib/charts";
export default function ChartsStaticSection({ data }: { data: ChartsData }) {
  return <ChartsSection data={data} />;
}
