import test from "node:test";
import assert from "node:assert/strict";
import {
  addDays,
  buildScheduleForDeadlines,
  computeStartDay,
  generateDeadlineTasks,
  getTaskLevelUnits,
  isEveningTask,
  MAX_LEVELS_PER_DAY,
  MAX_ROLLOVER_PER_DAY,
  MAX_TASKS_PER_DAY,
  rescheduleDeadline,
  rolloverMissedTasks,
  type DeadlineInput,
  type StudyTask,
} from "../scheduler.ts";

function makeDeterministicIds() {
  let i = 0;
  return () => `t_${++i}`;
}

test("Smart Start Windows match Section 3.1 for all deadline types", () => {
  const today = "2026-12-14";

  assert.equal(computeStartDay("QUIZ", "2026-12-24", today), "2026-12-20");
  assert.equal(computeStartDay("EXAM", "2026-12-24", today), "2026-12-17");
  assert.equal(computeStartDay("FINAL", "2026-12-30", today), "2026-12-18");
  assert.equal(computeStartDay("PROJECT", "2026-12-28", today), today);
  assert.equal(computeStartDay("ASSIGNMENT", "2026-12-24", today), "2026-12-22");

  // Compressed window clamps to today
  assert.equal(computeStartDay("QUIZ", "2026-12-16", today), today);
  assert.equal(computeStartDay("EXAM", "2026-12-17", today), today);
});

test("EXAM 7-day window generates strict chronological progression + drills + night-before review + 14d/30d recall", () => {
  const today = "2026-12-14";
  const deadline: DeadlineInput = {
    id: "dl_exam",
    course_id: "c_math",
    title: "Calculus Midterm",
    type: "EXAM",
    due_date: "2026-12-21",
    recommended_gem: "Math Boss Tutor",
  };

  const { tasks, warnings } = generateDeadlineTasks(deadline, {
    today,
    idFactory: makeDeterministicIds(),
    weaknessLogs: [
      {
        course_id: "c_math",
        deadline_id: "dl_exam",
        concept: "Chain Rule Sign Trap",
        resolved: false,
      },
    ],
  });

  assert.equal(warnings.length, 0);

  const preExam = tasks.filter((t) => !t.is_finals_recall);
  assert.equal(preExam.length, 7);

  assert.equal(preExam[0].scheduled_date, "2026-12-14");
  assert.match(preExam[0].stage_name, /Concept Overview \+ Levels 1 & 2/);
  assert.equal(preExam[0].level_target, 2);
  assert.equal(getTaskLevelUnits(preExam[0]), 2);

  assert.equal(preExam[1].scheduled_date, "2026-12-15");
  assert.equal(preExam[1].stage_name, "Level 3");
  assert.equal(preExam[1].level_target, 3);

  assert.equal(preExam[2].scheduled_date, "2026-12-16");
  assert.equal(preExam[2].stage_name, "Level 4");
  assert.equal(preExam[2].level_target, 4);

  assert.equal(preExam[3].scheduled_date, "2026-12-17");
  assert.equal(preExam[3].stage_name, "Level 5");
  assert.equal(preExam[3].level_target, 5);

  assert.equal(preExam[4].scheduled_date, "2026-12-18");
  assert.match(preExam[4].stage_name, /Non-Repetitive Drills/);

  assert.equal(preExam[5].scheduled_date, "2026-12-19");
  assert.match(preExam[5].stage_name, /Non-Repetitive Drills/);

  assert.equal(preExam[6].scheduled_date, "2026-12-20");
  assert.equal(preExam[6].stage_name, "Final Practice Test & Weakness Review");

  const recalls = tasks.filter((t) => t.is_finals_recall);
  assert.equal(recalls.length, 2);
  assert.equal(recalls[0].scheduled_date, addDays("2026-12-21", 14));
  assert.equal(recalls[0].stage_name, "14-Day Boss Recall: Calculus Midterm");
  assert.equal(recalls[0].task_type, "FINALS_PREP");
  assert.match(recalls[0].cold_review_prompt ?? "", /Chain Rule Sign Trap/);

  assert.equal(recalls[1].scheduled_date, addDays("2026-12-21", 30));
  assert.equal(recalls[1].stage_name, "30-Day Boss Recall: Calculus Midterm");
  assert.equal(recalls[1].task_type, "FINALS_PREP");
});

