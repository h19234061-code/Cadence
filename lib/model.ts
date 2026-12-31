/** The one place the Gemini model is chosen. */
export const GEMINI_MODEL = "gemini-3.8-flash";
/** Used for one retry when the main model is overloaded or failing. */
export const GEMINI_FALLBACK_MODEL = "gemini-3.5-flash-lite";

/**
 * The only image types Google documents for these models. The browser converts GIF and BMP
 * to JPEG first. Check this list whenever either model above changes.
 */
export const AI_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/heic", "image/heif"];
export const UNREADABLE_IMAGE = "this image format can't be read. Save it as JPEG or PNG.";
