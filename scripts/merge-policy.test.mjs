import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  applyLabels,
  autoMerges,
  BOB_AFTER_REVERT,
  classify,
  cleanMergeAncestors,
  digestWindow,
  dryRun,
  loadPr,
  logSafe,
  parseResultLine,
  parseTouches,
  resultLine,
  reviewPlan,
  runDigest,
  strayLabelHint,
} from "./merge-policy.mjs";

const HEAD = "a".repeat(40);
const OLD = "b".repeat(40);

const file = (path, additions = 1, deletions = 0, changeType = "MODIFIED") => ({
  path,
  additions,
  deletions,
  changeType,
});

const review = (kind, verdict, head = HEAD, authorAssociation = "OWNER") => ({
  body: `${kind} (Claude on Hammer), head ${head}, verdict ${verdict}\n\nBlocking: none`,
  authorAssociation,
});

const BOTH_APPROVE = [
  {
    body: `Review A (Gemini Neon on Hammer, rev-a-1), head ${HEAD}, verdict APPROVE`,
    authorAssociation: "OWNER",
  },
  {
    body: `Advisor (Claude Opus 5.6 on Hammer, adv-1), head ${HEAD}, verdict APPROVE`,
    authorAssociation: "OWNER",
  },
];

const CODE_ISSUE = {
  number: 42,
  title: "Battle reward screen",
  labels: ["kind:code"],
  touches: ["apps/bloodtower/src/web/**", "apps/bloodtower/src/engine/battle.ts"],
};

/** A PR with no diff text unless one is given: added lines are only read from `diff`. */
const pr = (over = {}) => ({
  number: 1,
  headSha: HEAD,
  labels: [],
  files: [],
  diff: "",
  comments: [],
  issue: null,
  ...over,
});

const codePr = (over = {}) =>
  pr({
    files: [file("apps/bloodtower/src/web/app/battle.tsx", 120, 30)],
    issue: CODE_ISSUE,
    comments: BOTH_APPROVE,
    ...over,
  });

const tier = (over) => classify(pr(over)).tier;

/** A unified diff that adds `lines` to `path`. */
const adds = (path, ...lines) =>
  [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    "@@ -1,1 +1,2 @@",
    ...lines.map((line) => `+${line}`),
  ].join("\n");

describe("merge-policy auto tier", () => {
  it("is auto for game-design cards only", () => {
    assert.equal(tier({ files: [file("design/game-design/cards/DEC-099.md")] }), "auto");
  });

  it("is auto for briefs, plans and the asset inventory", () => {
    assert.equal(
      tier({
        files: [
          file("apps/bloodtower/plans/briefs/C4/02-battle/plan.md"),
          file("apps/bloodtower/plans/catchup/design-freeze.md"),
          file("docs/assets/inventory.md"),
        ],
      }),
      "auto",
    );
  });

  it("is auto for accepted pack text", () => {
    assert.equal(tier({ files: [file("packs/test/pack.yaml")] }), "auto");
  });

  it("is bob for a process doc", () => {
    const result = classify(pr({ files: [file("docs/sdlc.md")] }));
    assert.equal(result.tier, "bob");
    assert.match(result.reasons.join("\n"), /docs\/sdlc\.md/);
  });

  it("is auto for tests only", () => {
    assert.equal(
      tier({
        files: [
          file("apps/bloodtower/src/e2e/tests/c3-day.spec.ts", 4, 37),
          file("apps/bloodtower/src/e2e/tests/support/device.ts", 82),
          file("apps/bloodtower/src/engine/battle.test.ts", 10, 2),
        ],
        diff: adds("apps/bloodtower/src/engine/battle.test.ts", 'it("pays gold", () => {});'),
      }),
      "auto",
    );
  });

  it("is bob for a tests-only PR that deletes a test file", () => {
    const result = classify(
      pr({ files: [file("apps/bloodtower/src/engine/battle.test.ts", 0, 40, "DELETED")] }),
    );
    assert.equal(result.tier, "bob");
    assert.match(result.reasons.join("\n"), /deletes a test/);
  });

  for (const marker of ["it.skip(", "test.skip(", "describe.skip(", "it.fails(", "test.only("]) {
    it(`is bob for a tests-only PR that adds ${marker}`, () => {
      const path = "apps/bloodtower/src/engine/battle.test.ts";
      assert.equal(
        tier({ files: [file(path)], diff: adds(path, `  ${marker}"pays gold", () => {});`) }),
        "bob",
      );
    });
  }

  it("is bob for a tests-only PR whose diff could not be read", () => {
    const result = classify(
      pr({ files: [file("apps/bloodtower/src/engine/battle.test.ts")], diff: null }),
    );
    assert.equal(result.tier, "bob");
    assert.match(result.reasons.join("\n"), /diff/);
  });

  it("is auto for draft art with an approving Low review on the head", () => {
    assert.equal(
      tier({
        files: [file("packs/test/assets/still.quest-keep.webp"), file("packs/test/pack.yaml")],
        diff: adds("packs/test/pack.yaml", "    status: draft"),
        comments: [review("Low review", "APPROVE")],
      }),
      "auto",
    );
  });

  it("is bob for draft art without an approving Low review on the head", () => {
    const art = [file("packs/test/assets/still.quest-keep.webp")];
    assert.equal(tier({ files: art }), "bob");
    assert.equal(tier({ files: art, comments: [review("Low review", "APPROVE", OLD)] }), "bob");
    assert.equal(tier({ files: art, comments: [review("Low review", "REQUEST_CHANGES")] }), "bob");
  });

  it("ignores a review line from someone outside the repo", () => {
    assert.equal(
      tier({
        files: [file("packs/test/assets/still.quest-keep.webp")],
        comments: [review("Low review", "APPROVE", HEAD, "NONE")],
      }),
      "bob",
    );
  });

  it("uses the latest review of each kind on the head", () => {
    const art = [file("packs/test/assets/still.quest-keep.webp")];
    const approveThenBlock = [
      review("Low review", "APPROVE"),
      review("Low review", "REQUEST_CHANGES"),
    ];
    assert.equal(tier({ files: art, comments: approveThenBlock }), "bob");
    assert.equal(tier({ files: art, comments: [...approveThenBlock].reverse() }), "auto");
  });

  it("is bob for final art", () => {
    const result = classify(
      pr({
        files: [file("packs/test/assets/still.quest-keep.webp"), file("packs/test/pack.yaml")],
        diff: adds("packs/test/pack.yaml", "    status: final"),
        comments: [review("Low review", "APPROVE")],
      }),
    );
    assert.equal(result.tier, "bob");
    assert.match(result.reasons.join("\n"), /final art/);
  });

  it("is bob when the inventory marks a row final", () => {
    assert.equal(
      tier({
        files: [file("docs/assets/inventory.md")],
        diff: adds("docs/assets/inventory.md", "| still.keep | still | C3-14 | final | none |"),
      }),
      "bob",
    );
  });
});

