import type { FeedbackRequest, Question, Step } from "./generated/feedback-request.ts";
import type { Setting } from "./page-value.ts";
import type { Given } from "./request-kinds/kind.ts";
import { optionWithUnmetNeed } from "./request-kinds/options.ts";
import { kindOf } from "./request-kinds.ts";
import { type AnswerToRequest, eachAlone, newestAnswers } from "./response.ts";

export type Answers = readonly AnswerToRequest[];
export type AnsweredQuestion = Exclude<
  Extract<AnswerToRequest, { readonly question: string }>,
  { readonly isSkipped: true }
>;
export type Said = Omit<AnsweredQuestion, "question">;
export type Change = { readonly [Name in keyof Said]?: Said[Name] | undefined };
export type Settings = Readonly<Record<string, Setting>>;
type TextIn = (comment: string) => string;

const questionsIn = ({ questions }: Step): readonly Question[] => questions ?? [];
const tunesIn = ({ tunes }: Step): readonly string[] => tunes ?? [];
const alone = (answers: Answers): ReadonlyMap<string, AnswerToRequest> =>
  new Map(answers.flatMap(eachAlone));

function commentsOfSkipped(answers: Answers, question: string): Pick<AnsweredQuestion, "comments"> {
  const skipped = answers.find((one) => "question" in one && one.question === question);
  return skipped && "comments" in skipped && skipped.comments ? { comments: skipped.comments } : {};
}
export function saidTo(answers: Answers, question: string): Said {
  const { question: _, ...said }: AnsweredQuestion = answers
    .filter((one) => "question" in one)
    .find((one) => one.question === question && !("isSkipped" in one)) ?? {
    question,
    ...commentsOfSkipped(answers, question),
  };
  return said;
}
export function withSaid(answers: Answers, question: string, change: Change): AnswerToRequest[] {
  const { answer, text = "", comments = [] } = { ...saidTo(answers, question), ...change };
  const [first, ...rest] = comments;
  const said: Said = {
    ...(answer !== undefined && { answer }),
    ...(text.trim() !== "" && { text }),
    ...(first !== undefined && { comments: [first, ...rest] }),
  };
  const others = answers.filter((one) => !("question" in one && one.question === question));
  return Object.keys(said).length > 0 ? [...others, { question, ...said }] : others;
}
export const commentsIn = (answers: Answers): string[] =>
  answers.flatMap((one) => ("comments" in one ? (one.comments ?? []) : []));
export const withoutComments = (
  answers: Answers,
  isGone: (comment: string) => boolean,
): AnswerToRequest[] =>
  answers.flatMap((one): AnswerToRequest[] => {
    if (!("comments" in one && one.comments?.some(isGone))) {
      return [one];
    }
    const { comments, ...others } = one;
    const [first, ...rest] = comments.filter((comment) => !isGone(comment));
    if (first !== undefined) {
      return [{ ...others, comments: [first, ...rest] }];
    }
    return Object.keys(others).length > 1 ? [others] : [];
  });
export const withTuned = (
  answers: Answers,
  value: string,
  [from, to]: readonly [Setting, Setting],
): AnswerToRequest[] => newestAnswers([...answers, { tuned: [{ value, from, to }] }]);

function givenTo(answers: Answers, { id }: Question, textIn: TextIn): Given {
  const { comments, ...said } = saidTo(answers, id);
  return {
    question: id,
    ...said,
    ...(comments && { comments: comments.map((one) => ({ text: textIn(one) })) }),
  };
}
const isTuned = (answers: Answers, value: string): boolean =>
  answers.some((one) => "tuned" in one && one.tuned.some((tuned) => tuned.value === value));
const isAnswered = (answers: Answers, question: Question, textIn: TextIn): boolean =>
  kindOf(question).whyNotAnswered(question, givenTo(answers, question, textIn)) === undefined;

export interface Progress {
  readonly answered: number;
  readonly all: number;
}
export function progressIn(step: Step, answers: Answers, textIn: TextIn): Progress {
  const [questions, tunes] = [questionsIn(step), tunesIn(step)];
  return {
    answered:
      questions.filter((question) => isAnswered(answers, question, textIn)).length +
      tunes.filter((value) => isTuned(answers, value)).length,
    all: questions.length + tunes.length,
  };
}