test("FINAL 12-day window spans full 12 prep days before dueDate", () => {
  const today = "2026-12-01";
  const deadline: DeadlineInput = {
    id: "dl_final",
    course_id: "c_phys",
    title: "Physics Final",
    type: "FINAL",
    due_date: "2026-12-13",
    recommended_gem: "Science Mastery Tutor",
  };

  const { tasks } = generateDeadlineTasks(deadline, {
    today,
    idFactory: makeDeterministicIds(),
  });

  const preFinal = tasks.filter((t) => !t.is_finals_recall);
  assert.equal(preFinal.length, 12);
  assert.equal(preFinal[0].scheduled_date, "2026-12-01");
  assert.equal(preFinal[11].scheduled_date, "2026-12-12");
  assert.equal(preFinal[11].stage_name, "Final Practice Test & Weakness Review");
  assert.ok(preFinal.every((t) => t.task_type === "FINALS_PREP"));
});

test("PROJECT starts immediately on today and does not emit Finals Boss Recall tasks", () => {
  const today = "2026-12-14";
  const deadline: DeadlineInput = {
    id: "dl_proj",
    course_id: "c_cs",
    title: "Compiler Lab",
    type: "PROJECT",
    due_date: "2026-12-22",
  };

  const { tasks } = generateDeadlineTasks(deadline, {
    today,
    idFactory: makeDeterministicIds(),
  });

  assert.equal(tasks[0].scheduled_date, today);
  assert.ok(tasks.every((t) => t.task_type === "PROJECT"));
  assert.ok(tasks.every((t) => !t.is_finals_recall));
  assert.ok(tasks.every((t) => t.scheduled_date <= "2026-12-21"));
});

test("Strict 2-level daily cap prevents two Day-1 assessments from stacking > 2 mastery levels on the same day", () => {
  const today = "2026-12-14";
  const deadlines: DeadlineInput[] = [
    {
      id: "dl_1",
      course_id: "c_bio",
      title: "Bio Exam",
      type: "EXAM",
      due_date: "2026-12-21",
      recommended_gem: "Science Mastery Tutor",
    },
    {
      id: "dl_2",
      course_id: "c_econ",
      title: "Econ Exam",
      type: "EXAM",
      due_date: "2026-12-21",
      recommended_gem: "Econ & Business Strategist",
    },
  ];

  const { tasks } = buildScheduleForDeadlines(deadlines, {
    today,
    idFactory: makeDeterministicIds(),
  });

  const levelsByDate = new Map<string, number>();
  for (const t of tasks) {
    if (!isEveningTask(t)) continue;
    levelsByDate.set(t.scheduled_date, (levelsByDate.get(t.scheduled_date) ?? 0) + getTaskLevelUnits(t));
  }

  for (const [date, units] of levelsByDate.entries()) {
    assert.ok(
      units <= MAX_LEVELS_PER_DAY,
      `Expected <= ${MAX_LEVELS_PER_DAY} level units on ${date}, got ${units}`
    );
  }
});

test("Compressed 2-day quiz respects strict 2-level daily cap and emits Tight Schedule Warning", () => {
  const today = "2026-12-14";
  const deadline: DeadlineInput = {
    id: "dl_tight_quiz",
    course_id: "c_chem",
    title: "Stoichiometry Quiz",
    type: "QUIZ",
    due_date: "2026-12-16",
  };

  const { tasks, warnings } = generateDeadlineTasks(deadline, {
    today,
    idFactory: makeDeterministicIds(),
  });

  const preQuiz = tasks.filter((t) => !t.is_finals_recall);
  assert.equal(preQuiz.length, 2);
  assert.ok(preQuiz.every((t) => getTaskLevelUnits(t) <= MAX_LEVELS_PER_DAY));
  assert.ok(warnings.some((w) => w.code === "TIGHT_SCHEDULE_WARNING"));
});

