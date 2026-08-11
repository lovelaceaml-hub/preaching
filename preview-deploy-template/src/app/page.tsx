import { PartnerPreviewApp } from "../components/partner/preview/PartnerPreviewApp";
import { sampleWeek } from "../lib/partner/preview/sample-week";

export default function SamplePreviewPage() {
  return <PartnerPreviewApp week={sampleWeek()} />;
}
