import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { homeIconDestination, recoverSubjectEntry, subjectAtEntry } from "./homeIcon";
import "./styles.css";
import { unlockEnglishAudio } from "./infrastructure/speech/englishAudio";

const destination = homeIconDestination(window.location);
const misplaced = import.meta.env.PROD && subjectAtEntry(window.location.pathname);
if (misplaced) {
  const root = document.getElementById("root")!;
  root.textContent = "Открываем тренажёр…";
  void recoverSubjectEntry(misplaced).catch(() => {
    const retry = document.createElement("button");
    retry.textContent = "Попробовать ещё раз";
    retry.onclick = () => window.location.reload();
    root.replaceChildren("Не удалось загрузить тренажёр. Проверьте подключение к интернету. ", retry);
  });
} else if (destination) {
  window.location.replace(destination);
} else {
  window.addEventListener("click", unlockEnglishAudio, { capture: true });
  window.addEventListener("touchend", unlockEnglishAudio, { capture: true, passive: true });
  window.addEventListener("keydown", unlockEnglishAudio, { capture: true });

  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
