export type SourceType = "pdf" | "slides" | "notes" | "guide" | "announcement" | "email_paste" | "rubric" | "image";
export type MaterialRole = "notes" | "worksheets" | "past_papers" | "rubrics";
export type DecayState = "fresh" | "cooling" | "overdue";
export type DifficultyTier = "foundational" | "exam_standard" | "twist_proof";
export type ReviewStatus = "parsed" | "needs_review";

export const UNASSIGNED = "unassigned";
export type Removal = "unrelated" | "deleted";

export interface VisualRef {
  id: string;
  pageNumber: number | null;
  captionOrLabel: string;
  sourceHint: string;
}

export interface ParsedSchedule {
  date: string | null; // YYYY-MM-DD
  startTime: string | null; // HH:MM, 24-hour
  endTime: string | null;
  status: ReviewStatus;
}

/** What ingestion hands to the repository. */
export interface VaultDraft {
  title: string;
  text: string;
  classId: string | null;
  topic: string;
  sourceType: SourceType;
  materialRole: MaterialRole;
  visualRefs: VisualRef[];
  schedule: ParsedSchedule | null;
  scope: string;
  externalSourceId: string | null;
}

export interface VaultFile extends Omit<VaultDraft, "classId" | "topic"> {
  id: string;
  classId: string;
  topicSlug: string;
  contentHash: string;
  truncated: boolean;
  decayState: DecayState;
  difficultyTier: DifficultyTier;
  createdAt: string;
  updatedAt: string;
  confidenceScore?: number; // 0 to 1, from the last Cold Gate
  /** Passed drills in a row, used to space reviews. */
  drillStreak?: number;
  lastDrilledAt?: string;
  unassistedCheckRequired?: boolean;
  /** "unrelated" items are on the Removed list and can be restored. */
  removed?: Removal | null;
}

/** users/{uid}/vaultIndex/{fileId}: finds a file again after it has been moved. */
export interface IndexEntry {
  fileId: string;
  classId: string;
  topicSlug: string;
  contentHash: string;
  externalSourceId: string | null;
  manualClassId: string | null;
  createdAt: string;
  removed?: Removal | null;
  /** Restored by the person, so sync never removes it again. */
  keep?: boolean;
}

export interface SaveCounts {
  addedCount: number;
  updatedCount: number;
  skippedDuplicates: number;
}
