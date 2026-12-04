import * as prettier from "prettier";

const MAX_FORMAT_PASSES = 3;

export async function formatGenerated(filePath, source) {
  const options = {
    ...(await prettier.resolveConfig(filePath)),
    filepath: filePath,
  };
  let formatted = source;
  for (let pass = 0; pass < MAX_FORMAT_PASSES; pass += 1) {
    const next = await prettier.format(formatted, options);
    if (next === formatted) return formatted;
    formatted = next;
  }
  throw new Error(`prettier does not settle on ${filePath}`);
}