test("Strict 3-study-task evening cap shifts lower-priority overflow forward while Cold Review stays exempt", () => {
  const today = "2026-12-14";
  const deadlines: DeadlineInput[] = [
    {
      id: "dl_final",
      course_id: "c_1",
      title: "Linear Algebra Final",
      type: "FINAL",
      due_date: "2026-12-26",
    },
    {
      id: "dl_exam",
      course_id: "c_2",
      title: "History Midterm",
      type: "EXAM",
      due_date: "2026-12-21",
    },
    {
      id: "dl_proj",
      course_id: "c_3",
      title: "Robotics Build",
      type: "PROJECT",
      due_date: "2026-12-20",
    },
    {
      id: "dl_hw1",
      course_id: "c_4",
      title: "English Essay Draft",
      type: "ASSIGNMENT",
      due_date: "2026-12-16",
    },
    {
      id: "dl_hw2",
      course_id: "c_5",
      title: "Physics Problem Set",
      type: "ASSIGNMENT",
      due_date: "2026-12-16",
    },
  ];

  const coldReview: StudyTask = {
    id: "cold_1",
    deadline_id: null,
    course_id: "c_1",
    scheduled_date: today,
    stage_name: "Morning Cold Review",
    task_type: "COLD_REVIEW",
    duration_mins: 15,
    priority: 1,
    status: "PENDING",
    evening_focus: null,
    cold_review_prompt: "Recall eigenvalues definition",
    recommended_gem: "Math Boss Tutor",
    level_target: null,
    level_units: 0,
    is_manual_override: false,
    rolled_over_from: null,
    due_date: null,
  };

  const { tasks } = buildScheduleForDeadlines(deadlines, {
    today,
    existingTasks: [coldReview],
    idFactory: makeDeterministicIds(),
  });

  const eveningCountByDate = new Map<string, number>();
  for (const t of tasks) {
    if (!isEveningTask(t)) continue;
    eveningCountByDate.set(t.scheduled_date, (eveningCountByDate.get(t.scheduled_date) ?? 0) + 1);
  }

  for (const [date, count] of eveningCountByDate.entries()) {
    assert.ok(
      count <= MAX_TASKS_PER_DAY,
      `Expected <= ${MAX_TASKS_PER_DAY} evening tasks on ${date}, got ${count}`
    );
  }

  // Cold review remains on today without consuming evening cap
  const todayCold = tasks.filter((t) => t.scheduled_date === today && t.task_type === "COLD_REVIEW");
  assert.equal(todayCold.length, 1);
});

test("2-task daily rollover cap spreads 5 missed tasks across today, today+1, and today+2", () => {
  const today = "2026-12-14";
  const missedTasks: StudyTask[] = [1, 2, 3, 4, 5].map((idx) => ({
    id: `old_${idx}`,
    deadline_id: null,
    course_id: "c_hw",
    scheduled_date: idx <= 3 ? "2026-12-12" : "2026-12-13",
    stage_name: `Missed HW ${idx}`,
    task_type: "HW",
    duration_mins: 30,
    priority: 4,
    status: "PENDING",
    evening_focus: null,
    cold_review_prompt: null,
    recommended_gem: "Project & Assignment Architect",
    level_target: null,
    level_units: 0,
    is_manual_override: false,
    rolled_over_from: null,
    due_date: "2026-12-20",
  }));

  // Also put 2 existing new tasks on today so today only has 1 open evening slot
  const existingToday: StudyTask[] = [1, 2].map((idx) => ({
    id: `new_${idx}`,
    deadline_id: null,
    course_id: "c_today",
    scheduled_date: today,
    stage_name: `Today Mission ${idx}`,
    task_type: "PROJECT",
    duration_mins: 45,
    priority: 2,
    status: "PENDING",
    evening_focus: null,
    cold_review_prompt: null,
    recommended_gem: "Project & Assignment Architect",
    level_target: null,
    level_units: 0,
    is_manual_override: false,
    rolled_over_from: null,
    due_date: "2026-12-18",
  }));

  const result = rolloverMissedTasks([...missedTasks, ...existingToday], {
    today,
    idFactory: makeDeterministicIds(),
  });

  assert.equal(result.rolledOverCount, 5);
  assert.equal(result.placedCount, 5);

  const historical = result.tasks.filter((t) => t.status === "ROLLED_OVER");
  assert.equal(historical.length, 5);

  const activeByDate = new Map<string, StudyTask[]>();
  for (const t of result.tasks) {
    if (!isEveningTask(t)) continue;
    const arr = activeByDate.get(t.scheduled_date) ?? [];
    arr.push(t);
    activeByDate.set(t.scheduled_date, arr);
  }

  // Today already had 2 tasks -> max 1 rolled-over fits on today (total 3)
  const todayActive = activeByDate.get("2026-12-14") ?? [];
  assert.equal(todayActive.length, 3);
  assert.equal(todayActive.filter((t) => t.rolled_over_from !== null).length, 1);

  // Tomorrow gets at most MAX_ROLLOVER_PER_DAY = 2
  const day2Active = activeByDate.get("2026-12-15") ?? [];
  assert.equal(day2Active.filter((t) => t.rolled_over_from !== null).length, MAX_ROLLOVER_PER_DAY);

  // Day after gets the remaining 2
  const day3Active = activeByDate.get("2026-12-16") ?? [];
  assert.equal(day3Active.filter((t) => t.rolled_over_from !== null).length, MAX_ROLLOVER_PER_DAY);
});

