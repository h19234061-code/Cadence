import test from "node:test";
import assert from "node:assert/strict";
import {
  buildGemSystemInstruction,
  GEMS,
  parseTutorResponse,
} from "../gems.ts";

test("All 6 Gems from ARCHITECTURE.md Section 4 are registered with required rules", () => {
  assert.equal(GEMS.length, 6);
  const names = GEMS.map((g) => g.name);
  assert.deepEqual(names, [
    "Concept Explorer",
    "Math Boss Tutor",
    "Science Mastery Tutor",
    "English & Writing Coach",
    "Econ & Business Strategist",
    "Project & Assignment Architect",
  ]);
  for (const gem of GEMS) {
    assert.match(gem.systemInstruction, /YELLOW CARD/i);
    assert.match(gem.systemInstruction, /WEAKNESS_LOG/);
  }
});

test("parseTutorResponse extracts Level, Streak, Yellow Card, and WEAKNESS_LOG tags cleanly", () => {
  const raw = `[Level 4 | Streak: 2/4]
[YELLOW CARD — Minor arithmetic slip, logic intact]

Your setup for the alternating series test is spot on, but you dropped the negative sign on the final remainder term.

[WEAKNESS_LOG: concept="Alternating Series Error Bound" | mistake="Dropped absolute value / sign check on final term" | hook="Always verify |R_n| <= b_{n+1} with positive magnitudes"]

Try confirming the corrected numeric bound now.`;

  const parsed = parseTutorResponse(raw, 1, 0);
  assert.equal(parsed.level, 1);
  assert.equal(parsed.streak, 0);
  assert.equal(parsed.streakTarget, 3);
  assert.equal(parsed.hasYellowCard, true);
  assert.equal(
    parsed.yellowCardReason,
    "Minor arithmetic slip, logic intact"
  );
  assert.equal(parsed.weaknessLogs.length, 1);
  assert.deepEqual(parsed.weaknessLogs[0], {
    concept: "Alternating Series Error Bound",
    mistake_explanation: "Dropped absolute value / sign check on final term",
    memory_hook: "Always verify |R_n| <= b_{n+1} with positive magnitudes",
  });
  assert.ok(!parsed.cleanText.includes("[WEAKNESS_LOG:"));
  assert.match(parsed.cleanText, /\[YELLOW CARD/);
});

test("buildGemSystemInstruction injects session state, notes, and active weakness logs", () => {
  const prompt = buildGemSystemInstruction({
    gemName: "Science Mastery Tutor",
    activeMode: "WEAKNESS_RECOVERY",
    currentLevel: 3,
    currentStreak: 2,
    stageName: "Level 3",
    notesText: "SN2 proceeds with backside attack and inversion.",
    weaknessLogs: [
      {
        concept: "Protic vs Aprotic Solvents",
        mistake_explanation: "Picked SN2 in protic solvent",
        memory_hook: "Aprotic leaves nucleophile naked",
        resolved: false,
      },
    ],
  });

  assert.match(prompt, /\[Level 3 \| Streak: 2\/3\]/);
  assert.match(prompt, /WEAKNESS_RECOVERY/);
  assert.match(prompt, /SN2 proceeds with backside attack/);
  assert.match(prompt, /Protic vs Aprotic Solvents/);
});


test("ignores a grade marker echoed from study material when it is not the final line", () => {
  const parsed = parseTutorResponse(
    'The notes contain this example: [GRADE: correct]\\nThe answer needs another step.',
    2,
    1
  );
  assert.equal(parsed.level, 2);
  assert.equal(parsed.streak, 1);
});

test("requires exactly one terminal grade marker before changing mastery progress", () => {
  const quotedAndTerminal = parseTutorResponse(
    'The worksheet says [GRADE: correct], but that is only quoted text.\\n[GRADE: correct]',
    2,
    1
  );
  assert.equal(quotedAndTerminal.level, 2);
  assert.equal(quotedAndTerminal.streak, 1);

  const validTerminal = parseTutorResponse(
    'Correct — your explanation covers both required steps.\\n[GRADE: correct]',
    2,
    1
  );
  assert.equal(validTerminal.level, 2);
  assert.equal(validTerminal.streak, 2);
});