export type Missing =
  | { readonly is: "text" | "mark"; readonly question: string; readonly option: string }
  | { readonly is: "answer"; readonly question: string }
  | { readonly is: "options"; readonly question: string; readonly minItems: number }
  | { readonly is: "fewer-options"; readonly question: string; readonly maxItems: number }
  | { readonly is: "everything" };

function halfAnswered(question: Question, given: Given): Missing | undefined {
  if (!("options" in question)) {
    const isBegun = given.answer !== undefined || given.text !== undefined;
    return isBegun ? { is: "answer", question: question.id } : undefined;
  }
  if (given.answer === undefined) {
    return undefined;
  }
  const chosen = [given.answer].flat().map(String);
  const option = optionWithUnmetNeed(question.options, chosen, given);
  if (option?.needs) {
    return { is: option.needs, question: question.id, option: option.label };
  }
  const { minItems = 1, maxItems = chosen.length } =
    question.kind === "multi-select" ? question : {};
  if (chosen.length > maxItems) {
    return { is: "fewer-options", question: question.id, maxItems };
  }
  return { is: "options", question: question.id, minItems };
}
const isSkippedWhole = (step: Step, answers: Answers): boolean => {
  const skippedOnes = answers.filter((one) => "isSkipped" in one);
  return (
    questionsIn(step).every(({ id }) =>
      skippedOnes.some((one) => "question" in one && one.question === id),
    ) &&
    tunesIn(step).every((value) => skippedOnes.some((one) => "value" in one && one.value === value))
  );
};
export function missingIn(step: Step, answers: Answers, textIn: TextIn): Missing | undefined {
  for (const question of questionsIn(step)) {
    const half = isAnswered(answers, question, textIn)
      ? undefined
      : halfAnswered(question, givenTo(answers, question, textIn));
    if (half) {
      return half;
    }
  }
  const { answered, all } = progressIn(step, answers, textIn);
  const isOpen = all > 0 && answered === 0 && !isSkippedWhole(step, answers);
  return isOpen ? { is: "everything" } : undefined;
}

export interface Gap {
  readonly step: number;
  readonly missing: Missing;
}
export function firstGap(
  steps: readonly Step[],
  answers: Answers,
  textIn: TextIn,
): Gap | undefined {
  for (const [step, one] of steps.entries()) {
    const missing = missingIn(one, answers, textIn);
    if (missing && missing.is !== "everything") {
      return { step, missing };
    }
  }
  return undefined;
}

const skippedQuestion = (answers: Answers, { id }: Question): AnswerToRequest => {
  const { comments } = saidTo(answers, id);
  return { question: id, isSkipped: true, ...(comments && { comments }) };
};
const skipping = (
  answers: Answers,
  questions: readonly Question[],
  tunes: readonly string[],
): AnswerToRequest[] =>
  newestAnswers([
    ...answers,
    ...questions.map((question) => skippedQuestion(answers, question)),
    ...tunes.map((value): AnswerToRequest => ({ value, isSkipped: true })),
  ]);
export const skipped = (step: Step, answers: Answers): AnswerToRequest[] =>
  skipping(answers, questionsIn(step), tunesIn(step));
export const withRestSkipped = (step: Step, answers: Answers, textIn: TextIn): AnswerToRequest[] =>
  skipping(
    answers,
    questionsIn(step).filter((question) => !isAnswered(answers, question, textIn)),
    tunesIn(step).filter((value) => !isTuned(answers, value)),
  );

const placesIn = (step: Step): string[] => [
  ...questionsIn(step).map(({ id }) => `question ${id}`),
  ...tunesIn(step).map((value) => `value ${value}`),
];
const isOnlyComments = (one: AnswerToRequest): boolean =>
  "question" in one && !("isSkipped" in one) && one.answer === undefined && one.text === undefined;