test("14-day and 30-day Boss Recall tasks shift +1 day when target day already has 3 tasks", () => {
  const today = "2026-12-01";
  const quiz: DeadlineInput = {
    id: "dl_q",
    course_id: "c_econ",
    title: "Micro Quiz 1",
    type: "QUIZ",
    due_date: "2026-12-05",
    recommended_gem: "Econ & Business Strategist",
  };

  // Pre-fill 2026-12-19 (due + 14d) with 3 manual/completed tasks
  const busyDay = addDays("2026-12-05", 14);
  const blockers: StudyTask[] = [1, 2, 3].map((idx) => ({
    id: `blk_${idx}`,
    deadline_id: null,
    course_id: "c_other",
    scheduled_date: busyDay,
    stage_name: `Busy Task ${idx}`,
    task_type: "PROJECT",
    duration_mins: 45,
    priority: 1,
    status: "PENDING",
    evening_focus: null,
    cold_review_prompt: null,
    recommended_gem: "Concept Explorer",
    level_target: null,
    level_units: 0,
    is_manual_override: true,
    rolled_over_from: null,
    due_date: busyDay,
  }));

  const { tasks } = buildScheduleForDeadlines([quiz], {
    today,
    existingTasks: blockers,
    idFactory: makeDeterministicIds(),
  });

  const recall14 = tasks.find((t) => t.stage_name.startsWith("14-Day Boss Recall:"));
  assert.ok(recall14);
  assert.equal(recall14.scheduled_date, addDays(busyDay, 1));
});

test("Dynamic date postponement preserves COMPLETED & manual tasks and rebuilds remaining stages + recall dates", () => {
  const today = "2026-12-14";
  const initialDeadline: DeadlineInput = {
    id: "dl_chem_exam",
    course_id: "c_chem",
    title: "Organic Chem Midterm",
    type: "EXAM",
    due_date: "2026-12-21",
    recommended_gem: "Science Mastery Tutor",
  };

  const initial = buildScheduleForDeadlines([initialDeadline], {
    today,
    idFactory: makeDeterministicIds(),
  });

  // Mark Day 1 (Levels 1 & 2) COMPLETED and lock Day 2 (Level 3) manually
  const simulatedTasks = initial.tasks.map((t) => {
    if (t.stage_name.includes("Levels 1 & 2")) {
      return { ...t, status: "COMPLETED" as const };
    }
    if (t.stage_name === "Level 3") {
      return { ...t, is_manual_override: true };
    }
    return t;
  });

  const postponedDeadline: DeadlineInput = {
    ...initialDeadline,
    due_date: "2026-12-26",
  };

  const rebuilt = rescheduleDeadline(initialDeadline, postponedDeadline, simulatedTasks, {
    today,
    deadlines: [postponedDeadline],
    idFactory: makeDeterministicIds(),
  });

  // Completed & manual tasks are preserved without duplication
  const level12Tasks = rebuilt.tasks.filter((t) => t.stage_name.includes("Levels 1 & 2"));
  assert.equal(level12Tasks.length, 1);
  assert.equal(level12Tasks[0].status, "COMPLETED");

  const level3Tasks = rebuilt.tasks.filter((t) => t.stage_name === "Level 3");
  assert.equal(level3Tasks.length, 1);
  assert.equal(level3Tasks[0].is_manual_override, true);

  // Night-before review moved to new dueDate - 1 (2026-12-25)
  const finalReview = rebuilt.tasks.find(
    (t) => t.stage_name === "Final Practice Test & Weakness Review"
  );
  assert.ok(finalReview);
  assert.equal(finalReview.scheduled_date, "2026-12-25");

  // 14-day and 30-day Boss Recall moved to 2026-12-26 + 14 and + 30
  const recall14 = rebuilt.tasks.find((t) => t.stage_name.startsWith("14-Day Boss Recall:"));
  const recall30 = rebuilt.tasks.find((t) => t.stage_name.startsWith("30-Day Boss Recall:"));
  assert.equal(recall14?.scheduled_date, addDays("2026-12-26", 14));
  assert.equal(recall30?.scheduled_date, addDays("2026-12-26", 30));
});
