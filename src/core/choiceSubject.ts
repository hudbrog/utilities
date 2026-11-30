export type ChoicePrompt = {
  instruction: string;
  text: string;
  context?: string;
  spokenSentence?: string;
  answer: string;
  options: string[];
};

export type ChoiceCard = {
  id: string;
  groups: string[];
  question(seed: string, activeGroups: readonly string[], reviews?: number): ChoicePrompt;
};

export type ChoiceSubject = {
  id: string;
  title: string;
  groups: { id: string; label: string }[];
  cards: ChoiceCard[];
  defaultGroups: string[];
};
