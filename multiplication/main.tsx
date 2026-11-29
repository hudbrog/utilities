import { createRoot } from "react-dom/client";
import { ChoiceApp } from "../src/features/choice/ChoiceApp";
import { PracticeStore } from "../src/features/choice/practice";
import { multiplication } from "../src/subjects/multiplication";

const store = new PracticeStore(multiplication);
createRoot(document.getElementById("root")!).render(<ChoiceApp store={store} />);
