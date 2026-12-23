import rawStrings from "../../public/liecard/strings.json";

export const STRINGS = rawStrings;

/** Replace `{key}` placeholders in a localized template string */
export function formatString(
  template: string,
  vars?: Record<string, string | number | null | undefined>
): string {
  if (!vars) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) => {
    const val = vars[key];
    return val === undefined || val === null ? match : String(val);
  });
}
