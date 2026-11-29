/** The lowest education a vacancy asks for (jobs.min_education, src/lib/feeds/education.ts), as cards show it. */
export function educationLabel(level: string | null | undefined): string | null {
  switch (level) {
    case "Secondary": return "Secondary school";
    case "Bachelor's": return "Bachelor's degree";
    case "Master's": return "Master's degree";
    case "PhD": return "PhD";
    default: return null;
  }
}
