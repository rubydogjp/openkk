const CUSTOM_CATEGORY_PATTERN = /^カスタム値?[(（](.+)[)）]$/;

export function customCategoryLabel(id: string): string {
  return `カスタム値(${id})`;
}

export function isCustomCategoryLabel(text: string): boolean {
  return CUSTOM_CATEGORY_PATTERN.test(text);
}

export function categoryDisplayName(
  id: string,
  categories: ReadonlyArray<{ id: string; name: string }>,
): string {
  return (
    categories.find((category) => category.id === id)?.name ??
    customCategoryLabel(id)
  );
}

const SPACES = /\s+/g;

export function categoryNameKey(text: string): string {
  return text.normalize("NFKC").replace(SPACES, "");
}

export function findCategoryByName<Category extends { name: string }>(
  categories: ReadonlyArray<Category>,
  name: string,
): Category | null {
  const key = categoryNameKey(name);
  return (
    categories.find((category) => category.name === name) ??
    categories.find((category) => categoryNameKey(category.name) === key) ??
    null
  );
}

export function categoryTextValue(text: string): string {
  const value = text.trim();
  return CUSTOM_CATEGORY_PATTERN.exec(value)?.[1]?.trim() ?? value;
}

export function resolveCategoryId(
  explicitId: string | null,
  name: string,
  categories: ReadonlyArray<{ id: string; name: string }>,
  blankFallbackId: string,
): string {
  if (explicitId !== null) return explicitId;
  const value = categoryTextValue(name);
  if (value === "") return blankFallbackId;
  const byId = categories.find((category) => category.id === value)?.id;
  if (byId != null) return byId;
  if (isCustomCategoryLabel(name.trim())) return value;
  return findCategoryByName(categories, value)?.id ?? value;
}