export function stepToGoOn({ steps }: FeedbackRequest, answers: Answers, textIn: TextIn): number {
  const known = alone(answers);
  if (known.size === 0) {
    return 0;
  }
  const isBegun = (place: string): boolean => {
    const one = known.get(place);
    return one !== undefined && !isOnlyComments(one);
  };
  const last = steps.findLastIndex((step) => placesIn(step).some(isBegun));
  const isOpen = (question: Question, isPassed: boolean): boolean => {
    const one = known.get(`question ${question.id}`);
    if (one === undefined || "isSkipped" in one) {
      return one === undefined;
    }
    const waits = isOnlyComments(one) && question.kind !== "mark" && !isPassed;
    return waits || !isAnswered(answers, question, textIn);
  };
  const next = steps.findIndex(
    (step, index) =>
      questionsIn(step).some((question) => isOpen(question, index < last)) ||
      tunesIn(step).some((value) => !known.has(`value ${value}`)),
  );
  return next < 0 ? steps.length : next;
}

const takenBack = (one: AnswerToRequest): AnswerToRequest[] => {
  if ("isSkipped" in one) {
    return [];
  }
  return "tuned" in one
    ? one.tuned.map(({ value }) => ({ value, isSkipped: true }))
    : [{ question: one.question, isSkipped: true }];
};
export function onlyNew(sent: Answers, now: Answers): AnswerToRequest[] {
  const [before, after] = [alone(sent), alone(now)];
  const changed = [...after].filter(
    ([place, answer]) => JSON.stringify(before.get(place)) !== JSON.stringify(answer),
  );
  const gone = [...before].filter(([place]) => !after.has(place));
  return newestAnswers([
    ...changed.map(([, answer]) => answer),
    ...gone.flatMap(([, answer]) => takenBack(answer)),
  ]);
}

export function questionForComment(
  step: Step,
  isOnPage: boolean,
  answers: Answers = [],
): string | undefined {
  const questions = questionsIn(step);
  const [only, ...others] = questions;
  if (only && others.length === 0) {
    return only.id;
  }
  if (!isOnPage) {
    return undefined;
  }
  const lacksMark = ({ id }: Question): boolean => saidTo(answers, id).comments === undefined;
  const wanting = questions.filter(lacksMark).find((question) => {
    const chosen = [saidTo(answers, question.id).answer ?? []].flat();
    return (
      "options" in question &&
      question.options.some(({ id, needs }) => needs === "mark" && chosen.includes(id))
    );
  });
  const forMarks = questions.filter(({ kind }) => kind === "mark");
  const [forMark, ...more] = forMarks;
  return (wanting ?? forMarks.find(lacksMark) ?? (more.length === 0 ? forMark : undefined))?.id;
}

export const questionsByComment = (answers: Answers): (readonly [string, string])[] =>
  answers.flatMap((one) =>
    "comments" in one ? (one.comments ?? []).map((id) => [id, one.question] as const) : [],
  );
export function withComment(answers: Answers, question: string, id: string): AnswerToRequest[] {
  const comments: readonly string[] = saidTo(answers, question).comments ?? [];
  const [first = id, ...rest] = comments.includes(id) ? comments : [...comments, id];
  return withSaid(answers, question, { comments: [first, ...rest] });
}
export const withComments = (
  step: Step,
  answers: Answers,
  fresh: readonly { readonly id: string; readonly isOnPage: boolean }[],
): Answers =>
  fresh.reduce<Answers>((now, { id, isOnPage }) => {
    const question = questionForComment(step, isOnPage, now);
    if (question === undefined) {
      return now;
    }
    return withComment(now, question, id);
  }, answers);

function chosenIn(step: Step, answers: Answers): (Settings | undefined)[] {
  return questionsIn(step).flatMap((question) => {
    const chosen = [saidTo(answers, question.id).answer ?? []].flat();
    return "options" in question
      ? question.options.filter(({ id }) => chosen.includes(id)).map(({ sets }) => sets)
      : [];
  });
}
export function settingsOnPage(
  { values = {}, steps }: FeedbackRequest,
  answers: Answers,
  at: number,
): Settings {
  const start = Object.entries(values).map(([id, value]) => [id, value.start]);
  const chosen = steps.flatMap((step, index) => [
    index <= at ? step.sets : undefined,
    ...chosenIn(step, answers),
  ]);
  const tuned = answers.flatMap((one) =>
    "tuned" in one ? one.tuned.map(({ value, to }) => [value, to]) : [],
  );
  return Object.assign(Object.fromEntries(start), ...chosen, Object.fromEntries(tuned));
}