// Bob's ruling on issue #721 (2026-11-30): pack copy notes and app READMEs are auto, top level only.
describe("merge-policy waits for required reviews", () => {
  const TEST_PATH = "apps/bloodtower/src/engine/battle.test.ts";
  const testsPr = (labels, comments = [], over = {}) =>
    classify(
      pr({
        files: [file(TEST_PATH)],
        issue: { ...CODE_ISSUE, labels },
        comments,
        ...over,
      }),
    );

  it("holds an auto-path PR of a kind:code issue until Review A posts", () => {
    const none = testsPr(["kind:code"]);
    assert.equal(none.tier, "bob");
    assert.deepEqual(none.reasons, ["no Review A APPROVE on the head"]);
    assert.equal(testsPr(["kind:code"], [BOTH_APPROVE[0]]).tier, "auto");
    assert.equal(testsPr(["kind:code"], BOTH_APPROVE).tier, "auto");
  });

  for (const kind of ["kind:config", "kind:art"]) {
    it(`holds an auto-path PR of a ${kind} issue until a Low review posts`, () => {
      assert.equal(testsPr([kind]).tier, "bob");
      assert.equal(testsPr([kind], [review("Low review", "APPROVE", OLD)]).tier, "bob");
      assert.equal(testsPr([kind], [review("Low review", "APPROVE")]).tier, "auto");
    });
  }

  it("takes the highest gate across every linked issue", () => {
    const issues = [
      { ...CODE_ISSUE, labels: ["kind:test"] },
      { ...CODE_ISSUE, number: 43, labels: ["kind:config"] },
    ];
    assert.equal(testsPr(["kind:test"], [], { issues }).tier, "bob");
    assert.equal(
      testsPr(["kind:test"], [review("Low review", "APPROVE")], { issues }).tier,
      "auto",
    );
  });

  it("counts a kind label on the PR itself", () => {
    assert.equal(testsPr(["kind:test"], [], { labels: ["kind:config"] }).tier, "bob");
  });

  it("needs no review for a kind:test issue", () => {
    assert.equal(testsPr(["kind:test"]).tier, "auto");
  });

  it("is blocked by a REQUEST_CHANGES on the head even when no review is required", () => {
    const result = testsPr(["kind:test"], [review("Low review", "REQUEST_CHANGES")]);
    assert.equal(result.tier, "bob");
    assert.deepEqual(result.reasons, ["Low review requests changes on the head"]);
  });

  it("lets Review A and Advisor cover draft art under the code gate", () => {
    const art = { files: [file("packs/test/assets/a.webp")] };
    assert.equal(testsPr(["kind:code"], BOTH_APPROVE, art).tier, "auto");
  });
});

describe("merge-policy copy notes and app READMEs", () => {
  it("is auto for a copy note directly in a pack folder", () => {
    const result = classify(pr({ files: [file("packs/base/COPY-battle-and-quest.md")] }));
    assert.equal(result.tier, "auto");
    assert.match(result.reasons.join("\n"), /docs/);
  });

  it("is auto for an app's top-level README", () => {
    assert.equal(tier({ files: [file("apps/bloodtower/README.md")] }), "auto");
  });

  it("doesn't let a .md under a pack's assets past the art rule", () => {
    const path = "packs/test/assets/x.md";
    assert.equal(tier({ files: [file(path)] }), "bob");
    assert.equal(
      tier({ files: [file(path)], comments: [review("Low review", "APPROVE")] }),
      "auto",
    );
  });

  it("is bob for a .md deeper in a pack that is not art", () => {
    const result = classify(pr({ files: [file("packs/base/notes/COPY-x.md")] }));
    assert.equal(result.tier, "bob");
    assert.match(result.reasons.join("\n"), /not on the allowlist: packs\/base\/notes\/COPY-x\.md/);
  });

  // A README under src is still code: never auto, and trial only on the code rules.
  it("keeps a nested README under src on bob", () => {
    const result = classify(pr({ files: [file("apps/bloodtower/src/web/README.md")] }));
    assert.equal(result.tier, "bob");
    assert.match(result.reasons.join("\n"), /code with no linked issue/);
  });

  it("is bob for a README next to a code file, for the code file only", () => {
    const code = "apps/bloodtower/src/e2e/playwright.config.ts";
    const readme = file("apps/bloodtower/README.md");
    const result = classify(pr({ files: [readme, file(code)] }));
    assert.equal(result.tier, "bob");
    assert.doesNotMatch(result.reasons.join("\n"), /README|not on the allowlist/);
    assert.deepEqual(result, classify(pr({ files: [file(code)] })));
  });

  it("is bob when a copy note marks an asset final", () => {
    const path = "packs/base/COPY-x.md";
    const result = classify(
      pr({ files: [file(path)], diff: diffOf(path, { add: ["status: final"] }) }),
    );
    assert.equal(result.tier, "bob");
    assert.match(result.reasons.join("\n"), /final art/);
  });

  it("is bob for a copy note whose diff could not be read", () => {
    assert.equal(tier({ files: [file("packs/base/COPY-x.md")], diff: null }), "bob");
  });

  it("still sends a pack.yaml that marks final art to bob next to a copy note", () => {
    const yaml = "packs/base/pack.yaml";
    assert.equal(
      tier({
        files: [file("packs/base/COPY-x.md"), file(yaml)],
        diff: diffOf(yaml, { add: ["    status: final"] }),
      }),
      "bob",
    );
  });

  for (const path of ["packs/base/AGENTS.md", "apps/bloodtower/CLAUDE.md", "README.md"]) {
    it(`doesn't open ${path}`, () => {
      assert.equal(tier({ files: [file(path)] }), "bob");
    });
  }
});

describe("merge-policy trial tier", () => {
  it("is trial for small kind:code inside Touches with both reviews approving the head", () => {
    assert.deepEqual(classify(codePr()), {
      tier: "trial",
      label: "merge:trial",
      reasons: ["kind:code, 150 changed lines, inside Touches, Review A approved"],
    });
  });

  it("allows tests and docs next to the code", () => {
    assert.equal(
      classify(
        codePr({
          files: [
            file("apps/bloodtower/src/web/app/battle.tsx", 100),
            file("apps/bloodtower/src/web/app/battle.test.tsx", 50),
          ],
        }),
      ).tier,
      "trial",
    );
  });

  it("caps the size at 300 changed lines", () => {
    const at = codePr({ files: [file("apps/bloodtower/src/web/app/battle.tsx", 200, 100)] });
    const over = codePr({ files: [file("apps/bloodtower/src/web/app/battle.tsx", 200, 101)] });
    assert.equal(classify(at).tier, "trial");
    const result = classify(over);
    assert.equal(result.tier, "bob");
    assert.match(result.reasons.join("\n"), /301 changed lines/);
  });

  it("is bob for a file outside the issue's Touches", () => {
    const result = classify(codePr({ files: [file("apps/bloodtower/src/engine/session.ts")] }));
    assert.equal(result.tier, "bob");
    assert.match(
      result.reasons.join("\n"),
      /outside Touches: apps\/bloodtower\/src\/engine\/session\.ts/,
    );
  });

  it("is bob with no linked issue", () => {
    assert.equal(classify(codePr({ issue: null })).tier, "bob");
  });

  it("is bob when the issue is not kind:code", () => {
    assert.equal(
      classify(codePr({ issue: { ...CODE_ISSUE, labels: ["kind:config"] } })).tier,
      "bob",
    );
  });

  // Issue #768: a kind:code label added by hand on the PR doesn't count; only the issue's does.
  it("is bob when only the PR, not the issue, is labelled kind:code", () => {
    const result = classify(
      codePr({ labels: ["kind:code"], issue: { ...CODE_ISSUE, labels: ["kind:config"] } }),
    );
    assert.equal(result.tier, "bob");
    assert.match(result.reasons.join("\n"), /the issue is not kind:code/);
  });

  it("still reads needs-owner and plan:hitl from the PR's own labels", () => {
    assert.equal(classify(codePr({ labels: ["needs-owner"] })).tier, "bob");
    assert.equal(classify(codePr({ labels: ["plan:hitl"] })).tier, "bob");
  });

  it("is bob for a gate step", () => {
    assert.equal(
      classify(codePr({ issue: { ...CODE_ISSUE, title: "Gate G1: Bob signs off the battle" } }))
        .tier,
      "bob",
    );
  });

  it("uses Review A for routine code and Review A + Advisor for complex, critical, and --advisor work", () => {
    const one = codePr({ comments: [BOTH_APPROVE[0]] });
    assert.equal(classify(one).tier, "trial");
    assert.equal(classify({ ...one, labels: ["risk:complex"] }).tier, "bob");
    assert.equal(classify(codePr({ labels: ["risk:complex"] })).tier, "trial");
    // Review B no longer satisfies the second gate for complex or critical heads.
    const oldReviewB = classify(
      codePr({
        labels: ["risk:complex"],
        comments: [
          BOTH_APPROVE[0],
          {
            body: `Review B (Claude Opus 5.6 on Hammer, rev-b-1), head ${HEAD}, verdict APPROVE`,
            authorAssociation: "OWNER",
          },
        ],
      }),
    );
    assert.equal(oldReviewB.tier, "bob");
    assert.deepEqual(oldReviewB.reasons, ["no Advisor APPROVE on the head"]);
    assert.deepEqual(reviewPlan(codePr({ labels: ["risk:complex"] })).required, [
      "Review A",
      "Advisor",
    ]);
    assert.deepEqual(reviewPlan(codePr({ labels: ["risk:critical"] })).required, [
      "Review A",
      "Advisor",
    ]);
    // Same reviewer identity cannot satisfy both Review A and Advisor.
    assert.equal(
      classify(
        codePr({
          labels: ["risk:complex"],
          comments: [review("Review A", "APPROVE"), review("Advisor", "APPROVE")],
        }),
      ).tier,
      "bob",
    );
    // --advisor (recorded on the linked issue via plan approval) adds Advisor to standard code.
    const advisorIssue = {
      ...CODE_ISSUE,
      comments: [
        {
          body: "Advisor plan (Claude Opus 5.6 on Hammer, adv-0), plan v1, verdict APPROVE",
          authorAssociation: "OWNER",
        },
      ],
    };
    assert.deepEqual(reviewPlan(codePr({ issue: advisorIssue })).required, ["Review A", "Advisor"]);
    assert.equal(
      classify(codePr({ issue: advisorIssue, comments: [BOTH_APPROVE[0]] })).tier,
      "bob",
    );
    assert.equal(classify(codePr({ issue: advisorIssue, comments: BOTH_APPROVE })).tier, "trial");
    assert.equal(classify(codePr({ labels: ["risk:critical"] })).tier, "bob");
    assert.equal(
      reviewPlan(codePr({ files: [file("apps/bloodtower/src/server/storage.ts")] })).risk,
      "complex",
    );
    assert.equal(
      reviewPlan(codePr({ files: [file("apps/bloodtower/src/server/auth.ts")] })).risk,
      "critical",
    );
    assert.equal(
      reviewPlan(codePr({ files: [file("apps/bloodtower/src/web/text.ts")] })).risk,
      "small",
    );
    assert.equal(reviewPlan(codePr({})).risk, "standard");
  });

  for (const path of [
    "apps/bloodtower/src/server/tower/host.ts",
    "apps/bloodtower/src/protocols/v2/views.ts",
    "apps/bloodtower/src/server/db/schema.ts",
    "apps/bloodtower/src/server/db/migrations.ts",
    "apps/bloodtower/src/web/package.json",
  ]) {
    it(`is bob for a sensitive file: ${path}`, () => {
      const issue = { ...CODE_ISSUE, touches: ["apps/bloodtower/src/**"] };
      assert.equal(classify(codePr({ issue, files: [file(path)] })).tier, "bob");
    });
  }
});

