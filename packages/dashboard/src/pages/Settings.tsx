import { PageLayout, PageTitle } from "../components/Page";
import { AppearanceSection } from "../components/settings/AppearanceSection";
import { DataSection } from "../components/settings/DataSection";
import { LayoutSection } from "../components/settings/LayoutSection";
import { PreviewPanel } from "../components/settings/PreviewPanel";
import { ShortcutsSection } from "../components/settings/ShortcutsSection";
import { TypographySection } from "../components/settings/TypographySection";
import { AriseSection } from "../components/settings/AriseSection";

export function SettingsPage() {
  return (
    <PageLayout>
      <PageTitle title="Preferences" />
      <div className="flex flex-col gap-6">
        <AriseSection />
        <PreviewPanel />
        <AppearanceSection />
        <TypographySection />
        <LayoutSection />
        <ShortcutsSection />
        <DataSection />
      </div>
    </PageLayout>
  );
}
