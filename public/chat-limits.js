export const MAX_PROMPT_LENGTH = 200_000;
export const PROMPT_LIMIT_TEXT = "Use 200,000 characters or fewer.";
// JSON strings can use a six-byte escape for each character.
export const MAX_PROMPT_JSON_BYTES = MAX_PROMPT_LENGTH * 6;
