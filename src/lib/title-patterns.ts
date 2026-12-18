/**
 * Title-word patterns (Postgres regex syntax, run on folded titles: lower case, no accents). Kept here without any
 * database code so components that run in the browser (the partner offers in search results) can use them as well;
 * src/lib/jobs.ts re-exports them.
 */
/** Secondments in a (folded) title: "SECONDMENT – …", "Seconded National Experts", "SNE", French "détachement". */
export const SECONDMENT_TITLE = "\\m(secondments?|seconded|snes?|detachements?)\\M";
/** Consultancy words in titles (folded): Consultant, Consultancy, Consultor(a), Consultoría, individual contractor, IC. Not "Consular". */
export const CONSULT_TITLE = "\\m(consultante?s?|consultancy|consultancies|consultor[ae]?s?|consultoria|individual contractors?|individual contract|ic)\\M";
/** Volunteer posts in titles (folded): UN Volunteer, UNV, national or international volunteer, volontaire, voluntario/a. */
export const VOLUNTEER_TITLE = "\\m(unv|un volunteers?|united nations volunteers?|national volunteers?|international volunteers?|volunteers?|volontaires?|voluntari[oa]s?)\\M";
/** Title words of an internship or traineeship (folded: lower case, no accents). */
export const INTERN_TITLE = "\\m(interns?|internships?|trainees?|traineeships?|stagiaires?|pasantias?|pasantes?|practicas profesionales|blue book)\\M";
