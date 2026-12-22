import { englishSync } from "./sync/english";
import { useEffect, useState } from "react";
import { LearnerApp } from "./features/study/LearnerApp";
import { ParentApp } from "./features/parent/ParentApp";
import { DiagnosticsApp } from "./features/diagnostics/DiagnosticsApp";
import { englishPacks } from "./infrastructure/speech/englishAudio";
import { usePwa } from "./pwa";

export default function App() {
  const [route, setRoute] = useState(window.location.hash.slice(1) || "study");
  useEffect(englishSync.watch,[]);
  const tools = usePwa(englishPacks);

  useEffect(() => {
    const syncRoute = () => setRoute(window.location.hash.slice(1) || "study");
    window.addEventListener("hashchange", syncRoute);
    return () => window.removeEventListener("hashchange", syncRoute);
  }, []);

  const openDiagnostics = () => { window.location.hash = "diagnostics"; };
  const openParent = () => { window.location.hash = "parent"; };
  const closeDiagnostics = () => { window.location.hash = "study"; };
  if (route === "diagnostics") {
    return <DiagnosticsApp closeDiagnostics={() => { window.location.hash = "parent/settings"; }} tools={tools} subject="english" title="English Learning SRS" />;
  }
  if (route === "parent" || route === "parent/settings") {
    return (
      <ParentApp
        initialTab={route === "parent/settings" ? "settings" : "today"}
        close={closeDiagnostics}
        openDiagnostics={openDiagnostics}
        {...tools}
      />
    );
  }
  return <LearnerApp openDiagnostics={openParent} />;
}
