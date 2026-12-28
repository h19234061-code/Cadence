/** How each kind of subject is studied. Picked from the class name, no AI. */
export type Kind = "math" | "science" | "biology" | "humanities" | "essay" | "language" | "computing" | "general";
type Timed = "lesson" | "recall" | "cards" | "practice" | "rate";

interface Guide {
  label: string;
  /** Minutes for each step, 40 in all. */
  steps: Array<[Timed, number]>;
  /** What to do, where it differs from the plain instruction. */
  how: Partial<Record<Timed, string>>;
  /** Added to the card-making request. */
  cards: string;
}

export const GUIDES: Record<Kind, Guide> = {
  math: {
    label: "Math: solve problems",
    steps: [["lesson", 6], ["practice", 20], ["cards", 8], ["recall", 4], ["rate", 2]],
    how: {
      lesson: "Take one worked example. Cover the solution, redo it on paper, then compare each line.",
      practice: "Solve on paper without looking. For each mistake, write why, then redo that problem.",
      cards: "Work each one on paper before you look.",
      recall: "Write the formulas and when to use each.",
    },
    cards: "This is mathematics. Prefer problems to solve, taken from worked examples in the notes, and 'which method, and why' questions. Answers show the steps.",
  },
  science: {
    label: "Physics and chemistry: understand, then solve",
    steps: [["lesson", 8], ["recall", 6], ["cards", 8], ["practice", 14], ["rate", 4]],
    how: {
      lesson: "For each rule, say why it works and find one example.",
      recall: "Write the rules, formulas, units and one example of each.",
      practice: "Solve or name without looking: givens, rule, working, unit.",
    },
    cards: "This is physics or chemistry. Mix why questions with applications from the notes: calculations with units, naming, formulas and reactions.",
  },
  biology: {
    label: "Biology: recall processes and diagrams",
    steps: [["lesson", 8], ["recall", 12], ["cards", 14], ["practice", 4], ["rate", 2]],
    how: {
      recall: "Draw the diagram or process from memory and label it.",
      practice: "Explain out loud how one step causes the next.",
    },
    cards: "This is biology. Ask about functions, the order of steps in a process, cause and effect, and differences between similar terms.",
  },
  humanities: {
    label: "History and social studies: causes and links",
    steps: [["lesson", 10], ["recall", 14], ["cards", 8], ["practice", 6], ["rate", 2]],
    how: {
      recall: "From memory: a timeline or map, with why each thing happened and what followed.",
      practice: "Outline an answer to one why question: a claim and three pieces of evidence.",
    },
    cards: "This is history or social studies. Mostly why, how, compare and consequence questions, with key dates, places and terms.",
  },
  essay: {
    label: "Literature and philosophy: plan answers",
    steps: [["lesson", 10], ["recall", 8], ["cards", 6], ["practice", 14], ["rate", 2]],
    how: {
      recall: "Write the main ideas, who holds them, and your best examples or short quotations.",
      practice: "Pick a likely question and write a plan and first paragraph, without notes.",
    },
    cards: "This is literature or philosophy. Ask for arguments, themes, objections and the evidence for each.",
  },
  language: {
    label: "Languages: produce it yourself",
    steps: [["cards", 14], ["lesson", 8], ["practice", 10], ["recall", 6], ["rate", 2]],
    how: {
      cards: "Say it, then type it, before you look.",
      practice: "Write five new sentences using today's words or grammar, then check them.",
      recall: "Write today's rules and words from memory.",
    },
    cards: "This is a language class. Ask the student to produce words and forms, complete sentences and apply grammar rules.",
  },
  computing: {
    label: "Computing: write code from memory",
    steps: [["lesson", 8], ["practice", 18], ["cards", 8], ["recall", 4], ["rate", 2]],
    how: {
      practice: "Write the code without looking, then run it and fix what breaks.",
      recall: "Write the syntax and steps you needed.",
    },
    cards: "This is computer science. Ask what code outputs, how to fix it, and to write short pieces of code.",
  },
  general: {
    label: "General: recall and practise",
    steps: [["lesson", 8], ["recall", 10], ["cards", 10], ["practice", 8], ["rate", 4]],
    how: {},
    cards: "",
  },
};

/** Subjects whose exam is solving or writing, not remembering. */
export const EXAM_DRILL: Partial<Record<Kind, string>> = {
  math: "Exam conditions: solve problems from every topic on paper, timed, no notes. Then mark them.",
  science: "Exam conditions: solve or name problems from every topic, timed, no notes. Then mark them.",
  computing: "Exam conditions: write code for every topic, timed, no notes. Then run it.",
  essay: "Exam conditions: answer one full question, timed, no notes. Then check what you missed.",
  humanities: "Exam conditions: answer one full question, timed, no notes. Then check what you missed.",
};

// First match wins, so "computer science" and "social science" come before "science".
const NAMES: Array<[Kind, RegExp]> = [
  ["general", /physical ed|éducation physique|\bP\.?E\b/i],
  ["computing", /comput|informati|program|coding|\bICT\b|معلوماتية/i],
  ["humanities", /histor|histoire|g[eé]ograph|civi[cq]|econom|[ée]conom|sociolog|social|تاريخ|جغرافيا|اقتصاد|اجتماع|مدنية/i],
  ["essay", /literat|litt[ée]rat|philosoph|فلسفة|أدب/i],
  ["math", /math|algebra|alg[èe]bre|geometry|g[ée]om[ée]trie|calculus|trigono|statisti|رياضيات/i],
  ["science", /chem|chimie|physi|كيمياء|فيزياء/i],
  ["biology", /bio|\bSVT\b|life scien|sciences? de la vie|science|علوم/i],
  ["language", /english|anglais|french|fran[cç]ais|arabi|arabe|spanish|german|language|langue|عربي|لغة/i],
];

export const kindFor = (courseName: string): Kind => NAMES.find(([, name]) => name.test(courseName))?.[0] ?? "general";
