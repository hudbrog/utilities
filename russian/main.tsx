import { createRoot } from "react-dom/client";
import { ChoiceApp } from "../src/features/choice/ChoiceApp";
import { PracticeStore } from "../src/features/choice/practice";
import { russian } from "../src/subjects/russian";

const store = new PracticeStore(russian);
createRoot(document.getElementById("root")!).render(<ChoiceApp store={store} />);
