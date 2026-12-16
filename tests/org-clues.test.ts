import { describe, expect, it } from "vitest";
import { knownOrgByAtsPath, knownOrgByHost, knownOrgFromTitle, orgFromText, orgFromTitleCodes } from "@/lib/feeds/extract";
import { boardTitleOrg } from "@/lib/feeds/tidy";

// Real titles and links of open vacancies that had no employer (data audit, Dec 2026).
describe("employers of listings their feed doesn't name", () => {
  it("the Oracle site UNDP shares with UN Women and UNFPA", () => {
    const base = "https://estm.fa.em2.oraclecloud.com/hcmUI/CandidateExperience/en/sites";
    expect(knownOrgByAtsPath(`${base}/CX_1/job/38391`)?.name).toBe("UNDP");
    expect(knownOrgByAtsPath(`${base}/CX_1001/job/38543`)?.name).toBe("UN Women");
    expect(knownOrgByAtsPath(`${base}/CX_2003/job/38582`)?.name).toBe("UNFPA");
    expect(knownOrgByAtsPath(`${base}/CX_1/requisitions/job/33395`)).toBeUndefined();
    expect(knownOrgByAtsPath(`${base}/CX_3001/job/36996`)).toBeUndefined();
  });
  it("EU agencies by their reference codes", () => {
    expect(orgFromTitleCodes("Administrative Officer (FG IV) – EUAA/2026/CA/008")?.name).toBe("European Union Agency for Asylum");
    expect(orgFromTitleCodes("AML Expert – AMLA/CA/2026/37")?.name).toBe("Anti-Money Laundering Authority");
    expect(orgFromTitleCodes("Communication Officer – F4E/TA/AD7/2026/0301")?.name).toBe("Fusion for Energy");
    expect(orgFromTitleCodes("Cedefop/2026/07/AD: Campaign and Communication Expert")?.name).toBe("Cedefop");
    expect(orgFromTitleCodes("Security Officer (AD10), Ref. eu-LISA/26/TA/AD10/21.1")?.name).toBe("eu-LISA");
    expect(orgFromTitleCodes("Head of Sector Operational Reporting, Training and Expertise (26/EJ/08)")?.name).toBe("Eurojust");
    expect(orgFromTitleCodes("Senior Policy Expert – PRSP SRRR TA-56-2026")).toBeUndefined();
    expect(orgFromTitleCodes("Monitoring and Evaluation Officer, M&E/Reporting")).toBeUndefined();
    expect(orgFromTitleCodes("Liaison Officer UN/EU Relations")).toBeUndefined();
    expect(orgFromTitleCodes("Legal Officer ICC/ICTY")).toBeUndefined();
  });
  it("names in the title", () => {
    expect(knownOrgFromTitle("Trade Policy Manager – ICC")?.name).not.toBe("International Criminal Court");
    expect(knownOrgFromTitle("CDT – 2027 – 2028 Traineeship Call")?.name).toBe("Translation Centre for the Bodies of the EU");
    expect(knownOrgFromTitle("Corporate Applications Senior Specialist at the European University Institute")?.name).toBe("European University Institute");
    expect(knownOrgFromTitle("Senior Specialist-Europol Financial Intelligence Public-Private Partnership (EFIPPP) Manager, Stakeholder Management Team, Financial Crime Unit (AD6) | Europol")?.name).toBe("Europol");
  });
  it("career sites", () => {
    expect(knownOrgByAtsPath("https://career5.successfactors.eu/sfcareer/jobreqcareer?jobId=24642&company=1657261P")?.name).toBe("International Criminal Court");
    expect(knownOrgByHost("careers.unu.edu")?.name).toBe("United Nations University");
    expect(knownOrgByHost("e-recruitment.unitar.org")?.name).toBe("UNITAR");
    expect(knownOrgByHost("recruit.imo.org")?.name).toBe("International Maritime Organization");
    expect(knownOrgByHost("erecruitment.ecdc.europa.eu")?.name).toBe("European Centre for Disease Prevention and Control");
    expect(knownOrgByHost("wipo.taleo.net")?.name).toBe("WIPO");
    expect(knownOrgByHost("amla.gestmax.eu")?.name).toBe("Anti-Money Laundering Authority");
  });
  it("the employer the page names most", () => {
    expect(orgFromText("The European Union Agency for Railways ... Join Europol. Europol is the EU's law enforcement agency. Europol offers")?.name).toBe("Europol");
    expect(orgFromText("WHO WE ARE. We are the Anti-Money Laundering Authority. WHO can apply")).toBeUndefined();
    expect(orgFromText("Europol and Eurojust work together. Europol, Eurojust.")).toBeUndefined();
    expect(orgFromText("The International Criminal Court is ... The International Criminal Court offers")?.name).toBe("International Criminal Court");
    expect(orgFromText("The United Nations Development Programme (UNDP) is hiring. United Nations Development Programme staff ... The United Nations does not charge a fee. The United Nations ...")?.name).toBe("UNDP");
    expect(orgFromText("We work with United Nations agencies and the United Nations system.")).toBeUndefined();
    expect(orgFromText(`Ministry of Health is recruiting. ${"x ".repeat(2500)} The project is financed by the World Bank. Procurement follows World Bank guidelines.`)).toBeUndefined();
  });
  it("EuroJobSites titles", () => {
    expect(boardTitleOrg("Legal Policy Intern – CCBE – Council of Bars and Law Societies of Europe, Brussels", "www.eurojobsites.com")).toBe("Council of Bars and Law Societies of Europe");
    expect(boardTitleOrg("EU Environmental Policy Advisor/in/Manager/in – ZVEI – Zentralverband der Elektro – und Digitalindustrie, Brussels", "www.eurojobsites.com")).toBe("ZVEI");
    expect(boardTitleOrg("Legal Policy Intern – CCBE – Council of Bars, Brussels", "example.org")).toBeNull();
    expect(boardTitleOrg("Public Affairs Manager – ECPA – Brussels", "www.eurojobsites.com")).toBe("ECPA");
    expect(boardTitleOrg("Policy Advisor – Energy – Brussels", "www.eurojobsites.com")).toBeNull();
    expect(boardTitleOrg("Administrative & Communications Trainee (CIP) – CITA – International Motor Vehicle Inspection Committee, Brussels", "www.eurojobsites.com")).toBe("International Motor Vehicle Inspection Committee");
  });
});
