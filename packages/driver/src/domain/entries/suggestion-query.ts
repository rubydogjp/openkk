import { categoryNameKey } from "./category-resolution.js";

export function suggestionMatchesQuery(
  suggestion: string,
  query: string,
): boolean {
  const key = categoryNameKey(query).toLowerCase();
  return key === "" || categoryNameKey(suggestion).toLowerCase().includes(key);
}
