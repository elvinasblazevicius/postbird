import { JobTypeListing, jobTypeMetadata } from "@/components/job-type-page";

export const dynamic = "force-dynamic";

const PATH = "/volunteer-roles";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ searchParams }: Props) {
  return jobTypeMetadata(PATH, searchParams);
}

export default function VolunteerRolesPage({ searchParams }: Props) {
  return <JobTypeListing path={PATH} searchParams={searchParams} />;
}
