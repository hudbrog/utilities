import { createRoot } from "react-dom/client";
import { ChoiceApp } from "../src/features/choice/ChoiceApp";
import { createMultiplicationStore } from "../src/subjects/multiplicationStore";

const store = createMultiplicationStore();
createRoot(document.getElementById("root")!).render(<ChoiceApp store={store} />);