describe("merge-policy bob tier", () => {
  it("sends an unknown path to bob", () => {
    const result = classify(pr({ files: [file("somewhere/new.txt")] }));
    assert.equal(result.tier, "bob");
    assert.match(result.reasons.join("\n"), /somewhere\/new\.txt/);
  });

  it("makes a mixed PR bob when one path is bob", () => {
    assert.equal(
      tier({
        files: [
          file("design/game-design/cards/DEC-001.md"),
          file("scripts/e2e-waits-allowlist.json"),
        ],
      }),
      "bob",
    );
  });

  for (const path of [
    "AGENTS.md",
    "CLAUDE.md",
    "GEMINI.md",
    ".agents/skills/plan-run/SKILL.md",
    ".agents/hooks.json",
    ".github/workflows/check.yml",
    "scripts/wt.mjs",
    "package.json",
    "pnpm-lock.yaml",
    "scripts/pinned-versions.json",
  ]) {
    it(`always sends ${path} to bob`, () => {
      assert.equal(tier({ files: [file(path)] }), "bob");
    });
  }

  for (const path of [
    "scripts/merge-policy.mjs",
    "scripts/merge-policy.test.mjs",
    ".github/workflows/merge-policy.yml",
    "scripts/check-for-bob.mjs",
    "scripts/check-for-bob.test.mjs",
  ]) {
    it(`sends a PR touching the policy (${path}) to bob`, () => {
      const result = classify(pr({ files: [file(path)] }));
      assert.equal(result.tier, "bob");
      assert.ok(
        result.reasons.includes(`touches the merge policy (${path})`),
        `reasons: ${result.reasons.join("; ")}`,
      );
    });
  }

  for (const label of ["needs-owner", "plan:hitl"]) {
    it(`always sends a PR or issue labelled ${label} to bob`, () => {
      const files = [file("design/game-design/cards/DEC-001.md")];
      assert.equal(tier({ files, labels: [label] }), "bob");
      assert.equal(
        tier({ files, issue: { ...CODE_ISSUE, labels: ["kind:design", label] } }),
        "bob",
      );
    });
  }

  it("is bob for a PR with no files", () => {
    assert.equal(tier({ files: [] }), "bob");
  });

  it("is bob when the file list is shorter than the PR's changed-file count", () => {
    const result = classify(
      pr({ files: [file("design/game-design/cards/DEC-001.md")], changedFiles: 101 }),
    );
    assert.equal(result.tier, "bob");
    assert.match(result.reasons.join("\n"), /1 of 101 files/);
  });
});

describe("parseTouches", () => {
  it("reads the comma-separated Touches line and drops notes and backticks", () => {
    assert.deepEqual(
      parseTouches(
        "Depends on: none\nTouches: `scripts/merge-policy.mjs`, scripts/merge-policy.test.mjs (new), .github/workflows/**\n",
      ),
      ["scripts/merge-policy.mjs", "scripts/merge-policy.test.mjs", ".github/workflows/**"],
    );
  });

  it("is null with no Touches line", () => {
    assert.equal(parseTouches("Depends on: none"), null);
  });
});

/** A fake `gh` that answers from a table and records every call. */
const fakeGh = (answers) => {
  const calls = [];
  const gh = (args) => {
    calls.push(args);
    const key = args.slice(0, 3).join(" ");
    if (!(key in answers)) throw new Error(`unexpected gh ${args.join(" ")}`);
    const answer = answers[key];
    if (answer instanceof Error) throw answer;
    return typeof answer === "string" ? answer : JSON.stringify(answer);
  };
  return { gh, calls };
};

const viewOf = (number, over = {}) => ({
  number,
  headRefOid: HEAD,
  body: "Closes #42",
  labels: [],
  files: [file("apps/bloodtower/src/web/app/battle.tsx", 10)],
  comments: BOTH_APPROVE,
  reviews: [],
  closingIssuesReferences: [{ number: 42 }],
  ...over,
});

const issueOf = {
  number: 42,
  title: CODE_ISSUE.title,
  body: "Depends on: none\nTouches: apps/bloodtower/src/web/**\n",
  labels: [{ name: "kind:code" }],
};

/** One file's diff: `remove` and `add` lines, and `from` when git saw a rename. */
const diffOf = (path, { add = [], remove = [], from = null } = {}) =>
  [
    `diff --git a/${from ?? path} b/${path}`,
    ...(from ? ["similarity index 90%", `rename from ${from}`, `rename to ${path}`] : []),
    `--- a/${from ?? path}`,
    `+++ b/${path}`,
    "@@ -1,1 +1,1 @@",
    ...remove.map((line) => `-${line}`),
    ...add.map((line) => `+${line}`),
  ].join("\n");

