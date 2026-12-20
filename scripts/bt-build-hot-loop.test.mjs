import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");

describe("bt-build hot loop", () => {
  it("asks only at kickoff, starts reviews on open, and does not sit on CI", () => {
    const skill = read(".agents/skills/bt-build/SKILL.md");
    const reviewers = read(".agents/skills/bt-build/references/reviewers.md");
    const reviewA = read(".agents/skills/bt-build/references/review-a.md");
    const agents = read("AGENTS.md");
    const tools = read("docs/build-tools.md");
    const template = read(".github/pull_request_template.md");

    assert.match(skill, /Kickoff is the only time to ask Bob anything/);
    assert.match(skill, /Do not end\s+the turn to wait/);
    assert.match(skill, /Start every required \[review\]/);
    assert.match(skill, /Do not launch a verifier/);
    assert.match(skill, /Watch every still-pending\s+owned PR/);
    assert.match(skill, /swap `plan:in-progress` for `plan:blocked`/);
    assert.match(skill, /Do not watch an automatic PR through merge while/);
    assert.doesNotMatch(skill, /end the turn when waiting/);
    assert.doesNotMatch(skill, /Ask only for a blocking owner decision/);
    assert.doesNotMatch(skill, /Watch the PR only when no eligible work remains/);

    assert.match(
      reviewers,
      /Start every required review on the new head as soon as the PR is open/,
    );
    assert.match(reviewers, /do not launch a verifier/);
    assert.match(reviewers, /watch each still-pending PR/);
    assert.doesNotMatch(reviewers, /include the verifier role/);
    assert.doesNotMatch(reviewers, /Watch a PR only when no eligible work remains/);

    assert.match(reviewA, /## Review A when the PR opens/);
    assert.match(reviewA, /Do not wait for green CI/);
    assert.doesNotMatch(reviewA, /## Review A after green CI/);

    assert.match(agents, /does not sit on CI or reviews while eligible work/);
    assert.match(agents, /Do not launch a verifier/);
    assert.match(agents, /watches every still-pending owned PR/);
    assert.match(tools, /watch_pull_request, unwatch_pull_request/);
    assert.match(tools, /watch every still-pending owned PR/);
    assert.match(template, /named tests, not a verifier session/);
  });
});
