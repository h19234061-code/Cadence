import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";

export interface TaskContext {
  courseId: string;
  deadlineId: string | null;
  stageName: string;
  taskType: string;
  levelTarget: number | null;
  levelUnits: number;
  status: string;
}

/** Looks up the class, deadline, and level target of the mission a tutor session was opened from. */
export async function fetchTaskContext(
  uid: string,
  taskId: string
): Promise<TaskContext | null> {
  if (!db) return null;
  const snap = await getDoc(doc(db, "users", uid, "study_tasks", taskId));
  if (!snap.exists()) return null;
  const data = snap.data() as {
    course_id?: string;
    deadline_id?: string | null;
    stage_name?: string;
    task_type?: string;
    level_target?: number | null;
    level_units?: number;
    status?: string;
  };
  return {
    courseId: data.course_id ?? "general",
    deadlineId: data.deadline_id ?? null,
    stageName: data.stage_name ?? "",
    taskType: data.task_type ?? "",
    levelTarget: typeof data.level_target === "number" ? data.level_target : null,
    levelUnits: typeof data.level_units === "number" ? data.level_units : 0,
    status: data.status ?? "PENDING",
  };
}

/** Just the id and name of each class, for pickers and labels. */
export async function fetchCoursesLite(
  uid: string
): Promise<Array<{ id: string; name: string }>> {
  if (!db) return [];
  const snap = await getDocs(collection(db, "users", uid, "courses"));
  return snap.docs
    .map((d) => ({ id: d.id, name: String((d.data() as { name?: string }).name ?? "") }))
    .filter((c) => c.name)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export interface DeadlineLite {
  id: string;
  course_id: string;
  title: string;
  type: string;
  due_date: string;
  is_tbd: boolean;
}

/** A light list of deadlines (no tasks), for pickers and labels. */
export async function fetchDeadlinesLite(uid: string): Promise<DeadlineLite[]> {
  if (!db) return [];
  const snap = await getDocs(collection(db, "users", uid, "deadlines"));
  return snap.docs
    .map((d) => {
      const data = d.data() as {
        course_id?: string;
        title?: string;
        type?: string;
        due_date?: string;
        is_tbd?: boolean;
      };
      return {
        id: d.id,
        course_id: data.course_id ?? "",
        title: data.title ?? "Untitled",
        type: data.type ?? "",
        due_date: data.due_date ?? "",
        is_tbd: Boolean(data.is_tbd || !data.due_date),
      };
    })
    .sort((a, b) => (a.due_date || "9999").localeCompare(b.due_date || "9999"));
}
