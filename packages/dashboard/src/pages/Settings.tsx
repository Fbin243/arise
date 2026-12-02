import { PageLayout, PageTitle } from "../components/Page";
import { AppearanceSection } from "../components/settings/AppearanceSection";
import { DataSection } from "../components/settings/DataSection";
import { LayoutSection } from "../components/settings/LayoutSection";
import { PreviewPanel } from "../components/settings/PreviewPanel";
import { KeymapSection } from "../components/settings/KeymapSection";
import { TypographySection } from "../components/settings/TypographySection";
import { JanitorSection } from "../components/settings/JanitorSection";

export function SettingsPage() {
  return (
    <PageLayout>
      <PageTitle title="Preferences" />
      <div className="flex flex-col gap-6">
        <JanitorSection />
        <PreviewPanel />
        <AppearanceSection />
        <TypographySection />
        <LayoutSection />
        <KeymapSection />
        <DataSection />
      </div>
    </PageLayout>
  );
}
