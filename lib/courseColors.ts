// Muted tones for classes, picked in rotation so each class gets a distinct dot.
export const COURSE_COLORS = ["#84A98C", "#C98B6B", "#7C93B8", "#C9B77C", "#A58AA8"];

export function pickCourseColor(existingCount: number): string {
  return COURSE_COLORS[existingCount % COURSE_COLORS.length];
}
