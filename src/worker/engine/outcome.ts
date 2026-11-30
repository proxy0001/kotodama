import { Rating, type Grade } from "ts-fsrs";
import type { Confidence, Outcome } from "../../shared/types";

/** 沈伯洋分類矩陣（docs/02 §3）。猜對 = 不會。 */
export function classify(correct: boolean, confidence: Confidence): Outcome {
  if (confidence === "unknown") return "unknown";
  if (correct) {
    if (confidence === "sure") return "known";
    if (confidence === "inferred") return "inferred";
    return "guessed";
  }
  return confidence === "sure" ? "confident_wrong" : "wrong";
}

export function ratingFor(outcome: Outcome): Grade {
  switch (outcome) {
    case "known":
      return Rating.Good;
    case "inferred":
      return Rating.Hard;
    default:
      return Rating.Again;
  }
}

export const needsTeaching = (o: Outcome) => o !== "known" && o !== "inferred";

/** 越小越優先教 */
export const teachPriority = (o: Outcome) =>
  ({ confident_wrong: 0, wrong: 1, guessed: 2, unknown: 3, inferred: 9, known: 9 })[o];