describe("merge-policy review round 1 fixes", () => {
  const LOW = [review("Low review", "APPROVE")];

  describe("final art in the repo's real formats", () => {
    it("catches an inline YAML flow mapping in pack.yaml", () => {
      const path = "packs/test/pack.yaml";
      assert.equal(
        tier({
          files: [file(path)],
          diff: diffOf(path, { add: ["  - { id: still.keep, type: still, status: final }"] }),
        }),
        "bob",
      );
    });

    it("catches a quoted flow mapping value", () => {
      const path = "packs/test/pack.yaml";
      assert.equal(
        tier({
          files: [file(path)],
          diff: diffOf(path, { add: ['  - { id: a, status: "final" }'] }),
        }),
        "bob",
      );
    });

    it('catches "status": "final" in a pack assets/index.json', () => {
      const path = "packs/test/assets/index.json";
      const result = classify(
        pr({
          files: [file(path)],
          diff: diffOf(path, { add: ['    "status": "final",'] }),
          comments: LOW,
        }),
      );
      assert.equal(result.tier, "bob");
      assert.match(result.reasons.join("\n"), /final art/);
    });

    it("catches an annotated final state cell in the inventory", () => {
      const path = "docs/assets/inventory.md";
      assert.equal(
        tier({
          files: [file(path)],
          diff: diffOf(path, {
            add: ["| still.keep | still | C3-14 | final (Bob 2026-11-27) | none |"],
          }),
        }),
        "bob",
      );
    });

    it("doesn't take the inventory's \"final text\" blocker for a final state", () => {
      const path = "docs/assets/inventory.md";
      assert.equal(
        tier({
          files: [file(path)],
          diff: diffOf(path, {
            add: [
              "| vo.x | voice line | hero voice | placeholder (no file) | final text (no text) |",
            ],
          }),
        }),
        "auto",
      );
    });

    it("still allows draft rows in the same shapes", () => {
      assert.equal(
        tier({
          files: [file("packs/test/pack.yaml"), file("docs/assets/inventory.md")],
          diff: [
            diffOf("packs/test/pack.yaml", { add: ["  - { id: a, status: draft }"] }),
            diffOf("docs/assets/inventory.md", {
              add: ["| a | still | C3 | draft | Final art hold |"],
            }),
          ].join("\n"),
        }),
        "auto",
      );
    });
  });

  describe("a missing diff", () => {
    for (const path of ["packs/test/pack.yaml", "docs/assets/inventory.md"]) {
      it(`is bob for ${path}, since final art can't be ruled out`, () => {
        const result = classify(pr({ files: [file(path)], diff: null }));
        assert.equal(result.tier, "bob");
        assert.match(result.reasons.join("\n"), /diff could not be read/);
      });
    }

    it("is bob for art", () => {
      assert.equal(
        tier({ files: [file("packs/test/assets/still.keep.webp")], diff: null, comments: LOW }),
        "bob",
      );
    });

    it("doesn't matter for design cards, which hold no final-art marks", () => {
      assert.equal(
        tier({ files: [file("design/game-design/cards/DEC-001.md")], diff: null }),
        "auto",
      );
    });

    it("is bob for a rename", () => {
      const result = classify(
        pr({ files: [file("design/game-design/cards/DEC-002.md", 0, 0, "RENAMED")], diff: null }),
      );
      assert.equal(result.tier, "bob");
      assert.match(result.reasons.join("\n"), /renamed from an unknown path/);
    });
  });

  describe("renames", () => {
    const renamed = (from, to) =>
      pr({ files: [file(to, 0, 0, "RENAMED")], diff: diffOf(to, { from }) });

    it("is bob when a bob-only file is renamed into an auto path", () => {
      const result = classify(renamed("scripts/wt.mjs", "design/game-design/cards/wt.md"));
      assert.equal(result.tier, "bob");
      assert.match(result.reasons.join("\n"), /scripts\/wt\.mjs/);
    });

    it("is bob when an unknown file is renamed into an auto path", () => {
      assert.equal(classify(renamed("biome.json", "docs/audits/biome.json")).tier, "bob");
    });

    it("is bob when a test is renamed out of the tests", () => {
      const result = classify(
        renamed("apps/bloodtower/src/engine/battle.test.ts", "docs/audits/battle.test.txt"),
      );
      assert.equal(result.tier, "bob");
      assert.match(result.reasons.join("\n"), /deletes a test/);
    });

    it("is bob when GitHub says renamed but the diff names no source", () => {
      const to = "docs/audits/x.md";
      assert.equal(tier({ files: [file(to, 0, 0, "RENAMED")], diff: diffOf(to) }), "bob");
    });

    it("stays auto for a rename inside auto paths", () => {
      assert.equal(classify(renamed("docs/audits/old.md", "docs/audits/new.md")).tier, "auto");
    });

    it("checks the source of a renamed code file for trial", () => {
      const to = "apps/bloodtower/src/web/app/view.ts";
      const result = classify(
        pr({
          files: [file(to, 0, 0, "RENAMED")],
          diff: diffOf(to, { from: "apps/bloodtower/src/protocols/v2/views.ts" }),
          issue: CODE_ISSUE,
          comments: BOTH_APPROVE,
        }),
      );
      assert.equal(result.tier, "bob");
      assert.match(result.reasons.join("\n"), /protocol file \(apps\/bloodtower\/src\/protocols/);
    });

    // Headers copied from `gh pr diff 538` and `gh pr diff 358` (issue #720). A 100% rename has
    // no ---, +++ or @@ line, so the next file's `diff --git` must end its header.
    it("reads GitHub's real rename headers, with and without a hunk", () => {
      const brief = "apps/bloodtower/plans/briefs/CU";
      const pure = `${brief}/13-items-panel-and-use-item/mockup.html`;
      const pureFrom = `${brief}/07-virtue-items-chance-panels/mockup.html`;
      const edited = "apps/bloodtower/src/server/core/doneIdle.test.ts";
      const editedFrom = "apps/bloodtower/src/server/core/goodbyeIdle.test.ts";
      const diff = [
        `diff --git a/${pureFrom} b/${pure}`,
        "similarity index 100%",
        `rename from ${pureFrom}`,
        `rename to ${pure}`,
        `diff --git a/${editedFrom} b/${edited}`,
        "similarity index 90%",
        `rename from ${editedFrom}`,
        `rename to ${edited}`,
        "index 797e0c18c..1431b74ba 100644",
        `--- a/${editedFrom}`,
        `+++ b/${edited}`,
        "@@ -20,7 +20,7 @@ afterEach(() => {",
        '-describe("goodbye idle", () => {',
        '+describe("done idle", () => {',
      ].join("\n");
      const both = pr({
        files: [file(pure, 0, 0, "RENAMED"), file(edited, 1, 1, "RENAMED")],
        diff,
      });
      const result = classify(both);
      assert.equal(result.tier, "bob");
      const reasons = result.reasons.join("\n");
      assert.doesNotMatch(reasons, /unknown path/);
      assert.match(reasons, /removes a test case \(apps\/bloodtower\/src\/server\/core\/doneIdle/);
      assert.equal(
        classify(
          pr({
            files: [file(pure, 0, 0, "RENAMED")],
            diff: diff.split("\n").slice(0, 4).join("\n"),
          }),
        ).tier,
        "auto",
      );
    });
  });

  describe("removed test cases", () => {
    const path = "apps/bloodtower/src/engine/battle.test.ts";

    it("is bob when a modified test file loses a test declaration", () => {
      const result = classify(
        pr({
          files: [file(path, 0, 3)],
          diff: diffOf(path, { remove: ['  it("pays gold", () => {', "  });"] }),
        }),
      );
      assert.equal(result.tier, "bob");
      assert.match(result.reasons.join("\n"), /removes a test case/);
    });

    for (const line of [
      'test("x", async () => {',
      'describe("x", () => {',
      'test.describe.serial("x", () => {',
    ]) {
      it(`catches a removed ${line.split("(")[0]}`, () => {
        assert.equal(tier({ files: [file(path)], diff: diffOf(path, { remove: [line] }) }), "bob");
      });
    }

    it("allows a declaration that is moved, not removed", () => {
      const line = '  it("pays gold", () => {';
      assert.equal(
        tier({ files: [file(path)], diff: diffOf(path, { remove: [line], add: [line] }) }),
        "auto",
      );
    });

    for (const line of [
      '    test.skip(testInfo.project.name !== "ipad", "The scene is on the iPad.");',
      '  it.only("pays gold", () => {',
      '  it.fails("pays gold", () => {',
    ]) {
      it(`doesn't count removing a skip, only or fails marker as a removed test: ${line.trim()}`, () => {
        assert.equal(tier({ files: [file(path)], diff: diffOf(path, { remove: [line] }) }), "auto");
      });
    }

    it("allows removing lines inside a test body", () => {
      assert.equal(
        tier({ files: [file(path)], diff: diffOf(path, { remove: ["    expect(a).toBe(1);"] }) }),
        "auto",
      );
    });
  });

  describe("tests and art paths", () => {
    it("doesn't take art under a fixtures folder for a test", () => {
      assert.equal(tier({ files: [file("packs/test/assets/fixtures/still.webp")] }), "bob");
    });

    it("counts a test file only under apps/ or packages/", () => {
      assert.equal(tier({ files: [file("design/notes/x.test.ts")] }), "bob");
    });
  });

  describe("linked issues", () => {
    it("reads labels from every linked issue", () => {
      const files = [file("design/game-design/cards/DEC-001.md")];
      const issues = [
        CODE_ISSUE,
        { ...CODE_ISSUE, number: 43, labels: ["kind:code", "plan:hitl"] },
      ];
      assert.equal(tier({ files, issue: CODE_ISSUE, issues }), "bob");
    });

    it("is not trial when the PR closes more than one issue", () => {
      const result = classify(
        pr({
          files: [file("apps/bloodtower/src/web/app/battle.tsx", 10)],
          issue: CODE_ISSUE,
          issues: [CODE_ISSUE, { ...CODE_ISSUE, number: 43 }],
          comments: BOTH_APPROVE,
        }),
      );
      assert.equal(result.tier, "bob");
      assert.match(result.reasons.join("\n"), /2 issues/);
    });

    it("is bob when a linked issue could not be read", () => {
      const result = classify(
        pr({ files: [file("design/game-design/cards/DEC-001.md")], unreadIssues: [42] }),
      );
      assert.equal(result.tier, "bob");
      assert.match(result.reasons.join("\n"), /#42/);
    });

    it("loads every closing issue, and records one it can't read", () => {
      const { gh } = fakeGh({
        "pr view 7": viewOf(7, { closingIssuesReferences: [{ number: 42 }, { number: 43 }] }),
        "issue view 42": issueOf,
        "issue view 43": new Error("HTTP 404"),
        "pr diff 7": "",
      });
      const loaded = loadPr(7, gh);
      assert.deepEqual(
        loaded.issues.map(({ number }) => number),
        [42],
      );
      assert.deepEqual(loaded.unreadIssues, [43]);
      assert.equal(classify(loaded).tier, "bob");
    });

    it("finds every Closes #n in the body when GitHub lists none", () => {
      const { gh } = fakeGh({
        "pr view 7": viewOf(7, { closingIssuesReferences: [], body: "Closes #42\nFixes #44" }),
        "issue view 42": issueOf,
        "issue view 44": { ...issueOf, number: 44 },
        "pr diff 7": "",
      });
      assert.deepEqual(
        loadPr(7, gh).issues.map(({ number }) => number),
        [42, 44],
      );
    });
  });
});

describe("loadPr and dryRun", () => {
  it("reads a PR with gh pr view, gh issue view and gh pr diff, never gh api", () => {
    const { gh, calls } = fakeGh({
      "pr view 7": viewOf(7),
      "issue view 42": issueOf,
      "pr diff 7": "",
    });
    const loaded = loadPr(7, gh);
    assert.equal(loaded.issue.number, 42);
    assert.deepEqual(loaded.issue.touches, ["apps/bloodtower/src/web/**"]);
    assert.deepEqual(loaded.issue.labels, ["kind:code"]);
    assert.equal(classify(loaded).tier, "trial");
    assert.ok(calls.every((args) => args[0] !== "api"));
  });

  it("finds the issue from Closes #n when GitHub lists no closing reference", () => {
    const { gh } = fakeGh({
      "pr view 7": viewOf(7, { closingIssuesReferences: [] }),
      "issue view 42": issueOf,
      "pr diff 7": "",
    });
    assert.equal(loadPr(7, gh).issue.number, 42);
  });

  it("counts review lines posted as PR reviews too", () => {
    const { gh } = fakeGh({
      "pr view 7": viewOf(7, {
        comments: [BOTH_APPROVE[0]],
        reviews: [{ ...BOTH_APPROVE[1], submittedAt: "2026-11-30T00:00:00Z" }],
      }),
      "issue view 42": issueOf,
      "pr diff 7": "",
    });
    assert.equal(classify(loadPr(7, gh)).tier, "trial");
  });

  it("keeps the diff null when gh pr diff fails, so tests-only goes to bob", () => {
    const { gh } = fakeGh({
      "pr view 7": viewOf(7, {
        files: [file("apps/bloodtower/src/engine/battle.test.ts")],
        closingIssuesReferences: [],
        body: "",
      }),
      "pr diff 7": new Error("HTTP 406: diff too large"),
    });
    const loaded = loadPr(7, gh);
    assert.equal(loaded.diff, null);
    assert.equal(classify(loaded).tier, "bob");
  });

  it("prints one table row per PR", () => {
    const { gh } = fakeGh({
      "pr view 7": viewOf(7),
      "issue view 42": issueOf,
      "pr diff 7": "",
      "pr view 8": viewOf(8, {
        files: [file("docs/sdlc.md")],
        closingIssuesReferences: [],
        body: "",
      }),
      "pr diff 8": "",
    });
    const lines = dryRun([7, 8], gh);
    assert.equal(lines[0], "| PR | Tier | Why |");
    assert.match(lines[2], /^\| #7 \| merge:trial \| kind:code/);
    assert.match(lines[3], /^\| #8 \| merge:bob \| .*docs\/sdlc\.md/);
  });
});

describe("applyLabels", () => {
  it("creates missing merge labels, adds the tier and removes the other merge labels only", () => {
    const calls = [];
    const gh = (args) => {
      calls.push(args.join(" "));
      if (args[0] === "label" && args[1] === "list") {
        return JSON.stringify([{ name: "merge:bob" }, { name: "kind:code" }]);
      }
      return "";
    };
    applyLabels(7, "merge:trial", ["merge:bob", "kind:code"], gh);
    assert.deepEqual(calls, [
      "label list --search merge: --json name --limit 100",
      "label create merge:auto --color 0e8a16 --description Merge policy tier: auto (scripts/merge-policy.mjs)",
      "label create merge:trial --color fbca04 --description Merge policy tier: trial (scripts/merge-policy.mjs)",
      "pr edit 7 --add-label merge:trial --remove-label merge:bob",
    ]);
  });

  it("does nothing when the PR already has exactly its tier", () => {
    const calls = [];
    const gh = (args) => {
      calls.push(args.join(" "));
      return JSON.stringify([
        { name: "merge:auto" },
        { name: "merge:trial" },
        { name: "merge:bob" },
      ]);
    };
    applyLabels(7, "merge:bob", ["merge:bob"], gh);
    assert.deepEqual(calls, ["label list --search merge: --json name --limit 100"]);
  });

  // A write that fails must fail the workflow run, never pass green having labelled nothing.
  it("throws when a label can't be created or the PR can't be edited", () => {
    const failing = (step) => (args) => {
      if (args[0] === "label" && args[1] === "list") return "[]";
      if (args.slice(0, 2).join(" ") === step) {
        throw new Error("HTTP 403: Resource not accessible by integration");
      }
      return "";
    };
    assert.throws(() => applyLabels(7, "merge:bob", [], failing("label create")), /HTTP 403/);
    assert.throws(() => applyLabels(7, "merge:bob", [], failing("pr edit")), /HTTP 403/);
  });
});

// Issue #992: merge:trial is a standing auto-merge tier (Bob, 2026-12-11), with no end date.
describe("autoMerges", () => {
  it("auto-merges merge:auto and merge:trial", () => {
    assert.equal(autoMerges("merge:auto"), true);
    assert.equal(autoMerges("merge:trial"), true);
  });

  it("never auto-merges merge:bob or an unknown tier", () => {
    assert.equal(autoMerges("merge:bob"), false);
    assert.equal(autoMerges("merge:other"), false);
    assert.equal(autoMerges(""), false);
  });
});

describe("merge-policy trial tier (issues #705, #992)", () => {
  it("labels trial and auto-merges it with no end date set", () => {
    const result = classify(codePr());
    assert.equal(result.tier, "trial");
    assert.equal(autoMerges(result.label), true);
  });

  it("requires current Review A and honors additional objections", () => {
    const one = classify(codePr({ comments: [BOTH_APPROVE[1]] }));
    assert.equal(one.tier, "bob");
    assert.equal(autoMerges(one.label), false);
    const stale = classify(
      codePr({ comments: [review("Review A", "APPROVE", OLD), BOTH_APPROVE[1]] }),
    );
    assert.equal(stale.tier, "bob");
    const changed = classify(
      codePr({ comments: [...BOTH_APPROVE, review("Advisor", "REQUEST_CHANGES")] }),
    );
    assert.equal(changed.tier, "bob");
    const legacyChanged = classify(
      codePr({ comments: [...BOTH_APPROVE, review("Review B", "REQUEST_CHANGES")] }),
    );
    assert.equal(legacyChanged.tier, "bob");
  });

  it("caps the size at 300 changed lines", () => {
    const at = codePr({ files: [file("apps/bloodtower/src/web/app/battle.tsx", 300, 0)] });
    assert.equal(classify(at).tier, "trial");
    const over = codePr({ files: [file("apps/bloodtower/src/web/app/battle.tsx", 300, 1)] });
    const result = classify(over);
    assert.equal(result.tier, "bob");
    assert.equal(autoMerges(result.label), false);
  });

  // check.yml runs the e2e suite only for paths that can reach the Bloodtower build. A trial
  // PR must be one it runs for, so `check` green means the full e2e suite passed on the head.
  it("is bob for code the e2e suite doesn't run for", () => {
    const issue = { ...CODE_ISSUE, touches: ["apps/other-app/src/**"] };
    const result = classify(codePr({ issue, files: [file("apps/other-app/src/main.ts", 10)] }));
    assert.equal(result.tier, "bob");
    assert.match(result.reasons.join("\n"), /e2e suite/);
  });

  it("is trial for shared packages, which the e2e suite runs for", () => {
    const issue = { ...CODE_ISSUE, touches: ["packages/dice/src/**"] };
    const result = classify(codePr({ issue, files: [file("packages/dice/src/roll.ts", 10)] }));
    assert.equal(result.tier, "trial");
  });
});

describe("revert first: kinds of change moved to bob", () => {
  it("ships with no kinds moved yet", () => {
    assert.deepEqual(BOB_AFTER_REVERT, []);
  });

  it("sends a trial PR that touches a moved path to bob", () => {
    const codePr = pr({
      files: [file("apps/bloodtower/src/web/app/battle.tsx", 10)],
      issue: CODE_ISSUE,
      comments: BOTH_APPROVE,
    });
    assert.equal(classify(codePr).tier, "trial");
    const result = classify(codePr, { bobAfterRevert: ["apps/bloodtower/src/web/**"] });
    assert.equal(result.tier, "bob");
    assert.equal(autoMerges(result.label), false);
    assert.match(result.reasons.join("\n"), /reverted before.*apps\/bloodtower\/src\/web\/\*\*/);
  });

  it("sends an auto PR that touches a moved path to bob", () => {
    const docs = pr({ files: [file("docs/assets/inventory.md")] });
    assert.equal(classify(docs).tier, "auto");
    assert.equal(classify(docs, { bobAfterRevert: ["docs/assets/inventory.md"] }).tier, "bob");
  });
});

describe("digestWindow", () => {
  it("is the whole previous UTC day, however late the run starts", () => {
    for (const now of ["2026-12-02T00:05:00Z", "2026-12-02T06:17:00Z", "2026-12-02T23:59:00Z"]) {
      assert.deepEqual(digestWindow(new Date(now)), {
        day: "2026-12-01",
        start: "2026-12-01T00:00:00.000Z",
        end: "2026-12-02T00:00:00.000Z",
        search: "merged:>=2026-11-30",
      });
    }
  });
});

describe("runDigest", () => {
  const NOW = new Date("2026-12-02T06:17:00Z");
  const merged = (number, over = {}) => ({
    number,
    url: `https://github.com/o/r/pull/${number}`,
    mergedAt: "2026-12-01T10:00:00Z",
    labels: [{ name: "merge:auto" }],
    additions: 10,
    deletions: 2,
    headRefOid: HEAD,
    comments: [],
    reviews: [],
    ...over,
  });
  const listGh = (prs) => {
    const calls = [];
    const gh = (args) => {
      calls.push(args);
      if (args[0] === "pr" && args[1] === "list") return JSON.stringify(prs);
      if (args[0] === "issue" && args[1] === "comment") return "";
      throw new Error(`unexpected gh ${args.join(" ")}`);
    };
    return { gh, calls };
  };

  it("posts one row per auto and trial PR merged that day, with tier, size, reviews and link", () => {
    const { gh, calls } = listGh([
      merged(7, {
        labels: [{ name: "merge:trial" }, { name: "kind:code" }],
        additions: 120,
        deletions: 30,
        comments: [
          ...BOTH_APPROVE,
          review("Review B", "APPROVE", OLD),
          { body: `Review A (Mallory), head ${HEAD}, verdict APPROVE`, authorAssociation: "NONE" },
        ],
      }),
      merged(8),
      merged(9, { labels: [{ name: "merge:bob" }] }),
      merged(10, { mergedAt: "2026-11-30T23:59:59Z" }),
      merged(11, { mergedAt: "2026-12-02T00:00:00Z" }),
    ]);
    const body = runDigest(77, gh, NOW);
    const list = calls[0];
    assert.deepEqual(list.slice(0, 2), ["pr", "list"]);
    assert.ok(list.includes("merged:>=2026-11-30"));
    assert.ok(calls.every((args) => args[0] !== "api"));
    assert.deepEqual(calls[1].slice(0, 4), ["issue", "comment", "77", "--body"]);
    assert.equal(calls[1][4], body);
    assert.match(body, /2026-12-01/);
    assert.match(
      body,
      /\| \[#7\]\(https:\/\/github\.com\/o\/r\/pull\/7\) \| merge:trial \| 150 \(\+120 −30\) \| Review A \(`Gemini Neon on Hammer, rev-a-1`\) APPROVE; Advisor \(`Claude Opus 5\.6 on Hammer, adv-1`\) APPROVE \|/,
    );
    assert.match(
      body,
      /\| \[#8\]\(https:\/\/github\.com\/o\/r\/pull\/8\) \| merge:auto \| 12 \(\+10 −2\) \| none \|/,
    );
    assert.doesNotMatch(body, /#9\b|#10\b|#11\b|Mallory/);
  });

  // Issue #768: the header says how PRs are picked, so a hand-merged trial PR isn't misread.
  it("says in its header line that it selects by tier label, not by who merged", () => {
    const { gh } = listGh([merged(8)]);
    const [header] = runDigest(77, gh, NOW).split("\n");
    assert.match(
      header,
      /^\*\*2026-12-01 \(UTC\)\*\*: 1 merged PR labelled merge:auto or merge:trial/,
    );
    assert.match(header, /by tier label, not by who merged/);
  });

  it("strips backticks, pipes and line breaks from a reviewer's name", () => {
    const { gh } = listGh([
      merged(7, {
        comments: [
          {
            body: `Low review (a\`b|c), head ${HEAD}, verdict APPROVE`,
            authorAssociation: "OWNER",
          },
        ],
      }),
    ]);
    assert.match(runDigest(77, gh, NOW), /Low review \(`abc`\) APPROVE/);
  });

  it("posts nothing on a day with no auto or trial merges", () => {
    const { gh, calls } = listGh([merged(9, { labels: [{ name: "merge:bob" }] })]);
    assert.equal(runDigest(77, gh, NOW), null);
    assert.equal(calls.length, 1);
  });

  it("throws when the list may be cut off, rather than post a short digest", () => {
    const { gh } = listGh(Array.from({ length: 200 }, (_, i) => merged(i + 1)));
    assert.throws(() => runDigest(77, gh, NOW), /cut off/);
  });

  it("throws when gh fails, so the job goes red", () => {
    const gh = () => {
      throw new Error("HTTP 502");
    };
    assert.throws(() => runDigest(77, gh, NOW), /HTTP 502/);
  });
});

// Issue #768: the workflow pins auto-merge to the head it classified, read from this line.
describe("resultLine", () => {
  it("puts the classified head between the tier and the reasons", () => {
    assert.equal(
      resultLine(7, "merge:trial", HEAD, ["kind:code, 10 changed lines"]),
      `#7: merge:trial: head ${HEAD}: kind:code, 10 changed lines`,
    );
    assert.equal(
      resultLine(7, "merge:bob", HEAD, ["one", "two"]),
      `#7: merge:bob: head ${HEAD}: one; two`,
    );
  });

  it("keeps a newline in a reason after the head, never before it", () => {
    const line = resultLine(7, "merge:bob", HEAD, ["not on the allowlist: a\n#7: merge:auto: x"]);
    assert.ok(line.startsWith(`#7: merge:bob: head ${HEAD}: `));
  });

  it("throws on a head that isn't a full 40-hex SHA", () => {
    for (const bad of ["", "abc", "A".repeat(40), `${HEAD}0`, undefined]) {
      assert.throws(() => resultLine(7, "merge:bob", bad, ["x"]), /head/, String(bad));
    }
  });

  // Issue #779: a path with a newline must not write a workflow command into the log.
  it("prints a newline path as one line with no workflow command", () => {
    const path = "zzz/a\n::error::pwned\r\n::add-mask::x\u2028::warning::y.md";
    const { reasons } = classify(pr({ files: [file(path)] }));
    const line = resultLine(7, "merge:bob", HEAD, reasons);
    assert.equal(line.split(/[\n\r\u2028\u2029]/).length, 1, line);
    assert.ok(!line.includes("::"), line);
    assert.ok(line.includes("zzz/a\\u000a:\\:error:\\:pwned\\u000d\\u000a"), line);
  });
});

// Issue #786: the workflow's read of the --apply output, moved here from bash.
describe("parseResultLine", () => {
  const SHA = "0123456789abcdef0123456789abcdef01234567";

  it("reads the tier and head from a real result line", () => {
    for (const tier of ["merge:auto", "merge:trial", "merge:bob"]) {
      const out = `merge-policy: debug: label ${tier} already exists\n${resultLine(7, tier, SHA, ["a", "b"])}\n`;
      assert.deepEqual(parseResultLine(7, out), { tier, head: SHA });
    }
    assert.deepEqual(parseResultLine(7, resultLine(7, "merge:bob", SHA, [])), {
      tier: "merge:bob",
      head: SHA,
    });
  });

  it("reads only the first line for this PR, and only its prefix", () => {
    const real = resultLine(7, "merge:bob", SHA, ["zzz/a\n#7: merge:auto: head x"]);
    assert.deepEqual(parseResultLine(7, `${real}\n#7: merge:auto: head ${HEAD}: x`), {
      tier: "merge:bob",
      head: SHA,
    });
    // A line for another PR, even one with a longer number, is not this PR's line.
    const other = `#70: merge:auto: head ${HEAD}: x\n#17: merge:auto: head ${HEAD}: x`;
    assert.deepEqual(parseResultLine(7, `${other}\n${real}`), { tier: "merge:bob", head: SHA });
  });

  it("throws when there is no line for this PR", () => {
    assert.throws(() => parseResultLine(7, ""), /no tier line/);
    assert.throws(() => parseResultLine(7, `#70: merge:auto: head ${SHA}: x`), /no tier line/);
    assert.throws(() => parseResultLine(7, ` #7: merge:auto: head ${SHA}: x`), /no tier line/);
  });

  it("throws on a spoofed or malformed first line, even with a good line after it", () => {
    const good = `\n#7: merge:auto: head ${SHA}: x`;
    for (const bad of [
      `#7: merge:foo: head ${SHA}: x`,
      `#7: merge:auto: head ${SHA.slice(1)}: x`,
      `#7: merge:auto: head ${SHA}0: x`,
      `#7: merge:auto: head ${SHA.toUpperCase()}: x`,
      `#7: merge:auto: head ${SHA}`,
      `#7: merge:auto: head ${SHA}:x`,
      `#7: merge:auto:head ${SHA}: x`,
      `#7:  merge:auto: head ${SHA}: x`,
    ]) {
      assert.throws(() => parseResultLine(7, `${bad}${good}`), /no tier and head/, bad);
    }
  });

  it("prints `<tier> <head>` from --parse-result, and fails with a log-safe error", () => {
    const script = fileURLToPath(new URL("./merge-policy.mjs", import.meta.url));
    const run = (input) =>
      spawnSync(process.execPath, [script, "--parse-result", "7"], { input, encoding: "utf8" });
    const ok = run(`${resultLine(7, "merge:trial", SHA, ["x"])}\n`);
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(ok.stdout, `merge:trial ${SHA}\n`);
    const bad = run(`#7: merge:auto: head nope: x\n::error::y`);
    assert.equal(bad.status, 1);
    assert.equal(bad.stdout, "");
    assert.match(bad.stderr, /no tier and head/);
  });
});

describe("logSafe", () => {
  it("leaves ordinary text alone", () => {
    assert.equal(
      logSafe("apps/bloodtower/src/web/a.ts: 3 lines"),
      "apps/bloodtower/src/web/a.ts: 3 lines",
    );
  });

  it("escapes control characters, backslashes and every ::", () => {
    assert.equal(logSafe("a\nb"), "a\\u000ab");
    assert.equal(logSafe("a\\u000ab"), "a\\\\u000ab");
    assert.equal(logSafe("\t\u0000\u007f"), "\\u0009\\u0000\\u007f");
    assert.ok(!logSafe("x\n::set-output name=a::b").includes("::"));
  });

  // Issue #794: `:::` used to give `:\::`, which still held `::`.
  it("leaves no :: in any run of colons", () => {
    assert.equal(logSafe("::"), ":\\:");
    assert.equal(logSafe(":::"), ":\\:\\:");
    assert.equal(logSafe("a::::b"), "a:\\:\\:\\:b");
    for (let n = 2; n <= 8; n += 1) {
      const out = logSafe(`x${":".repeat(n)}y\r::error::z`);
      assert.ok(!out.includes("::"), out);
      assert.equal(out.split(/[\r\n\u2028\u2029]/).length, 1, out);
    }
    assert.ok(!strayLabelHint(7, ["merge:a:::b"]).includes("::"));
  });
});

// The --log-safe and --stray-hint CLI modes the read-back step runs (#794).
describe("merge-policy CLI print modes", () => {
  const script = fileURLToPath(new URL("./merge-policy.mjs", import.meta.url));
  const cli = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });

  // Issue #992: the label job's read, with no end date.
  it("--auto-merges says yes for merge:auto and merge:trial, no otherwise", () => {
    for (const [label, answer] of [
      ["merge:auto", "yes"],
      ["merge:trial", "yes"],
      ["merge:bob", "no"],
    ]) {
      const out = cli("--auto-merges", label);
      assert.equal(out.status, 0, out.stderr);
      assert.equal(out.stdout, `${answer}\n`, label);
    }
  });

  it("--log-safe prints its argument through logSafe on one line", () => {
    const raw = "merge:a\r::error::b,merge:c:::d\n::add-mask::e";
    const out = cli("--log-safe", raw);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stdout, `${logSafe(raw)}\n`);
    assert.ok(!out.stdout.includes("::"), out.stdout);
    assert.equal(out.stdout.split(/[\r\n]/).length, 2, out.stdout);
    // No merge:* label at all reads back as an empty list.
    const empty = cli("--log-safe", "");
    assert.equal(empty.status, 0, empty.stderr);
    assert.equal(empty.stdout, "\n");
  });

  it("--log-safe fails without exactly one argument", () => {
    for (const args of [[], ["a", "b"]]) {
      const out = cli("--log-safe", ...args);
      assert.equal(out.status, 1);
      assert.equal(out.stdout, "");
      assert.match(out.stderr, /usage: merge-policy\.mjs --log-safe/);
    }
  });

  it("--stray-hint prints the hint, or an empty line when every merge:* label is a tier", () => {
    const names = ["merge:bob", "merge:a\r::error::b"];
    const out = cli("--stray-hint", "7", JSON.stringify(names));
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stdout, `${strayLabelHint(7, names)}\n`);
    assert.ok(!out.stdout.includes("::"), out.stdout);
    assert.equal(out.stdout.split(/[\r\n]/).length, 2, out.stdout);
    const none = cli("--stray-hint", "7", JSON.stringify(["merge:bob"]));
    assert.equal(none.status, 0, none.stderr);
    assert.equal(none.stdout, "\n");
  });

  it("--stray-hint fails on a bad argument count, PR number or JSON", () => {
    const bad = [
      [[], /usage: merge-policy\.mjs --stray-hint/],
      [["7"], /usage: merge-policy\.mjs --stray-hint/],
      [["7", "[]", "x"], /usage: merge-policy\.mjs --stray-hint/],
      [["abc", "[]"], /expected PR numbers/],
      [["7", "not json"], /JSON/],
      [["7", '{"a":"merge:x"}'], /expected a JSON array of label names/],
      [["7", '["merge:x", 3]'], /expected a JSON array of label names/],
    ];
    for (const [args, message] of bad) {
      const out = cli("--stray-hint", ...args);
      assert.equal(out.status, 1, args.join(" "));
      assert.equal(out.stdout, "", args.join(" "));
      assert.match(out.stderr, message, args.join(" "));
      assert.ok(!out.stderr.includes("::"), out.stderr);
    }
  });
});

describe("strayLabelHint", () => {
  it("is empty when every merge:* label is a tier", () => {
    assert.equal(strayLabelHint(7, ["merge:bob"]), "");
    assert.equal(strayLabelHint(7, ["merge:auto", "merge:bob", "kind:code"]), "");
  });

  it("names a plain stray label with its removal command", () => {
    assert.equal(
      strayLabelHint(7, ["merge:bob", "merge:foo"]),
      `merge-policy: #7 has merge:* labels that aren't tiers: "merge:foo". Remove them from the PR (gh pr edit 7 --remove-label 'merge:foo'); the removal re-runs this job.`,
    );
  });

  // Issue #779: the comma-joined read split `merge:auto,merge:bob` into two tier names.
  it("quotes a label name that holds a comma, whole", () => {
    const hint = strayLabelHint(7, ["merge:auto,merge:bob"]);
    assert.ok(hint.includes(`labels that aren't tiers: "merge:auto,merge:bob".`), hint);
    assert.ok(hint.includes(`gh pr edit 7 --remove-label '"merge:auto,merge:bob"'`), hint);
  });

  it("quotes single and double quotes for the shell and for gh", () => {
    const hint = strayLabelHint(7, [`merge:it's "x"`]);
    assert.ok(hint.includes(`--remove-label '"merge:it'"'"'s ""x"""'`), hint);
  });

  it("escapes a newline in a label name", () => {
    const hint = strayLabelHint(7, ["merge:a\n::error::b"]);
    assert.equal(hint.split("\n").length, 1);
    assert.ok(!hint.includes("::"), hint);
  });
});

describe("merge-policy clean-merge approval carry-forward (#923)", () => {
  it("carries forward APPROVE from approvedAncestors when current head has no review yet", () => {
    const result = classify(
      pr({
        files: [file("apps/bloodtower/src/web/Screen.tsx")],
        labels: ["kind:code", "risk:complex"],
        issue: CODE_ISSUE,
        approvedAncestors: [OLD],
        comments: [
          {
            body: `Review A (Gemini Neon on Hammer, rev-a-1), head ${OLD}, verdict APPROVE`,
            authorAssociation: "OWNER",
          },
          review("Advisor", "APPROVE", OLD),
        ],
      }),
    );
    assert.equal(result.tier, "trial");
  });

  it("does not carry forward REQUEST_CHANGES, and current-head REQUEST_CHANGES overrides", () => {
    const result = classify(
      pr({
        files: [file("apps/bloodtower/src/web/Screen.tsx")],
        labels: ["kind:code", "risk:complex"],
        issue: CODE_ISSUE,
        approvedAncestors: [OLD],
        comments: [
          {
            body: `Review A (Gemini Neon on Hammer, rev-a-1), head ${OLD}, verdict APPROVE`,
            authorAssociation: "OWNER",
          },
          review("Advisor", "APPROVE", OLD),
          review("Advisor", "REQUEST_CHANGES", HEAD),
        ],
      }),
    );
    assert.equal(result.tier, "bob");
  });

  it("does not carry forward an older APPROVE past a nearer ancestor's REQUEST_CHANGES", () => {
    const OLDER = "e".repeat(40);
    const result = classify(
      pr({
        files: [file("apps/bloodtower/src/web/Screen.tsx")],
        labels: ["kind:code", "risk:complex"],
        issue: CODE_ISSUE,
        approvedAncestors: [OLD, OLDER],
        comments: [
          {
            body: `Review A (Gemini Neon on Hammer, rev-a-1), head ${OLDER}, verdict APPROVE`,
            authorAssociation: "OWNER",
          },
          review("Advisor", "APPROVE", OLDER),
          review("Advisor", "REQUEST_CHANGES", OLD),
        ],
      }),
    );
    assert.equal(result.tier, "bob");
  });

  it("cleanMergeAncestors collects verified clean main-merge parents and stops on dirty trees", () => {
    const MAIN_TIP = "c".repeat(40);
    const TREE = "d".repeat(40);
    const git = (args) => {
      if (args[0] === "rev-list" && args[4] === HEAD) return `${HEAD} ${OLD} ${MAIN_TIP}`;
      if (args[0] === "rev-list" && args[4] === OLD) return `${OLD} ${"e".repeat(40)}`;
      if (args[0] === "merge-base") return "";
      if (args[0] === "merge-tree") return TREE;
      if (args[0] === "rev-parse") return TREE;
      throw new Error(`unexpected git ${args.join(" ")}`);
    };
    assert.deepEqual(cleanMergeAncestors(HEAD, git), [OLD]);

    const dirtyGit = (args) => (args[0] === "merge-tree" ? "f".repeat(40) : git(args));
    assert.deepEqual(cleanMergeAncestors(HEAD, dirtyGit), []);
  });
});

describe("risk-based review safeguards", () => {
  const approval = (gate, who) => ({
    ...review(gate, "APPROVE"),
    body: `${gate} (${who}), head ${HEAD}, verdict APPROVE`,
  });
  it("requires a non-Grok approval for draft art even with a code label", () => {
    const files = [file("packs/test/assets/a.webp")];
    for (const [labels, gate] of [
      [["kind:code"], "Review A"],
      [["kind:art"], "Low review"],
    ]) {
      for (const who of ["Grok Bot", "Grok Build on Anvil", "Wright", "Cursor"]) {
        assert.equal(tier({ files, labels, comments: [approval(gate, who)] }), "bob");
      }
      assert.equal(tier({ files, labels, comments: [approval(gate, "Gemini Neon")] }), "auto");
    }
  });
  it("recognizes protected configuration and compound security names", () => {
    for (const path of [
      "scripts/check-for-bob.mjs",
      "scripts/bt-build.mjs",
      "apps/bloodtower/src/server/tower/host.test.ts",
      "apps/bloodtower/src/server/schema.test.ts",
      "apps/bloodtower/src/server/auth.test.ts",
      ".claude/settings.json",
      ".codex/hooks.json",
      "scripts/pre-push-guard.mjs",
      "apps/bloodtower/src/server/session-auth.ts",
      "AGENTS.md",
      "apps/bloodtower/intent/game.md",
    ]) {
      const change = codePr({ files: [file(path)] });
      assert.equal(reviewPlan(change).risk, "critical", path);
      assert.equal(classify(change).tier, "bob", path);
    }
  });
  it("rejects ambiguous or repeated identities and invalid line counts", () => {
    for (const [a, b] of [
      ["", " "],
      ["Claude on Hammer", " claude  ON hammer "],
      ["Claude, abc", "Gemini, ABC"],
    ]) {
      assert.equal(
        classify(
          codePr({
            labels: ["risk:complex"],
            comments: [approval("Review A", a), approval("Advisor", b)],
          }),
        ).tier,
        "bob",
      );
    }
    assert.equal(
      classify(codePr({ files: [file("apps/bloodtower/src/web/app/battle.tsx", Number.NaN)] }))
        .tier,
      "bob",
    );
  });
});
