import { JobTypeListing, jobTypeMetadata } from "@/components/job-type-page";

export const dynamic = "force-dynamic";

const PATH = "/consultancies";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ searchParams }: Props) {
  return jobTypeMetadata(PATH, searchParams);
}

export default function ConsultanciesPage({ searchParams }: Props) {
  return <JobTypeListing path={PATH} searchParams={searchParams} />;
}
