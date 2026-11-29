import { createRoot } from "react-dom/client";
import { ChoiceApp } from "../src/features/choice/ChoiceApp";
import { createRussianStore } from "../src/subjects/russianStore";

const store = createRussianStore();
createRoot(document.getElementById("root")!).render(<ChoiceApp store={store} />);
